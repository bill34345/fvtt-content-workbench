import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import Handlebars from 'handlebars';
import { JSDOM } from 'jsdom';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import { createCreatureBlueprint, renderCreatureBlueprintSource } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { hashSource } from '@fvtt-json-generator/forge-gateway-protocol';
import { prepareForgeEncounter } from '@fvtt-json-generator/forge-browser-runtime/encounter-preparation';
import { serializeForgeEncounterPackage } from '@fvtt-json-generator/forge-browser-runtime/encounter-package';
import { encounterFixture } from '../../../tests/helpers/forge-encounter';
import { renderActorStatblock } from '../src/actorStatblock';
import { createForgeEncounterApplicationClass } from '../src/encounterApplication';

test('generated blueprints keep a passive distinct from an action and expose its real targets, damage and uses', async () => {
  const base = createCreatureBlueprint();
  const content = renderCreatureBlueprintSource({ ...base, components: [
    { type: 'trait', name: '夜视 Night Sight', description: '它能在月光下读书。' },
    { type: 'attack', name: '短枪 Short Spear', mode: 'melee', range: 5, hitBonus: 3,
      damage: { formula: '2d6+2', type: 'piercing' }, uses: { max: 2, period: 'day' } },
  ] });
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content, displayName: base.name, requestId: 'blueprint-rule-review', fvttVersion: '14.371', systemVersion: '6.1.2',
  }));
  if (!('result' in response) || !('artifact' in response.result)) throw new Error(JSON.stringify(response));
  const doc = new JSDOM(renderActorStatblock(response.result.artifact)).window.document;
  const trait = doc.querySelector('[data-section="traits"] .forge-statblock-item')!;
  expect(trait.textContent).toContain('仅规则说明');
  expect(trait.querySelector('.forge-statblock-activity')).toBeNull();
  const weapon = doc.querySelector('[data-section="actions"] .forge-statblock-activity')!;
  for (const part of ['触及 5 尺', '固定命中加值 +3', '2d6+2 穿刺', '最大次数：2', '目标数量：1']) expect(weapon.textContent).toContain(part);
  expect(weapon.textContent).not.toContain('能力：未知');
  expect(weapon.textContent).not.toContain('基础伤害未提供');
  const empty = renderActorStatblock({ items: [{ type: 'weapon', system: { activities: {
    missing: { type: 'attack', damage: { includeBase: true, parts: [] } },
  } } }] });
  expect(empty).toContain('基础伤害未提供');
});

const manual = (mode: string, sourceText: string) => ({ fvttJsonGenerator: { manualRule: { version: 1, mode, sourceText } } });
const passive = { type: 'feat', name: '潮息 Tidal Breath', flags: manual('gm-manual', '它能在水下呼吸。'),
  system: { description: { value: '<p>它能在水下呼吸。</p>' }, activities: {} } };
const reaction = { type: 'feat', name: '守势 Ward', flags: manual('gm-manual', '被命中时加值。'),
  system: { description: { value: '<p>被命中时加值。</p>' }, activities: {
    ward: { type: 'utility', activation: { type: 'reaction', condition: '被命中时' } },
  } } };
const attack = { type: 'feat', name: '缠绕 Coil', flags: manual('native-with-gm', '它以尾部缠住对方。'),
  system: { description: { value: '<p>它以尾部缠住对方。</p>' }, activities: {
    coil: { type: 'attack', activation: { type: 'action' }, attack: { flat: true, bonus: '6', type: { value: 'melee' } },
      damage: { parts: [{ number: 2, denomination: 6, types: ['bludgeoning'] }] },
      target: { affects: { count: '1', type: 'any' } }, range: { value: '10', units: 'ft' },
      effects: [{ _id: 'linked' }] },
  } },
  effects: [{ _id: 'linked', name: '受擒 Grappled', flags: { fvttJsonGenerator: {
    conditionLifecycle: { version: 1, mode: 'gm', escapeDc: 14 },
  } } }],
};
const items = [passive, reaction, attack];

