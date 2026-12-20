import { expect, test } from 'bun:test';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import {
  createCreatureBlueprint, decodeCreatureBlueprint, renderCreatureBlueprintSource, type CreatureBlueprintComponent,
  type CreatureBlueprintSave,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import {
  compileGearDraft, emptyGearBasics, gearId, type GearActivity, type GearDraft, type GearRecord,
} from '@fvtt-json-generator/forge-browser-runtime/gear';
import { creatureToGear, gearToCreature } from '../src/creatureGearBridge';
import { GearLibrary, importGearActivity } from '../src/gearLibrary';

const save: CreatureBlueprintSave = {
  type: 'save', name: '寒潮 Chill', ability: 'dex', dc: 15, range: 60, success: 'half',
  damage: { formula: '4d6', type: 'cold' }, failureStatus: 'prone',
  activation: 'reaction', trigger: '附近生物使用魔法动作时', uses: { max: 2, period: 'shortRest' },
};
const utility = { type: 'utility', name: '传讯 Whisper', description: '向一名同伴传讯。', activation: 'bonus' } as const;

function compile(draft: GearDraft) {
  return compileGearDraft({ ...draft, basics: { ...emptyGearBasics(), name: '测试之戒 Test Ring' } });
}

async function project(components: CreatureBlueprintComponent[]) {
  const blueprint = decodeCreatureBlueprint({ ...createCreatureBlueprint(), components });
  const result = await convertFinalActorSource(buildForgeActorRequest({
    content: renderCreatureBlueprintSource(blueprint), displayName: blueprint.name, requestId: 'template-bridge',
    fvttVersion: '14.371', systemVersion: '6.1.2',
  }));
  if (!('result' in result) || result.result.status !== 'accepted' || !('artifact' in result.result)) {
    throw new Error(JSON.stringify('result' in result ? result.result.diagnostics : result));
  }
  const actor = result.result.artifact as GearRecord;
  return actor.items.map((item: GearRecord) => ({ item, activity: Object.values<GearRecord>(item.system.activities)[0]! }));
}

test.each(['half', 'none', 'full'] as const)('a %s save keeps its trigger, recovery, damage and failed status, with independent IDs', success => {
  const original = [{ ...save, success }, utility];
  const first = creatureToGear(original);
  const second = creatureToGear(original);
  expect(second.activities[0]!.id).not.toBe(first.activities[0]!.id);
  expect(second.effects[0]!.id).not.toBe(first.effects[0]!.id);
  expect(first.effects[0]).toMatchObject({ value: 'prone', kind: 'status', transfer: false });
  const compiled = compile(first);
  expect(compiled.activities[0]).toMatchObject({
    activation: { type: 'reaction', condition: save.trigger }, save: { ability: ['dex'], dc: { formula: '15' } },
    effects: [{ _id: first.effects[0]!.id, onSave: false }], uses: { max: '2', spent: 0, recovery: [{ period: 'sr' }] },
    consumption: { targets: [{ type: 'activityUses', value: '1' }] },
    damage: { onSave: success, parts: [{ number: 4, denomination: 6, types: ['cold'] }] },
  });
  expect(compiled.activities[1]).toMatchObject({ type: 'utility', activation: { type: 'bonus' }, description: { value: '<p>向一名同伴传讯。</p>' } });
  expect(gearToCreature(first)).toEqual(original);
  first.activities[0]!.damage![0]!.formula = '1d4';
  expect(original[0]).toEqual({ ...save, success });
  expect(second.activities[0]!.damage![0]!.formula).toBe('4d6');
});

test('text-only utility keeps no target in both final artifacts and when reloaded from a parent with defaults', async () => {
  const group = [{ ...utility, uses: { max: 2, period: 'shortRest' as const } }];
  const [{ activity: original }] = await project(group);
  expect(original.target?.affects?.type).toBeFalsy();
  expect(original.target?.affects?.count).toBeFalsy();
  const draft = creatureToGear(group);
  const created = compile(draft).activities[0]!;
  expect(created.target).toMatchObject({ prompt: false, affects: { type: '', count: '' }, template: { type: '' } });
  expect(created.description.value).toContain(utility.description);
  expect(created.activation.type).toBe('bonus');
  expect(created.uses).toMatchObject({ max: '2', recovery: [{ period: 'sr' }] });
  const parent: GearRecord = { type: 'equipment', system: {
    range: { value: 120, units: 'ft' }, target: { affects: { type: 'creature', count: '2' } },
  } };
  const saved = compileGearDraft(draft, parent).activities[0]!;
  expect(saved.range).toMatchObject({ override: true, units: 'self', value: '' });
  expect(saved.target).toMatchObject({ override: true, prompt: false, affects: { type: '', count: '' } });
  parent.system.activities = { [saved._id]: saved };
  const read = importGearActivity(parent, saved._id, true);
  expect(read.activities[0]).not.toHaveProperty('range');
  expect(read.activities[0]).not.toHaveProperty('target');
  expect(compileGearDraft(read, parent).activities[0]).toEqual(saved);
  expect(gearToCreature(read)).toEqual(group);
  const [{ item: restoredItem, activity: restored }] = await project(gearToCreature(read));
  expect(restored.target?.affects?.type).toBeFalsy();
  expect(restored.target?.affects?.count).toBeFalsy();
  expect(restoredItem.system.description.value).toContain(utility.description);
  expect(restored.description.chatFlavor).toBe('');
});

test('a utility with explicit targeting is never silently treated as a text-only ability', () => {
  const original = creatureToGear([utility]).activities[0]!;
  for (const override of [{ range: 0 }, { range: 30 }, { target: 'self' as const },
    { target: 'creature' as const }, { count: 2 }, { template: { type: 'sphere' as const, size: 5 } }]) {
    const draft = { activities: [{ ...original, ...override }], effects: [] };
    const activity = compile(draft).activities[0]!;
    expect(activity.target).toMatchObject({
      prompt: override.target !== 'self',
      affects: { type: override.target ?? 'creature', count: override.template ? '' : String(override.count ?? 1) },
    });
    expect(() => gearToCreature(draft)).toThrow(/范围|射程/);
  }
});

test('a fixed attack keeps native hit, reach, classification and damage without inheriting parent item damage', async () => {
  const attacks: CreatureBlueprintComponent[] = [
    { name: '寒触 Touch', type: 'attack', mode: 'melee', hitBonus: 0, range: 5, damage: { formula: '1d4', type: 'cold' } },
    { name: '炎弹 Fire', type: 'attack', mode: 'ranged', hitBonus: 7, range: 30, damage: { formula: '2d6+3', type: 'fire' } },
  ];
  const draft = creatureToGear(attacks);
  const gear = compile(draft);
  const components = gearToCreature(draft);
  expect(components).toEqual(attacks);
  const actors = await project(components);
  for (const [index, component] of attacks.entries()) {
    if (component.type !== 'attack') throw new Error('missing attack');
    const a = gear.activities[index]!;
    expect(a.attack).toMatchObject({ flat: true, bonus: String(component.hitBonus), type: { value: component.mode, classification: 'weapon' } });
    expect(a.damage.includeBase).toBe(false);
    const { item, activity } = actors[index];
    expect(item.system.type.value).toBe('natural');
    expect(activity.attack).toMatchObject(a.attack);
    expect(activity.range.value).toBe(String(component.range));
    const { number, denomination, bonus, types } = a.damage.parts[0];
    expect(activity.damage.parts[0]).toMatchObject({ number, denomination, bonus, types });
  }
});

test('the built-in Thunderclap uses the single-consumer pool as independent creature uses and preserves its area', async () => {
  const item = GearLibrary.builtins().find(t => t.id === 'builtin-thunder')!.draft;
  const before = structuredClone(item);
  const group = gearToCreature(item);
  expect(group[0]).toMatchObject({ type: 'save', range: 60, template: { type: 'sphere', size: 10 },
    uses: { max: 3, period: 'dawn' }, success: 'half', damage: { type: 'thunder', formula: '4d6' } });
  const [{ item: card, activity }] = await project(group);
  expect(card.system.uses).toMatchObject({ max: '3', recovery: [{ period: 'dawn', type: 'recoverAll' }] });
  expect(activity.consumption.targets).toMatchObject([{ type: 'itemUses', value: '1' }]);
  expect(activity.target.template).toMatchObject({ type: 'sphere', units: 'ft' });
  expect(Number(activity.target.template.size)).toBe(10);
  expect(Number(activity.range.value)).toBe(60);
  expect(activity.damage.onSave).toBe('half');
  const restored = creatureToGear(group);
  expect(restored.pool).toBeUndefined();
  expect(compile(restored).activities[0]).toMatchObject({
    consumption: { targets: [{ type: 'activityUses', value: '1' }] },
    target: { template: { type: 'sphere', size: '10' }, affects: { count: '' } },
  });
  expect(item).toEqual(before);
});

test.each(['cone', 'cube', 'sphere'] as const)('%s saves preserve their size with full damage and a failure effect', async type => {
  const group = [{ ...save, template: { type, size: 15 }, success: 'full' as const }];
  const gear = creatureToGear(group);
  const components = gearToCreature(gear);
  expect(components).toEqual(group);
  expect(compile(gear).activities[0]).toMatchObject({ target: { template: { type, size: '15' }, affects: { count: '' } } });
  const [{ item, activity }] = await project(components);
  expect(item.system.uses).toMatchObject({ max: '2', recovery: [{ period: 'sr', type: 'recoverAll' }] });
  expect(item.effects[0].statuses).toEqual(['prone']);
  expect(activity).toMatchObject({
    target: { template: { type, size: 15, units: 'ft' }, affects: { type: 'creature', count: '' } },
    range: { value: '60', units: 'ft' }, activation: { type: 'reaction', condition: save.trigger },
    save: { ability: ['dex'], dc: { formula: '15' } }, damage: { onSave: 'full' },
    effects: [{ _id: item.effects[0]._id, onSave: false }],
  });
});

test('an explicit self-origin cone stays self-origin, while an inherited range must be decided first', async () => {
  const group = [{ ...save, range: 0, template: { type: 'cone' as const, size: 30 } }];
  const gear = creatureToGear(group);
  const components = gearToCreature(gear);
  expect(components).toEqual(group);
  expect(compile(gear).activities[0]).toMatchObject({ range: { units: 'self', value: '' }, target: { template: { type: 'cone', size: '30' } } });
  const [{ activity }] = await project(components);
  expect(activity).toMatchObject({ range: { units: 'self', value: '' }, target: { template: { type: 'cone', size: 30 } } });
  delete gear.activities[0]!.range;
  expect(() => gearToCreature(gear)).toThrow('自身');
});

test.each(['shortRest', 'longRest', 'day', 'dawn'] as const)('independent %s timing round trips', period => {
  const group = [{ ...utility, uses: { max: 3, period } }];
  expect(gearToCreature(creatureToGear(group))).toEqual(group);
});

test('rejects activations, targets, prose and resources that would change meaning in a creature blueprint', () => {
  const draft = creatureToGear([save]);
  const first = draft.activities[0]!;
  const unsupported = (override: Partial<GearActivity>) => () => gearToCreature({
    ...draft, activities: [{ ...first, ...override }],
  });
  expect(unsupported({ requireMagic: true })).toThrow('同调');
  expect(unsupported({ activation: 'special' })).toThrow('特殊');
  expect(unsupported({ activation: 'bonus' })).toThrow('触发');
  expect(unsupported({ duration: { value: 1, units: 'round' } })).toThrow('持续');
  expect(unsupported({ template: { type: 'line', size: 60, width: 5 } })).toThrow('范围');
  expect(unsupported({ template: { type: 'radius', size: 10 } })).toThrow('范围');
  expect(unsupported({ template: { type: 'cylinder', size: 10, height: 15 } })).toThrow('范围');
  expect(unsupported({ template: { type: 'cube', size: 20 } })).toThrow('单一');
  expect(unsupported({ count: 2 })).toThrow('单一');
  expect(unsupported({ range: 0 })).toThrow('射程');
  expect(unsupported({ target: 'object' })).toThrow('生物目标');
  expect(unsupported({ description: '受伤后还会触发另一效果。' })).toThrow('正文');
  expect(unsupported({ damage: [{ formula: '1d6+@mod', type: 'fire' }] })).toThrow('属性');
  expect(unsupported({ damage: [{ formula: '2d6+1d4', type: 'fire' }] })).toThrow('伤害公式');
  expect(unsupported({ dc: 41 })).toThrow('豁免 DC');
  expect(unsupported({ damage: [...first.damage!, ...first.damage!] })).toThrow('一段伤害');
  expect(unsupported({ ownCost: 0 })).toThrow('独立');
  expect(unsupported({ uses: { max: 1, period: 'dusk' } })).toThrow('恢复');
  expect(unsupported({ uses: { max: 2, period: 'day', formula: '1d4' } })).toThrow('恢复');
  expect(unsupported({ cost: 1 })).toThrow('共用池');
  const attack: GearActivity = { id: gearId(), type: 'attack', name: '寒触 Touch', activation: 'action', attackType: 'melee',
    range: 5, damage: [{ type: 'cold', formula: '1d4' }], ability: 'str' };
  expect(() => gearToCreature({ activities: [attack], effects: [] })).toThrow('固定命中');
  expect(() => gearToCreature({ activities: [{ ...attack, ability: undefined, attackBonus: 0, effectIds: first.effectIds }], effects: draft.effects })).toThrow('仅豁免');
});

test('mixed templates are rejected as a unit when a resource, effect, trait or recharge cannot be represented', () => {
  const gear = creatureToGear([save]);
  const a = gear.activities[0]!;
  const shared = { ...a, uses: undefined, ownCost: undefined, cost: 1 };
  const pool = { max: 3, period: 'lr' as const };
  expect(() => gearToCreature({ ...gear, pool, activities: [shared, { ...shared, id: gearId() }] })).toThrow('多个活动');
  expect(() => gearToCreature({ ...gear, pool, activities: [{ ...shared, cost: 2 }] })).toThrow('共用池');
  expect(() => gearToCreature({ ...gear, pool })).toThrow('共用充能');
  expect(() => gearToCreature({ ...gear, activities: [a, { ...a, id: gearId() }] })).toThrow('共享效果');
  expect(() => gearToCreature({ ...gear, effects: [{ ...gear.effects[0]!, duration: { value: 1, units: 'round' } }] })).toThrow('无时限');
  expect(() => gearToCreature({ activities: [a], effects: [{ ...gear.effects[0]!, kind: 'ac', value: '1' }] })).toThrow('状态');
  expect(() => gearToCreature(GearLibrary.builtins().find(t => t.id === 'builtin-storm')!.draft)).toThrow('被动效果');
  expect(() => creatureToGear([save, { type: 'trait', name: '游泳 Swim', description: '水中自由呼吸。' }])).toThrow('被动特性');
  expect(() => creatureToGear([save, { ...utility, recharge: 6 }])).toThrow('掷骰充能');
});
