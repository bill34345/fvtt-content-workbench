import { expect, test } from 'bun:test';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import {
  createCreatureBlueprint, decodeCreatureBlueprint, renderCreatureBlueprintSource,
  type CreatureBlueprintComponent,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { npcAbilities } from '../src/creatureActorSource';

const guard = createCreatureBlueprint();
const save = { type: 'save', name: '回响 Echo', ability: 'con', dc: 17, range: 60,
  damage: { formula: '4d6+2', type: 'thunder' }, success: 'half' } as const;
const group: CreatureBlueprintComponent[] = [
  { type: 'trait', name: '水生 Aquatic', description: '水下呼吸。\n不会因潜水而窒息。' },
  { type: 'utility', name: '折跃 Shift', description: '传送至可见空地。', uses: { max: 3, period: 'dawn' } },
  { type: 'attack', name: '寒光 Glint', mode: 'ranged', range: 65, hitBonus: 8, damage: { formula: '2d8+4', type: 'cold' } },
  { ...save, name: '暗灯 Shroud', success: 'none' },
  { ...guard.components[0]!, activation: 'bonus', uses: { max: 2, period: 'shortRest' } } as CreatureBlueprintComponent,
  { ...save, activation: 'reaction', trigger: '当附近生物命中它时', recharge: 5, failureStatus: 'prone' },
];

async function project(components: CreatureBlueprintComponent[]): Promise<GearRecord> {
  const content = renderCreatureBlueprintSource(decodeCreatureBlueprint({ ...guard, components }));
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content, displayName: guard.name, requestId: 'npc-extract', fvttVersion: '14.371', systemVersion: '6.1.2',
  }));
  if (!('result' in response) || response.result.status !== 'accepted' || !('artifact' in response.result)) {
    throw Error(JSON.stringify(response));
  }
  return response.result.artifact as GearRecord;
}

test('generated NPC abilities reconstruct independently and regenerate identical mechanics, not spent counters', async () => {
  const actor = await project(group);
  actor.items[1].system.uses.spent = 2;
  const before = structuredClone(actor);
  const entries = npcAbilities(actor);
  expect(entries.map(e => e.id)).toEqual(actor.items.map((i: GearRecord) => i._id));
  expect(entries.map(e => e.component), JSON.stringify(entries.map(e => [e.name, e.reason]))).toEqual(group);
  const again = await project(entries.map(e => e.component!));
  expect(npcAbilities(again).map(e => e.component)).toEqual(group);
  expect(again.items[1].system.uses.spent).toBe(0);
  expect(actor).toEqual(before);
  expect(npcAbilities({ ...actor, type: 'character' })).toHaveLength(0);
});

test('generated guard base damage, negative dice modifiers and full successful-save damage are unambiguous', async () => {
  const expected: CreatureBlueprintComponent[] = [guard.components[0]!,
    { type: 'attack', name: '寒霜 Frost', hitBonus: 7, range: 10, mode: 'melee', damage: { formula: '1d6-1', type: 'cold' } },
    { ...save, success: 'full' },
  ];
  const result = npcAbilities(await project(expected));
  expect(result.map(e => e.component), JSON.stringify(result)).toEqual(expected);
});

test('single-target half damage survives generation twice only when the rule flag agrees with the activity', async () => {
  const thunder = { ...save, name: '雷鸣 Thunder', ability: 'dex' as const, dc: 15, damage: { formula: '3d6', type: 'thunder' as const } };
  const actor = await project([thunder]);
  const item = actor.items[0];
  const flags = item.flags.fvttJsonGenerator;
  expect(flags.rules).toEqual({ halfDamageOnSave: true });
  const [entry] = npcAbilities(actor);
  expect(entry!.component, entry!.reason).toEqual(thunder);
  const again = await project([entry!.component!]);
  expect(npcAbilities(again)[0]!.component).toEqual(thunder);
  expect(again.items[0].flags.fvttJsonGenerator.rules).toEqual({ halfDamageOnSave: true });
  for (const rules of [{ halfDamageOnSave: false }, { halfDamageOnSave: true, requiresConcentration: true },
    { halfDamageOnSave: true, onFailedSave: [] }, {}, null]) {
    flags.rules = rules;
    expect(npcAbilities(actor)[0]!.component).toBeUndefined();
  }
  const none = await project([{ ...thunder, success: 'none' }]);
  none.items[0].flags.fvttJsonGenerator.rules = { halfDamageOnSave: true };
  expect(npcAbilities(none)[0]!.component).toBeUndefined();
  const passive = await project([group[0]!]);
  passive.items[0].flags.fvttJsonGenerator.rules = { halfDamageOnSave: true };
  expect(npcAbilities(passive)[0]!.component).toBeUndefined();
});