test('Actor review distinguishes a passive, a GM reaction and a linked manual effect without duplicating the rule', () => {
  const before = structuredClone(items);
  const doc = new JSDOM(renderActorStatblock({ items })).window.document;
  const entry = (name: string) => doc.querySelector(`.forge-statblock-item[aria-label="${name}"]`)!;
  expect(entry(passive.name).textContent).toContain('仅规则说明');
  expect(entry(passive.name).querySelector('.forge-statblock-activity')).toBeNull();
  expect(entry(reaction.name).textContent).toContain('GM 裁定');
  expect(entry(reaction.name).textContent).toContain('被命中时');
  const text = entry(attack.name).textContent!;
  for (const part of ['近战攻击检定', '2d6 钝击', '触及 10 尺', '目标数量：1', 'GM 可手动应用：受擒 Grappled（逃脱 DC 14）']) {
    expect(text).toContain(part);
  }
  expect(text.match(/它以尾部缠住对方。/gu)).toHaveLength(1);
  expect(text).not.toContain('已配置 1 项效果');
  expect(doc.querySelector('.forge-review-attention')).toBeNull();
  expect(items).toEqual(before);
});

test('never advertises an unlinked or native effect as GM-applied, and escapes template names', () => {
  const alternate = structuredClone(attack);
  const effect = alternate.effects[0]!;
  effect.name = '冰霜 <img src=x onerror=alert(1)>';
  const preview = () => new JSDOM(renderActorStatblock({ items: [alternate] })).window.document;
  expect(preview().querySelector('img')).toBeNull();
  expect(preview().body.textContent).toContain('GM 可手动应用：冰霜');
  effect._id = 'other';
  expect(preview().body.textContent).not.toContain('GM 可手动应用');
  expect(preview().querySelector('.forge-review-attention')?.textContent).toContain('缺少关联的效果');
  effect._id = 'linked';
  effect.flags.fvttJsonGenerator.conditionLifecycle.mode = 'native';
  expect(preview().body.textContent).not.toContain('GM 可手动应用');
});

test('creature package review keeps the same handling notes, manual tally and diagnostics for a mixed candidate', async () => {
  class Base { render() { return this; } }
  const game = { version: '14.371', system: { id: 'dnd5e', version: '6.1.2' }, world: { id: 'lab' },
    user: { id: 'gm', isGM: true }, macros: { contents: [] }, actors: {} };
  const App = createForgeEncounterApplicationClass({ game, foundry: { applications: { api: {
    ApplicationV2: Base, HandlebarsApplicationMixin: (base: typeof Base) => base,
  } } } });
  const source = '---\n名称: 海兽 Tide Beast\n类型: npc\n护甲等级: 14\n生命值: 28\n挑战等级: 2\n---';
  const bundle = { ...encounterFixture(), id: 'forge-npc-rule-review', primaryActorKey: 'tide',
    target: { foundry: '14.370', system: 'dnd5e', systemVersion: '6.0.6', effectProfile: 'core' } as const,
    actors: [{ key: 'tide', label: '海兽', source, sourceHash: hashSource(source) }], macros: [], assets: [] };
  const app: any = new App();
  app.prepared = structuredClone(await prepareForgeEncounter(serializeForgeEncounterPackage(bundle)));
  app.prepared.actors[0].artifact.items = items;
  app.prepared.reviewFindings = ['GEN_ACTOR_TARGET_DRIFT：请核对缠绕的目标。'];
  const render = Handlebars.compile(readFileSync('foundry-modules/fvtt-json-forge/src/templates/forge-encounter.hbs', 'utf8'));
  const context = await app._prepareContext();
  const doc = new JSDOM(render(context)).window.document;
  expect(context.reviewNavigation.manual).toBe(1);
  expect(context.manualSourceRules.map((rule: any) => rule.name)).toEqual([reaction.name]);
  const abilities = [...doc.querySelectorAll('.forge-npc-ability')];
  const byName = (name: string) => abilities.find(row => row.querySelector('summary strong')?.textContent === name)!;
  expect(byName(passive.name).querySelector('summary')?.textContent).toContain('仅规则说明');
  expect(byName(reaction.name).querySelector('summary')?.textContent).toContain('GM 裁定');
  expect(byName(attack.name).querySelector('.forge-review-config')?.textContent).toContain('GM 可手动应用：受擒 Grappled');
  expect(doc.body.textContent).toContain('请核对缠绕的目标。');
  expect(doc.body.textContent).not.toContain('角色物品和活动说明中');
});
