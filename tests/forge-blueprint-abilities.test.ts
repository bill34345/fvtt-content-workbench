import { expect, test } from 'bun:test';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import {
  createCreatureBlueprint, decodeCreatureBlueprint, deriveCreatureBlueprint, diffCreatureBlueprintFields,
  parseCreatureBlueprintSource, renderCreatureBlueprintSource, type CreatureBlueprintV1,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { hashSource } from '@fvtt-json-generator/forge-gateway-protocol';

const guard = createCreatureBlueprint('actor:v1:123e4567-e89b-42d3-a456-426614174000' as CreatureBlueprintV1['sourceId']);
const save = { type: 'save', name: '回响 Echo', ability: 'con', dc: 17, range: 60,
  damage: { formula: '4d6', type: 'thunder' }, success: 'half' } as const;
const utility = { type: 'utility', name: '折跃 Shift', description: '传送至可见空地。' } as const;

async function project(input: unknown, version = '14.370') {
  const blueprint = decodeCreatureBlueprint(input);
  const content = renderCreatureBlueprintSource(blueprint);
  expect(parseCreatureBlueprintSource(content)).toEqual(blueprint);
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content, displayName: blueprint.name, requestId: 'authored-abilities',
    fvttVersion: version, systemVersion: version === '14.370' ? '6.0.6' : '6.1.2',
  }));
  if (!('result' in response) || response.result.status !== 'accepted' || !('artifact' in response.result)) {
    throw Error(JSON.stringify('result' in response ? response.result.diagnostics : response));
  }
  return response.result.artifact as Record<string, any>;
}

test('existing v1 attack sources keep byte-identical identities', () => {
  expect(String(hashSource(renderCreatureBlueprintSource(guard)))).toBe('e5766a14812171da96acebfc74b88fa3363d1cd7803feffc4caa73c842ef0fa0');
});

test.each(['14.370', '14.371'])('authored mixed abilities produce independent resources and a real failed-save effect on %s', async version => {
  const result = await project({ ...guard, resistances: ['cold', 'fire'], immunities: ['poison'], vulnerabilities: ['acid'],
    components: [
      { type: 'trait', name: '水生 Aquatic', description: '可以在水下呼吸。\n不会因潜水而窒息。' },
      { ...guard.components[0], activation: 'bonus', uses: { max: 2, period: 'shortRest' } },
      { ...save, activation: 'reaction', trigger: '当附近生物命中它时', failureStatus: 'prone', recharge: 5 },
      { ...utility, uses: { max: 3, period: 'dawn' } },
    ],
  }, version);
  expect(result.system.traits.dr.value.sort()).toEqual(['cold', 'fire']);
  expect(result.system.traits.di.value).toEqual(['poison']);
  expect(result.system.traits.dv.value).toEqual(['acid']);
  const card = (name: string) => result.items.find((item: any) => item.name === name);
  const activity = (name: string) => Object.values(card(name).system.activities)[0] as any;
  expect(result.items).toHaveLength(4);
  expect(card('水生 Aquatic').system.description.value).toContain('不会因潜水而窒息');
  expect(card('水生 Aquatic').system.activities).toEqual({});
  expect(card('水生 Aquatic').system.uses?.max).toBeUndefined();
  expect(activity('Spear').activation.type).toBe('bonus');
  expect(activity('Spear').type).toBe('attack');
  expect(activity(save.name)).toMatchObject({ type: 'save', activation: { type: 'reaction', condition: '当附近生物命中它时' },
    save: { ability: ['con'], dc: { calculation: '', formula: '17' } }, damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] } });
  const effect = card(save.name).effects.find((effect: any) => effect.statuses.includes('prone'));
  expect(activity(save.name).effects).toMatchObject([{ _id: effect._id, onSave: false }]);
  expect(activity(utility.name).activation.type).toBe('action');
  for (const [name, max, period] of [['Spear', '2', 'sr'], [save.name, '1', 'recharge'], [utility.name, '3', 'dawn']] as const) {
    expect(card(name).system.uses).toMatchObject({ spent: 0, max, recovery: [{ period, type: 'recoverAll' }] });
    expect(activity(name).consumption.targets).toMatchObject([{ type: 'itemUses', target: '', value: '1' }]);
  }
  expect(card(save.name).system.uses.recovery[0].formula).toBe('5');
});

test.each(['full', 'half', 'none'] as const)('save result %s remains independent of the optional failure condition', async success => {
  for (const failureStatus of [undefined, 'blinded']) {
    const actor = await project({ ...guard, components: [{ ...save, success, failureStatus }] });
    const activity = Object.values(actor.items[0].system.activities)[0] as any;
    expect(activity.range).toMatchObject({ value: '60', units: 'ft' });
    expect(activity.damage.onSave).toBe(success);
    expect(actor.items[0].effects.length).toBe(failureStatus ? 1 : 0);
  }
});

