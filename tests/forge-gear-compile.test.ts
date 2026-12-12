import { expect, test } from 'bun:test';
import {
  compileGearDraft, emptyGearBasics, type GearActivity, type GearDraft, type GearEffect, type GearRecord,
} from '@fvtt-json-generator/forge-browser-runtime/gear';

const ward: GearEffect = { id: 'stormEffect00001', name: '风暴庇护 Storm Ward', kind: 'resistance', value: 'lightning', transfer: true };
const prone: GearEffect = { id: 'stormEffect00002', name: '倒地 Prone', kind: 'status', value: 'prone', transfer: false, duration: { value: 1, units: 'round' } };
const wave: GearActivity = {
  id: 'stormAbility0001', name: '震雷 Thunderclap', type: 'save', activation: 'action',
  range: 60, target: 'creature', template: { type: 'sphere', size: 10 }, ability: 'dex', dc: 15,
  damage: [{ formula: '4d6', type: 'thunder' }], onSave: 'half', cost: 1, effectIds: [prone.id],
};
const ring = (): GearDraft => ({
  basics: { ...emptyGearBasics(), name: '风暴领主之戒 Ring of Storms', subtype: 'ring', attunement: true, description: '雷鸣 & 闪电' },
  pool: { max: 7, period: 'dawn', formula: '1d6 + 1' },
  activities: [structuredClone(wave)], effects: [structuredClone(ward), structuredClone(prone)],
});
const before: GearRecord = {
  name: '风暴之戒', type: 'equipment',
  system: { uses: { max: '7', spent: 5, recovery: [] }, activities: {
    [wave.id]: { _id: wave.id, name: '旧能力', img: 'icons/old.webp', type: 'save', uses: { max: '2', spent: 1, recovery: [] } },
  } },
  effects: [ { ...prone, _id: prone.id, type: 'base', img: 'icons/prone.webp' } ],
};

test('a new ring compiles actual native save, shared charges, shared recovery, passive and failed-save effects', () => {
  const source = ring();
  const result = compileGearDraft(source);
  expect(compileGearDraft(source)).toEqual(result);
  expect(result.fields).toMatchObject({
    name: source.basics!.name, type: 'equipment', 'system.type.value': 'ring', 'system.source.rules': '2024',
    'system.attunement': 'required', 'system.rarities': ['rare'], 'system.uses.max': '7',
    'system.uses.spent': 0, 'system.uses.recovery': [{ period: 'dawn', type: 'formula', formula: '1d6+1' }],
    'system.description.value': '<p>雷鸣 &amp; 闪电</p>',
  });
  expect(result.activities[0]).toMatchObject({
    _id: wave.id, type: 'save', save: { ability: ['dex'], dc: { calculation: '', formula: '15' } },
    visibility: { requireMagic: true },
    activation: { type: 'action' }, damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] },
    target: { affects: { count: '', type: 'creature' }, template: { type: 'sphere', size: '10', units: 'ft' } },
    range: { units: 'ft', value: '60' }, effects: [{ _id: prone.id, onSave: false }],
    consumption: { spellSlot: false, targets: [{ type: 'itemUses', value: '1', target: '' }] },
  });
  expect(result.effects[0]).toMatchObject({ transfer: true, system: { changes: [{ key: 'system.traits.dr.value', value: 'lightning', type: 'add' }] } });
  expect(result.effects[1]).toMatchObject({ transfer: false, statuses: ['prone'], duration: { units: 'rounds', value: 1 } });
});

test('item names are normalized and reject markup, inline rolls and document commands', () => {
  const draft = ring();
  draft.basics!.name = '  余烬 Embers  ';
  expect(compileGearDraft(draft).fields.name).toBe('余烬 Embers');
  for (const name of ['', '  ', '<img src=x>', '[[/r 3d6]]', '@Macro[Foo]']) {
    draft.basics!.name = name;
    expect(() => compileGearDraft(draft)).toThrow(/物品名称/);
  }
});

