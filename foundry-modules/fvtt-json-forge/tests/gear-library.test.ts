import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildForgeItemRequest, convertFinalItemSource } from '@fvtt-json-generator/forge-browser-runtime';
import {
  compileGearDraft, emptyGearBasics, gearId, type GearDraft, type GearRecord,
} from '@fvtt-json-generator/forge-browser-runtime/gear';
import { GearLibrary, importGearActivity, importGearEffect } from '../src/gearLibrary';

function library() {
  const storage = new JSDOM('', { url: 'https://example.test/' }).window.localStorage;
  return { storage, templates: new GearLibrary('world:gm', storage) };
}

const saveId = 'existingSave0001';
const effectId = 'existingEffect01';
const otherId = 'existingNext0001';
const linked = (): GearDraft => ({
  pool: { max: 3, period: 'dawn' },
  activities: [
    { id: saveId, name: '寒潮 Cold Wave', type: 'save', activation: 'action', ability: 'con', dc: 14,
      onSave: 'half', cost: 1, damage: [{ formula: '2d8', type: 'cold' }], effectIds: [effectId] },
    { id: otherId, name: '激发 Invoke', type: 'forward', activation: 'bonus', forwardId: saveId },
  ],
  effects: [{ id: effectId, name: '倒地 Prone', kind: 'status', value: 'prone', transfer: false }],
});

function native(draft: GearDraft): GearRecord {
  const changes = compileGearDraft({ ...draft, basics: { ...emptyGearBasics(), name: '星海之戒 Astral Ring' } });
  return { type: 'equipment', effects: changes.effects,
    system: { uses: { max: '3', spent: 1, recovery: [{ period: 'dawn', type: 'recoverAll' }] },
      activities: Object.fromEntries(changes.activities.map(a => [a._id, a])) } };
}

test('all example templates are independently usable and get fresh identifiers', () => {
  const { templates } = library();
  const entries = templates.list();
  expect(entries.map(x => x.id)).toContain('builtin-storm');
  for (const { id, draft, builtin } of entries) {
    expect(builtin).toBe(true);
    const card = native(draft);
    expect(Object.keys(card.system.activities).length).toBeGreaterThan(0);
    for (const original of draft.activities) {
      const copy = importGearActivity(card, original.id);
      expect(copy.activities[0]).toMatchObject({ ...original, id: copy.activities[0]!.id,
        ...(original.effectIds && { effectIds: copy.effects.map(e => e.id) }) });
    }
    for (const effect of draft.effects) expect(importGearEffect(card, effect.id, true).effects).toEqual([effect]);
    const again = templates.list().find(r => r.id === id)!;
    expect(again.draft.activities[0]!.id).not.toBe(draft.activities[0]!.id);
    expect(() => templates.remove(id)).toThrow();
  }
});

test('template snapshots isolate scope, discard source identities and remap linked activities and effects', () => {
  const { templates, storage } = library();
  const original = linked();
  templates.save('寒潮', { ...original, basics: { ...emptyGearBasics(), name: '不应保存此物品名' } });
  const saved = storage.getItem(storage.key(0)!)!;
  for (const marker of [saveId, effectId, otherId, '不应保存此物品名']) expect(saved).not.toContain(marker);
  expect(() => templates.save(' 寒潮 ', original)).toThrow();
  for (const scope of ['world:another', 'another:gm']) {
    expect(new GearLibrary(scope, storage).list().every(r => r.builtin)).toBe(true);
  }
  const record = new GearLibrary('world:gm', storage).list().find(r => !r.builtin)!;
  const [save, forward] = record.draft.activities;
  expect(forward!.forwardId).toBe(save!.id);
  expect(save!.effectIds).toEqual([record.draft.effects[0]!.id]);
  expect(native(record.draft).system.activities[save!.id].type).toBe('save');
  expect(templates.list().find(r => r.id === record.id)!.draft.activities[0]!.id).not.toBe(save!.id);
  templates.remove(record.id);
  expect(templates.list().every(r => r.builtin)).toBe(true);
});