test('sphere, cone and cube saves round trip their origin, size, failure condition and successful outcome', async () => {
  const expected = (['sphere', 'cone', 'cube'] as const).flatMap(type => [0, 60].map(range => ({
    ...save, name: '回响 Echo ' + type + range, range, template: { type, size: 10 }, failureStatus: 'prone' as const,
  })));
  const actor = await project(expected);
  const result = npcAbilities(actor);
  expect(result.map(entry => entry.component), JSON.stringify(result)).toEqual(expected);
  const copy = await project(result.map(entry => entry.component!));
  expect(npcAbilities(copy).map(entry => entry.component)).toEqual(expected);
});

test('changed actor statistics invalidate inferred attacks even when their source flags remain', async () => {
  const actor = await project(guard.components);
  actor.system.abilities.str.value += 2;
  expect(npcAbilities(actor)[0]?.component).toBeUndefined();
  actor.system.abilities.str.value -= 2;
  actor.system.details.cr = 10;
  expect(npcAbilities(actor)[0]?.component).toBeUndefined();
});

test('unrepresentable activities and effects are isolated, including inconsistent stale generator hints', async () => {
  const actor = await project(group);
  const original = actor.items.find((i: GearRecord) => i.name === save.name);
  const changes: Array<(item: GearRecord, activity: GearRecord) => void> = [
    (i, a) => { i.system.activities.second = a; },
    (_i, a) => { a.save.dc.formula = '@attributes.spelldc'; },
    (_i, a) => { a.save.dc.formula = '18'; },
    (_i, a) => { a.save.visible = false; },
    (_i, a) => { a.save.bonus = '1d4'; },
    (_i, a) => { a.activation.value = 2; },
    (_i, a) => { a.target.prompt = false; },
    (_i, a) => { a.target.template.type = 'line'; a.target.template.size = '30'; },
    (_i, a) => { a.consumption.targets[0].target = 'external'; },
    (i) => { i.system.uses.recovery[0].type = 'formula'; },
    (i) => { i.effects[0].duration.value = 60; },
    (i) => { i.effects[0].system.changes = [{ key: 'system.attributes.ac.bonus', value: 2 }]; },
    (i) => { i.effects[0].disabled = true; },
    (i) => { i.effects[0].system.conditions = '{"type":"creature"}'; },
    (_i, a) => { a.effects[0].onSave = true; },
    (_i, a) => { a.damage.parts[0].bonus = '@mod'; },
    (_i, a) => { a.damage.parts.push(a.damage.parts[0]); },
    (_i, a) => { a.macroData = { command: 'not-a-command' }; },
    (_i, a) => { a.uses = { max: '1', recovery: [] }; },
    (i) => { i.flags.otherModule = { macroName: 'test' }; },
    (i) => { i.system.description.value += '<p>另有条件。</p>'; },
  ];
  const bad = changes.map((change, n) => {
    const item = structuredClone(original);
    item._id = String(n).padStart(16, '0');
    change(item, Object.values<GearRecord>(item.system.activities)[0]!);
    return item;
  });
  const entries = npcAbilities({ ...actor, items: [...bad, original] });
  expect(entries).toHaveLength(bad.length + 1);
  expect(entries.at(-1)?.component).toEqual(group.at(-1)!);
  for (const [n, row] of entries.slice(0, -1).entries()) {
    expect(row.component, 'unsafe case ' + n).toBeUndefined();
    expect(row.reason).toMatch(/[\u4e00-\u9fff]/u);
  }
});

test('plain native features retain a simple description but not script, extra mechanics or private data', () => {
  const feature = { _id: 'NativeTrait00001', type: 'feat', name: '藏匿 Hide', system: {
    type: { value: 'monster' }, description: { value: '<p>避开视线。</p><p>第二段。</p>' }, activities: {},
  } };
  const rows = npcAbilities({ type: 'npc', items: [feature,
    { ...feature, _id: 'NativeTrait00002', system: { ...feature.system, description: { value: '<script>secret</script>' } } },
    { ...feature, _id: 'NativeTrait00003', system: { ...feature.system, description: { value: 'Bearer private-demo-content' } } },
  ] });
  expect(rows[0]!.component).toEqual({ name: feature.name, type: 'trait', description: '避开视线。\n第二段。' });
  expect(rows[1]!.component).toBeUndefined();
  expect(rows[2]!.component).toBeUndefined();
  expect(JSON.stringify(rows)).not.toContain('private-demo-content');
});

test('a native passive and action can be copied after inert system defaults are applied', async () => {
  const actor = await project(group.slice(0, 2));
  expect(actor.items[0].system.activities).toEqual({});
  for (const item of actor.items.slice(1)) {
    const activity = Object.values<GearRecord>(item.system.activities)[0]!;
    Object.assign(activity, {
      visibility: { level: {}, requireAttunement: false, requireIdentification: false, requireMagic: false },
      duration: { units: 'inst', expiry: null, concentration: false, override: false },
      uses: { spent: 0, recovery: [] }, roll: { prompt: false, visible: false }, behaviors: [],
      target: { affects: { choice: false }, template: { units: 'ft', stationary: false } },
      range: { units: 'self', override: false },
    });
  }
  expect(npcAbilities(actor).map(entry => entry.component)).toEqual(group.slice(0, 2));
});