test('required attunement gates new activities while preserving the visibility rules of existing ones', () => {
  const item = structuredClone(before);
  item.system.attunement = 'required';
  item.system.properties = ['mgc'];
  item.system.activities[wave.id].visibility = { requireMagic: false, requireIdentification: true };
  const added: GearActivity = { id: 'stormAbility0010', type: 'utility', name: '光亮 Light', activation: 'action' };
  const result = compileGearDraft({ activities: [{ ...wave, uses: { max: 2, period: 'sr' } }, added], effects: [] }, item);
  expect(result.activities[0]).not.toHaveProperty('visibility');
  expect(result.activities[1]?.visibility).toEqual({ requireMagic: true });
  expect(compileGearDraft({ activities: [added], effects: [] }, before).activities[0]).not.toHaveProperty('visibility');
  item.system.activities[wave.id].visibility.requireMagic = true;
  expect(compileGearDraft({ activities: [{ ...wave, uses: { max: 2, period: 'sr' } }], effects: [] }, item).activities[0]?.visibility).toEqual({ requireMagic: true });
  const copied = { ...added, requireMagic: true as const };
  expect(compileGearDraft({ activities: [copied], effects: [] }, before).activities[0]?.visibility).toEqual({ requireMagic: true });
  const invalid = structuredClone(added);
  Object.assign(invalid, { requireMagic: false });
  expect(() => compileGearDraft({ activities: [invalid], effects: [] }, before)).toThrow(/魔法/);
  const draft = ring();
  draft.basics!.attunement = false;
  expect(compileGearDraft(draft).activities[0]).not.toHaveProperty('visibility');
});

test('a replacement preserves spent amounts, icons, parent fields and links to existing effects', () => {
  const snapshot = structuredClone(before);
  const draft: GearDraft = { activities: [{ ...wave, uses: { max: 2, period: 'sr' }, ownCost: 1 }], effects: [] };
  const result = compileGearDraft(draft, before);
  expect(result.fields).toEqual({});
  expect(result.activities[0]).toMatchObject({
    img: 'icons/old.webp', uses: { max: '2', spent: 1, recovery: [{ period: 'sr', type: 'recoverAll' }] },
    consumption: { targets: [{ type: 'itemUses', value: '1' }, { type: 'activityUses', value: '1' }] },
  });
  draft.pool = { max: 6, period: 'dusk' };
  expect(compileGearDraft(draft, before).fields).toEqual({
    'system.uses.max': '6', 'system.uses.recovery': [{ period: 'dusk', type: 'recoverAll' }],
  });
  expect(before).toEqual(snapshot);
  expect(() => compileGearDraft({ ...draft, pool: { max: 4, period: 'lr' } }, before)).toThrow(/已消耗/);
});

test('attack, independent damage, healing and reaction utility compile with explicit times and dimensions', () => {
  const common = { activation: 'action' as const, name: '回响 Echo', range: 20 };
  const damage = [{ type: 'force', formula: '2d8 + @mod' }];
  const result = compileGearDraft({
    basics: ring().basics,
    activities: [
      { ...common, id: 'stormAbility0002', type: 'attack', attackType: 'ranged', attackBonus: 7, damage },
      { ...common, id: 'stormAbility0003', type: 'damage', damage, template: { type: 'line', size: 30, width: 5 } },
      { ...common, id: 'stormAbility0004', type: 'heal', activation: 'bonus', healing: { formula: '2d8+3', type: 'temphp' } },
      { ...common, id: 'stormAbility0005', type: 'utility', activation: 'reaction', condition: '当你被命中时',
        uses: { max: 1, period: 'sr' }, duration: { value: 1, units: 'minute' }, effectIds: ['stormEffect00003'] },
    ],
    effects: [{ id: 'stormEffect00003', name: '护持', transfer: false, kind: 'ac', value: '+2', duration: { value: 1, units: 'minute' } }],
  });
  expect(result.activities[0]).toMatchObject({ attack: { flat: true, bonus: '7', type: { value: 'ranged' } }, damage: { includeBase: false } });
  expect(result.activities[1]).toMatchObject({ target: { template: { type: 'line', size: '30', width: '5' } } });
  expect(result.activities[2]).toMatchObject({ activation: { type: 'bonus' }, healing: { number: 2, denomination: 8, bonus: '3', types: ['temphp'] } });
  expect(result.activities[3]).toMatchObject({ activation: { type: 'reaction', condition: '当你被命中时' }, consumption: { targets: [{ type: 'activityUses', value: '1' }] } });
  expect(result.effects[0]).toMatchObject({ duration: { value: 60, units: 'seconds' }, system: { changes: [{ key: 'system.attributes.ac.bonus' }] } });
});