test('saving unsafe, incomplete or externally bound templates never writes browser data', () => {
  const { templates, storage } = library();
  const broken = linked();
  broken.effects = [];
  expect(() => templates.save('未包含的效果', broken)).toThrow();
  const unsafe = linked();
  unsafe.activities[0]!.description = 'Bearer not-a-real-credential';
  expect(() => templates.save('内容', unsafe)).toThrow();
  expect(() => templates.save('绑定', { activities: [
    { id: gearId(), name: '治愈', type: 'cast', activation: 'action', spellUuid: 'Item.abcdefghijkl1234' },
  ], effects: [] })).toThrow();
  expect(storage.length).toBe(0);
});

test('a copied ability can reuse the destination pool without storing the source counters', () => {
  const { templates } = library();
  const card = native(linked());
  const draft = importGearActivity(card, saveId);
  templates.save('共用充能', draft);
  const saved = templates.list().find(t => !t.builtin)!.draft;
  expect(saved.pool).toBeUndefined();
  expect(saved.activities[0]!.cost).toBe(1);
  expect(() => native(saved)).toThrow(/充能/u);
  expect(compileGearDraft(saved, card).fields).toEqual({});
});

test('a damaged library or unknown fields cannot be applied as activities or overwritten', () => {
  const { templates, storage } = library();
  templates.save('测试', linked());
  const key = storage.key(0)!;
  const corrupted = storage.getItem(key)!.replace('"cost":1', '"cost":1,"script":"execute"');
  storage.setItem(key, corrupted);
  expect(() => templates.list()).toThrow();
  expect(() => templates.save('其他', linked())).toThrow();
  expect(storage.getItem(key)).toBe(corrupted);
});

test('native save copies values and remaps effects, editing leaves original references and costs intact', () => {
  const card = native(linked());
  const before = structuredClone(card);
  const edit = importGearActivity(card, saveId, true);
  expect(edit.effects).toEqual([]);
  expect(edit.activities[0]).toMatchObject({ id: saveId, cost: 1, dc: 14, onSave: 'half', effectIds: [effectId] });
  const copy = importGearActivity(card, saveId);
  expect(copy.activities[0]!.id).not.toBe(saveId);
  expect(copy.effects[0]!.id).not.toBe(effectId);
  expect(copy.activities[0]!.effectIds).toEqual([copy.effects[0]!.id]);
  expect(importGearEffect(card, effectId, true).effects[0]!.id).toBe(effectId);
  expect(importGearEffect(card, effectId).effects[0]!.id).not.toBe(effectId);
  const forwarded = importGearActivity(card, otherId);
  const target = forwarded.activities.find(a => a.type === 'save')!;
  expect(forwarded.activities.find(a => a.type === 'forward')!.forwardId).toBe(target.id);
  expect(target.effectIds).toEqual([forwarded.effects[0]!.id]);
  expect(card).toEqual(before);
});

test('the existing standard Forge item remains a usable source without inheriting its spent pool', async () => {
  const content = readFileSync('tests/fixtures/forge-thunderclap-ring.md', 'utf8');
  const result = await convertFinalItemSource(buildForgeItemRequest({
    content, displayName: '震雷之戒', requestId: 'library-copy', fvttVersion: '14.370', systemVersion: '6.0.6',
  }));
  if (!('result' in result) || result.result.status !== 'accepted') throw new Error('戒指没有通过正式检查。');
  const card = structuredClone(result.result.artifact) as GearRecord;
  card.system.uses.spent = 2;
  const draft = importGearActivity(card, Object.keys(card.system.activities)[0]!);
  expect(draft.pool).toBeUndefined();
  expect(draft.activities[0]).toMatchObject({
    type: 'save', ability: 'dex', dc: 15, cost: 1, onSave: 'half', range: 60,
    damage: [{ formula: '4d6', type: 'thunder' }], template: { type: 'sphere', size: 10 },
  });
  expect(card.system.uses.spent).toBe(2);
});

