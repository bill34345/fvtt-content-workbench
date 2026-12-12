import { expect, test } from 'bun:test';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import {
  createCreatureBlueprint, decodeCreatureBlueprintComponents, deriveCreatureBlueprint,
  describeCreatureBlueprintComponent, diffCreatureBlueprintFields, parseCreatureBlueprintSource,
  renderCreatureBlueprintSource, type CreatureBlueprintSave, type CreatureBlueprintV1,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { hashSource } from '@fvtt-json-generator/forge-gateway-protocol';
import { structuredActionToActivityData } from '@fvtt-json-generator/generation/actor-item-builder';

const guard = createCreatureBlueprint('actor:v1:123e4567-e89b-42d3-a456-426614174000' as CreatureBlueprintV1['sourceId']);
const echo: CreatureBlueprintSave = {
  type: 'save', name: '回响 Echo', ability: 'con', dc: 17, range: 60,
  damage: { formula: '4d6', type: 'thunder' }, success: 'half',
};

test('older single-target v1 saves retain the same source bytes, including status and recharge', () => {
  expect(String(hashSource(renderCreatureBlueprintSource({ ...guard, components: [
    echo, { ...echo, name: '强击 Surge', success: 'full', failureStatus: 'prone', recharge: 5 },
  ] })))).toBe('0c2855efa134f57fd1ff4c59c01c02bae64d30cce326eedd3cdd27cc683dc691');
});

test('the self origin mapping requires an explicit area save, not similar names or prose', () => {
  const action = { name: '自身', type: 'save', DC: 16, ability: 'con', range: '自身' } as const;
  expect(structuredActionToActivityData(action).activity?.range).toBeUndefined();
  const aoe = { shape: '锥形', range: 30 } as const;
  expect(structuredActionToActivityData({ ...action, aoe, range: '自身周围' }).activity?.range).toBeUndefined();
  expect(structuredActionToActivityData({ ...action, aoe, type: 'utility' }).activity?.range).toBeUndefined();
});

test('only area saves can use a self origin, only supported shapes with explicit sizes can be shared', () => {
  for (const template of [null, { type: 'sphere' }, { type: 'line', size: 10 }, { type: 'cube', size: 15, height: 12 },
    ...[0, -1, 1.5, '10', 1001, NaN].map(size => ({ type: 'cone', size }))]) {
    expect(() => decodeCreatureBlueprintComponents([{ ...echo, template }])).toThrow(/template/);
  }
  const template = { type: 'sphere', size: 10 };
  expect(() => decodeCreatureBlueprintComponents([{ ...echo, range: 0 }])).toThrow(/range/);
  expect(() => decodeCreatureBlueprintComponents([{ ...guard.components[0], template }])).toThrow(/template/);
  expect(() => decodeCreatureBlueprintComponents([{ ...echo, range: -1, template }])).toThrow(/range/);
  expect(() => decodeCreatureBlueprintComponents([{ ...echo, range: 1001, template }])).toThrow(/range/);
});

test('area template changes survive canonical source reconstruction and variant history', () => {
  const first = { ...guard, components: [{ ...echo, template: { type: 'sphere' as const, size: 15 } }] };
  const second = deriveCreatureBlueprint(first, '风卫 Wind Guard');
  second.components = [{ ...echo, template: { type: 'cube', size: 10 } }];
  second.lineage!.changes = diffCreatureBlueprintFields(first, second);
  const paths = second.lineage!.changes.map(c => c.path);
  expect(paths).toContain('/components/0/template/type');
  expect(paths).toContain('/components/0/template/size');
  const content = renderCreatureBlueprintSource(second);
  expect(parseCreatureBlueprintSource(content)).toEqual(second);
  expect(() => parseCreatureBlueprintSource(content.replace('边长 10 尺', '边长 15 尺'))).toThrow(/metadata or body/);
});

const examples: CreatureBlueprintSave[] = [
  { ...echo, ability: 'dex', dc: 15, template: { type: 'sphere', size: 10 }, failureStatus: 'prone', uses: { max: 3, period: 'dawn' } },
  { ...echo, name: '冷息 Frost Breath', range: 0, template: { type: 'cone', size: 30 }, damage: { formula: '3d8', type: 'cold' },
    activation: 'reaction', trigger: '敌人进入近身范围时', recharge: 5, success: 'none' },
  { ...echo, name: '方阵 Array', range: 45, template: { type: 'cube', size: 20 }, success: 'full', activation: 'bonus' },
  { ...echo, name: '灵光 Pulse', range: 0, template: { type: 'sphere', size: 5 } },
  { ...echo, name: '冰墙 Ice Wall', range: 0, template: { type: 'cube', size: 15 }, activation: 'bonus', success: 'none' },
];

test.each([['14.370', '6.0.6'], ['14.371', '6.1.2']])('area save shapes, independent origins and branches project through the formal pipeline on %s / %s', async (fvttVersion, systemVersion) => {
  const blueprint = { ...guard, components: [...examples, guard.components[0]!] };
  const content = renderCreatureBlueprintSource(blueprint);
  expect(parseCreatureBlueprintSource(content)).toEqual(blueprint);
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content, displayName: blueprint.name, requestId: 'area-blueprint', fvttVersion, systemVersion,
  }));
  if (!('result' in response) || response.result.status !== 'accepted' || !('artifact' in response.result)) {
    throw Error(JSON.stringify('result' in response ? response.result.diagnostics : response));
  }
  const actor = response.result.artifact as Record<string, any>;
  const card = (name: string) => actor.items.find((item: any) => item.name === name);
  expect(actor.items).toHaveLength(examples.length + 1);
  for (const example of examples) {
    const item = card(example.name);
    const description = describeCreatureBlueprintComponent(example);
    expect(item.system.description.value).toContain(description);
    expect(description).not.toContain('选择一个');
    const { type, size } = example.template!;
    expect(description).toContain(({ sphere: '半径 ', cone: '长度 ', cube: '边长 ' })[type] + size + ' 尺');
    expect(description).toContain(example.range ? '选择 ' + example.range + ' 尺内一点' : '以自身所在位置为起点');
    const activities = Object.values(item.system.activities) as any[];
    expect(activities).toHaveLength(1);
    const activity = activities[0];
    expect(activity).toMatchObject({
      type: 'save', activation: { type: example.activation ?? 'action' },
      save: { ability: [example.ability], dc: { calculation: '', formula: String(example.dc) } },
      range: example.range ? { units: 'ft', value: String(example.range) } : { units: 'self', value: '' },
      target: { affects: { type: 'creature', count: '' }, template: { type, size, units: 'ft', width: '', height: '' } },
      damage: { onSave: example.success, parts: [{ types: [example.damage.type] }] },
    });
    const part = activity.damage.parts[0];
    expect(part.number + 'd' + part.denomination).toBe(example.damage.formula);
    if (example.failureStatus) {
      expect(item.effects[0].statuses).toContain(example.failureStatus);
      expect(activity.effects).toMatchObject([{ _id: item.effects[0]._id, onSave: false }]);
    } else expect(item.effects).toHaveLength(0);
    if (example.recharge || example.uses) {
      expect(activity.consumption.targets).toMatchObject([{ type: 'itemUses', value: '1', target: '' }]);
      expect(item.system.uses).toMatchObject({ spent: 0, max: String(example.uses?.max ?? 1), recovery: [
        example.uses ? { period: 'dawn', type: 'recoverAll' } : { period: 'recharge', type: 'recoverAll', formula: '5' },
      ] });
    } else expect(activity.consumption?.targets ?? []).toHaveLength(0);
    if (example.trigger) expect(activity.activation.condition).toBe(example.trigger);
  }
  const unrelated = Object.values(card('Spear').system.activities)[0] as any;
  expect(unrelated.type).toBe('attack');
  expect(unrelated.target?.template?.type ?? '').toBe('');
});