test('spell, summon, and forward refer to the intended world, compendium or local document only', () => {
  const common = { activation: 'action' as const, name: '回响 Echo' };
  const activities: GearActivity[] = [
    { ...common, id: 'stormAbility0002', type: 'forward', forwardId: 'stormAbility0003' },
    { ...common, id: 'stormAbility0003', type: 'cast', spellUuid: 'Compendium.dnd5e.spells24.Item.stormSpell000001', level: 3, dc: 16, cost: 2 },
    { ...common, id: 'stormAbility0004', type: 'summon', actorUuid: 'Actor.stormActor000001', summonCount: 2, range: 20 },
  ];
  const draft: GearDraft = { basics: ring().basics, pool: ring().pool, activities, effects: [] };
  const result = compileGearDraft(draft);
  const forward = result.activities.find(a => a.type === 'forward')!;
  expect(forward.activity.id).toBe(activities[1]!.id);
  for (const field of ['range', 'target', 'duration', 'effects']) expect(forward).not.toHaveProperty(field);
  const cast = result.activities.find(a => a.type === 'cast')!;
  expect(cast).toMatchObject({ spell: { uuid: activities[1]!.spellUuid, level: 3, challenge: { override: true, save: '16' } }, consumption: { spellSlot: false } });
  expect(cast).not.toHaveProperty('effects');
  expect(result.activities.find(a => a.type === 'summon')).toMatchObject({ summon: { prompt: true }, profiles: [{ uuid: activities[2]!.actorUuid, count: '2' }] });
  activities[0]!.forwardId = activities[0]!.id;
  expect(() => compileGearDraft(draft)).toThrow();
  activities[0]!.forwardId = 'stormAbility0010';
  expect(() => compileGearDraft(draft)).toThrow();
});

test('an explicit weapon range overrides the parent, spell defaults stay inherited, and templates keep height', () => {
  const spell: GearActivity = { id: 'stormAbility0006', type: 'cast', name: '迷雾 Fog', activation: 'bonus', spellUuid: 'Item.stormSpell000001' };
  const save = { ...wave, id: 'stormAbility0007', template: { type: 'cylinder' as const, size: 10, height: 20 } };
  const weapon = { ...before, type: 'weapon' };
  const previousCast = { ...weapon, system: { activities: { [spell.id]: { type: 'cast', spell: { level: 6 } } } } };
  expect(compileGearDraft({ activities: [spell], effects: [] }, previousCast).activities[0]?.spell.level).toBeNull();
  const result = compileGearDraft({ activities: [save, spell], effects: [] }, weapon);
  expect(result.activities[0]).toMatchObject({
    range: { value: '60', override: true }, target: { template: { type: 'cylinder', size: '10', height: '20' } },
  });
  expect(result.activities[1]).toMatchObject({
    activation: { override: true }, range: { override: false }, duration: { override: false }, target: { override: false },
  });
  expect(compileGearDraft({ activities: [{ ...spell, range: 0, target: 'self', duration: { units: 'minute', value: 1 } }], effects: [] }, weapon).activities[0]).toMatchObject({
    range: { units: 'self', override: true }, duration: { override: true, value: '1', units: 'minute' }, target: { override: true },
  });
});

test('the Storm Ward AC change survives Foundry 14 native numeric migration', () => {
  const draft = ring();
  draft.effects[0] = { ...ward, kind: 'ac', value: '2' };
  const bonus = compileGearDraft(draft).effects[0]!.system.changes[0];
  expect(bonus).toMatchObject({ key: 'system.attributes.ac.bonus', type: 'add', value: 2 });
});