test('requireMagic survives editing, cross-item copying, forwarding and template reuse', () => {
  const card = native(linked());
  card.system.attunement = 'required';
  for (const activity of Object.values<GearRecord>(card.system.activities)) {
    activity.visibility = { level: {}, requireMagic: true, requireAttunement: false, requireIdentification: false };
  }
  const edited = importGearActivity(card, saveId, true);
  expect(compileGearDraft(edited, card).activities[0]!.visibility.requireMagic).toBe(true);
  const copy = importGearActivity(card, otherId);
  const target = { type: 'equipment', system: { attunement: '', uses: { max: '3' } }, effects: [] };
  const { templates } = library();
  templates.save('需魔法限制', copy);
  for (const draft of [copy, templates.list().find(t => !t.builtin)!.draft]) {
    const activities = compileGearDraft(draft, target).activities;
    expect(activities.length).toBe(2);
    for (const activity of activities) expect(activity.visibility.requireMagic).toBe(true);
  }
  card.system.activities[saveId].visibility.requireIdentification = true;
  expect(() => importGearActivity(card, saveId)).toThrow(/requireIdentification/u);
});

test('an explicit self range on a weapon does not fall back to its attack range', () => {
  const card = native(linked());
  card.type = 'weapon';
  card.system.activities[saveId].range = { units: 'self', override: true, value: '' };
  const edit = importGearActivity(card, saveId, true);
  expect(edit.activities[0]!.range).toBe(0);
  expect(compileGearDraft(edit, card).activities[0]!.range).toMatchObject({ units: 'self', override: true });
});

test('rejects unsupported native behavior rather than silently dropping it', () => {
  const card = native(linked());
  for (const [key, patch] of Object.entries({
    flags: { flags: { 'midi-qol': { macroName: 'unsupported' } } },
    unknownModule: { unexpectedModule: { ignoreDamage: false } },
    formula: { save: { ability: ['dex'], dc: { calculation: 'spellcasting', formula: '' } } },
    scaling: { consumption: { scaling: { allowed: true }, targets: [] } },
    behaviors: { behaviors: [{ uuid: 'unsupported' }] },
    wrongEffect: { effects: [{ _id: 'wrongId' }] },
    onSuccess: { effects: [{ _id: effectId, onSave: true }] },
  })) {
    const bad = structuredClone(card);
    Object.assign(bad.system.activities[saveId], patch);
    expect(() => importGearActivity(bad, saveId), key).toThrow();
  }
  card.effects[0].flags = { other: { custom: 'retain me' } };
  expect(() => importGearEffect(card, effectId, true)).toThrow();
  expect(() => importGearActivity(card, saveId)).toThrow();
});

test('round-trips native attack, damage, cast and summon without persisting world links', () => {
  const { templates } = library();
  const draft: GearDraft = { activities: [
    { id: gearId(), name: '挥击', type: 'attack', activation: 'action', attackBonus: 5, attackType: 'melee',
      description: '描述 & 测试\n第二行', damage: [{ formula: '1d8+2', type: 'force' }] },
    { id: gearId(), name: '冰风', type: 'damage', activation: 'action', target: 'creature',
      template: { type: 'line', size: 40, width: 5 }, damage: [{ formula: '1d8', type: 'cold' }] },
    { id: gearId(), name: '法术', type: 'cast', activation: 'action', dc: 17, level: 3, spellUuid: 'Item.abcdefghijkl1234' },
    { id: gearId(), name: '生物', type: 'summon', activation: 'bonus', summonCount: 3, actorUuid: 'Actor.abcdefghijkl1234' },
  ], effects: [] };
  const card = native(draft);
  for (const activity of draft.activities) {
    const copy = importGearActivity(card, activity.id);
    expect(copy.activities[0]).toMatchObject({ ...activity, id: copy.activities[0]!.id });
    if (activity.spellUuid || activity.actorUuid) expect(() => templates.save(activity.name, copy)).toThrow();
  }
});