test('derived changes include defenses, nested resources and trigger details', () => {
  const before = decodeCreatureBlueprint({ ...guard, components: [{ ...utility, uses: { max: 1, period: 'day' } }] });
  const after = deriveCreatureBlueprint(before, '卫士 Warden');
  after.immunities = ['fire'];
  after.components = [{ ...utility, activation: 'reaction', trigger: '受到伤害时', uses: { max: 2, period: 'longRest' } }];
  after.lineage!.changes = diffCreatureBlueprintFields(before, after);
  const paths = after.lineage!.changes.map(c => c.path);
  for (const path of ['/immunities', '/components/0/trigger', '/components/0/uses/period', '/components/0/uses/max']) expect(paths).toContain(path);
  expect(parseCreatureBlueprintSource(renderCreatureBlueprintSource(after))).toEqual(after);
});

test('description-only actions keep their actual timing and counters without inventing dice', async () => {
  const actor = await project({ ...guard, components: [
    { ...utility, description: '由 GM 判断目标是否受到 1d6 点伤害。', activation: 'reaction', trigger: '看见盟友时',
      uses: { max: 3, period: 'longRest' } },
    { ...utility, name: '指引 Guidance', activation: 'bonus', uses: { max: 1, period: 'day' } },
    { ...guard.components[0], activation: 'reaction', trigger: '敌人进入触及范围时', recharge: 6 },
  ] });
  for (const [name, activation, period] of [[utility.name, 'reaction', 'lr'], ['指引 Guidance', 'bonus', 'day'], ['Spear', 'reaction', 'recharge']]) {
    const item = actor.items.find((entry: any) => entry.name === name);
    expect(item.system.uses.recovery[0].period).toBe(period);
    const activities = Object.values(item.system.activities) as any[];
    expect(activities).toHaveLength(1);
    expect(activities[0].activation.type).toBe(activation);
    if (name === 'Spear') {
      expect(item.system.uses.recovery[0].formula).toBe('6');
      expect(activities[0].activation.condition).toBe('敌人进入触及范围时');
    } else {
      expect(activities[0].type).toBe('utility');
      expect(activities[0].damage).toBeUndefined();
    }
  }
});

test('trait and utility prose never applies the condition mentioned in a trigger or invents a roll', async () => {
  const actor = await project({ ...guard, components: [
    { type: 'trait', name: '敛踪 Veil', description: '当一个目标陷入倒地状态时，你获得优势。' },
    { ...utility, description: '目标陷入恐慌状态时，你恢复 1d6 点生命值。', activation: 'reaction',
      trigger: '看见目标陷入恐慌时', uses: { max: 1, period: 'shortRest' } },
    { ...utility, name: '牵制 Hamper', description: '目标陷入束缚状态，由 GM 记录状态。' },
    { ...save, failureStatus: 'prone' },
  ] });
  const manual = actor.items.filter((item: any) => item.name !== save.name);
  expect(manual).toHaveLength(3);
  for (const item of manual) {
    expect(item.effects).toEqual([]);
    const activities = Object.values(item.system.activities) as any[];
    if (item.name === '敛踪 Veil') {
      expect(activities).toHaveLength(0);
      expect(item.system.description.value).toContain('当一个目标陷入倒地状态时，你获得优势。');
      continue;
    }
    expect(activities).toHaveLength(1);
    expect(activities[0].type).toBe('utility');
    expect(activities[0].effects ?? []).toEqual([]);
    expect(activities[0].healing).toBeUndefined();
    expect(activities[0].damage).toBeUndefined();
  }
  const reaction = manual.find((item: any) => item.name === utility.name);
  expect(reaction.system.description.value).toContain('恐慌状态时，你恢复 1d6');
  expect(reaction.system.uses.max).toBe('1');
  expect(actor.items.find((item: any) => item.name === save.name).effects[0].statuses).toContain('prone');
});

test('an existing literal utility outside the description-only authoring contract retains its official status template', async () => {
  const content = renderCreatureBlueprintSource(decodeCreatureBlueprint({ ...guard,
    components: [{ ...utility, description: '目标陷入倒地状态。' }] }))
    .replace(/^# forge-creature-blueprint-v1:.*\n/mu, '').replace('    descriptionOnly: true\n', '');
  const response = await convertFinalActorSource(buildForgeActorRequest({ content, displayName: '外部标准来源',
    requestId: 'existing-literal-utility', fvttVersion: '14.370', systemVersion: '6.0.6' }));
  if (!('result' in response) || response.result.status !== 'accepted' || !('artifact' in response.result)) {
    throw Error(JSON.stringify(response));
  }
  expect((response.result.artifact as Record<string, any>).items[0].effects[0].statuses).toContain('prone');
});

test('reactions, passive traits and resource fields fail closed on conflicting input', () => {
  for (const component of [
    { ...utility, activation: 'reaction' }, { ...utility, trigger: '没有反应' },
    { ...utility, type: 'trait', activation: 'bonus' }, { ...utility, description: '   ' },
    { ...utility, recharge: 7 }, { ...utility, uses: { max: 0, period: 'day' } },
    { ...utility, uses: { max: 1, period: 'day' }, recharge: 6 }, { ...save, failureStatus: 'custom' },
  ]) expect(() => decodeCreatureBlueprint({ ...guard, components: [component] })).toThrow();
  expect(() => decodeCreatureBlueprint({ ...guard, immunities: ['fire', 'fire'] })).toThrow();
});