test('only trusted effect changes are emitted and editing keeps the existing effect and change identity', () => {
  const existing = { ...before, effects: [{ _id: ward.id, type: 'base', disabled: true, img: 'icons/ward.webp',
    system: { changes: [{ _id: 'stormChange00001' }] } }] };
  const effects: GearEffect[] = [
    { ...ward, kind: 'speed', value: '10' }, { ...ward, id: 'stormEffect00003', kind: 'saves', value: '+1' },
  ];
  const result = compileGearDraft({ activities: [], effects }, existing);
  expect(result.effects[0]).toMatchObject({ _id: ward.id, img: 'icons/ward.webp', disabled: true,
    system: { changes: [{ _id: 'stormChange00001', key: 'system.attributes.movement.speeds.walk', value: 10 }] } });
  expect(result.effects[1]).toMatchObject({ system: { changes: [{ key: 'system.rolls.ability.save.bonus', value: 1 }] } });
  for (const invalid of [{ key: 'system.flags.macro' }, { kind: 'script' }, { value: '@mod' }, { transfer: false }]) {
    expect(() => compileGearDraft({ activities: [], effects: [Object.assign({ ...effects[0]! }, invalid)] }, existing)).toThrow();
  }
});

test('editing cannot invalidate unmodified activities by reducing capacity or detaching a bound effect', () => {
  const existing = structuredClone(before);
  existing.system.activities[wave.id].consumption = { targets: [{ type: 'itemUses', target: '', value: '7' }] };
  existing.system.activities[wave.id].effects = [{ _id: prone.id }];
  expect(() => compileGearDraft({ activities: [], effects: [], pool: { max: 6, period: 'day' } }, existing)).toThrow(/共用充能/);
  expect(() => compileGearDraft({ activities: [], effects: [{ ...prone, transfer: true }] }, existing)).toThrow(/已关联/);
  expect(() => compileGearDraft({ activities: [wave], effects: [] }, before)).toThrow(/已消耗/);
});

test('an edit can forward to a supported sibling but cannot wrap an unsupported or forwarding activity', () => {
  const activity: GearActivity = { id: 'stormAbility0006', type: 'forward', name: '另用 Alias', activation: 'bonus', forwardId: wave.id };
  const draft = { activities: [activity], effects: [] };
  expect(compileGearDraft(draft, before).activities[0]?.activity.id).toBe(wave.id);
  for (const type of ['macro', 'forward']) {
    const existing = structuredClone(before);
    existing.system.activities[wave.id].type = type;
    expect(() => compileGearDraft(draft, existing)).toThrow(/非转发/);
  }
});

test.each([
  ['foreign flags', { flags: { macro: { command: 'alert(1)' } } }],
  ['unsupported action', { type: 'unknown' }],
  ['mismatched effect', { effectIds: [ward.id] }],
  ['bad range', { range: -1 }], ['bad pool cost', { cost: 8 }],
  ['missing duration', { duration: { value: 1 } }], ['duplicate effect link', { effectIds: [prone.id, prone.id] }],
  ['unbounded damage', { damage: [{ type: 'fire', formula: '999999999999d8' }] }],
  ['macro', { description: '@Macro[Item.123]' }], ['HTML', { description: '<img src=x>' }],
  ['inline roll', { name: '[[/roll 1d20]]' }], ['non-native type', { damage: [{ type: 'acidic', formula: '1d8' }] }],
  ['foreign formula', { damage: [{ type: 'acid', formula: '1d8+@actor.secret' }] }],
  ['ambiguous result', { onSave: undefined }], ['invalid dc', { dc: 0 }],
  ['missing line width', { template: { type: 'line', size: 10 } }],
  ['shared effect ID', { id: prone.id, type: 'forward', forwardId: wave.id }],
] as const)('invalid draft rejected: %s', (_label, override) => {
  const draft = ring();
  Object.assign(draft.activities[0]!, override);
  expect(() => compileGearDraft(draft)).toThrow();
});