test('Storm Ward copies an attached effect with native empty filters but never drops a real condition', () => {
  const storm = library().templates.list().find(entry => entry.id === 'builtin-storm')!.draft;
  const card = native(storm);
  const ward = storm.activities.find(a => a.type === 'utility')!;
  const effect = card.effects.find((e: GearRecord) => e._id === ward.effectIds![0]);
  effect.system.conditions = '{}';
  const change = effect.system.changes[0];
  Object.assign(change, { conditions: '{}', replacement: '' });
  const copy = importGearActivity(card, ward.id);
  expect(copy.effects[0]).toMatchObject({ kind: 'ac', value: '2', transfer: false });
  expect(copy.activities[0]!.effectIds).toEqual([copy.effects[0]!.id]);
  expect(copy.effects[0]!.id).not.toBe(effect._id);
  expect(importGearEffect(card, effect._id, true).effects[0]!.id).toBe(effect._id);
  change.conditions = '{"type":"creature"}';
  expect(() => importGearActivity(card, ward.id)).toThrow('conditions');
  expect(() => importGearEffect(card, effect._id, true)).toThrow('conditions');
  change.conditions = '{}';
  change.replacement = 'origin';
  expect(() => importGearEffect(card, effect._id)).toThrow('replacement');
});

test('editing and copying respect v14 effect metadata, timing and inactive state', () => {
  const id = gearId();
  const card = native({ activities: [], effects: [
    { id, name: '轻盈', kind: 'speed', transfer: true, value: '10', duration: { value: 10, units: 'minute' } },
  ] });
  card._id = gearId();
  const effect = card.effects[0];
  Object.assign(effect, { origin: 'Item.' + card._id, tint: '#ffffff', showIcon: 1 });
  Object.assign(effect.system, { conditions: '{}', rider: { statuses: [] } });
  expect(effect.duration).toMatchObject({ value: 600, units: 'seconds' });
  expect(importGearEffect(card, id).effects[0]!.duration).toEqual({ value: 10, units: 'minute' });
  effect.disabled = true;
  expect(() => importGearEffect(card, id)).toThrow();
  expect(importGearEffect(card, id, true).effects[0]!.id).toBe(id);
  effect.disabled = false;
  effect.duration.expiry = 'turnEnd';
  expect(() => importGearEffect(card, id)).toThrow();
});

test('accepts installed module defaults from the native model, rejects customized automation', () => {
  const capture = JSON.parse(readFileSync('tests/fixtures/forge-native6-receiver/capture.json', 'utf8'));
  const shield = capture.cases.find((entry: GearRecord) => entry.key === 'shield').output;
  const { midiProperties, macroData, regionBehavior } = Object.values<GearRecord>(shield.system.activities)[0]!;
  const defaults = { midiProperties, macroData, regionBehavior };
  const globals = globalThis as GearRecord;
  const previous = globals.CONFIG;
  class ActivityModel {
    constructor(private input: GearRecord) {}
    toObject() { return { ...defaults, ...this.input }; }
  }
  globals.CONFIG = { DND5E: { activityTypes: { save: { documentClass: ActivityModel } } } };
  try {
    const card = native(linked());
    const activity = card.system.activities[saveId];
    Object.assign(activity, structuredClone(defaults));
    expect(importGearActivity(card, saveId).activities[0]!).not.toHaveProperty('midiProperties');
    expect(importGearActivity(card, saveId, true).activities[0]!.id).toBe(saveId);
    activity.midiProperties.autoConsume = true;
    expect(() => importGearActivity(card, saveId)).toThrow(/autoConsume/u);
    activity.midiProperties.autoConsume = false;
    activity.macroData.command = 'test';
    expect(() => importGearActivity(card, saveId, true)).toThrow(/command/u);
  } finally {
    if (previous === undefined) delete globals.CONFIG;
    else globals.CONFIG = previous;
  }
});
