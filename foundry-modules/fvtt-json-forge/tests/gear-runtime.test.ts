import { describe, expect, test } from 'bun:test';
import { compileGearDraft, emptyGearBasics, type GearChanges, type GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { commitGearPlan, prepareGearPlan, undoGearPlan } from '../src/gearRuntime';
import { MODULE_ID } from '../src/runtime';
import { makeGearWorld as fixture } from './gear-world-fixture';

const id = 'ExistingRing0001';
const oldAct = 'ExistingAct00001';
const oldEffect = 'OldBonus00000001';
const newAct = 'ThunderSave00001';
const newEffect = 'NewStatus0000001';

function addition(): GearChanges {
  return {
    fields: {},
    activities: [{ _id: newAct, type: 'save', name: '震雷 Thunderclap',
      save: { ability: ['dex'], dc: { calculation: '', formula: '15' } },
      target: { template: { type: 'sphere', size: '10', units: 'ft' } },
      consumption: { spellSlot: false, targets: [{ type: 'itemUses', value: '1', target: '' }] },
      damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] },
      effects: [{ _id: newEffect, onSave: false }] }],
    effects: [{ _id: newEffect, type: 'base', name: '倒地 Prone', statuses: ['prone'], transfer: false, system: { changes: [] } }],
  };
}

describe('Gear world checkout and local undo', () => {
  test('previews locally, appends an activity and linked effect, then removes just those additions', async () => {
    const { game, ring, calls } = fixture();
    const before = ring.toObject();
    const changes = addition();
    const plan = await prepareGearPlan(game, id, changes);
    expect(calls).toEqual([]);
    changes.activities[0]!.save.dc.formula = '33';
    const receipt = await commitGearPlan(game, plan);
    expect(receipt.kind).toBe('updated');
    expect(ring.data.system.activities[newAct].save.dc.formula).toBe('15');
    expect(ring.data.system.activities[oldAct]).toEqual(before.system.activities[oldAct]);
    expect(ring.data.system.uses).toEqual(before.system.uses);
    expect(ring.data.effects.map((e: GearRecord) => e._id)).toEqual([oldEffect, newEffect]);
    expect(ring.data.flags).toEqual(before.flags);
    await undoGearPlan(game, receipt);
    expect(ring.data.system).toEqual(before.system);
    expect(ring.data.effects).toEqual(before.effects);
    expect(calls).not.toContain('delete');
    await expect(undoGearPlan(game, receipt)).rejects.toThrow();
    await expect(commitGearPlan(game, plan)).rejects.toThrow();
  });
  test('requires explicit edit IDs and keeps unrelated fields and spent counters', async () => {
    const { game, ring } = fixture();
    const before = ring.toObject();
    const changes: GearChanges = { fields: { 'system.uses.max': '4' },
      activities: [{ _id: oldAct, type: 'utility', name: '新活动', uses: { max: '4', spent: 0 } }],
      effects: [{ _id: oldEffect, type: 'base', name: '新加值',
        system: { changes: [{ key: 'system.attributes.ac.bonus', value: '2', type: 'add' }] } }] };
    await expect(prepareGearPlan(game, id, changes)).rejects.toThrow();
    changes.replaceActivityIds = [oldAct];
    changes.replaceEffectIds = [oldEffect];
    const receipt = await commitGearPlan(game, await prepareGearPlan(game, id, changes));
    expect(ring.data.system.uses).toMatchObject({ max: '4', spent: 1 });
    expect(ring.data.system.activities[oldAct]).toMatchObject({
      name: '新活动', uses: { max: '4', spent: 1 }, img: 'icons/original.webp', flags: { other: { keep: true } }, sort: 1000,
    });
    expect(ring.data.effects[0].flags).toEqual(before.effects[0].flags);
    await undoGearPlan(game, receipt);
    expect(ring.data.system).toEqual(before.system);
    expect(ring.data.effects).toEqual(before.effects);
  });
  test.each(['gm', 'world', 'user', 'version', 'owner', 'pack', 'parent', 'source', 'plan'] as const)('rejects a changed %s before commit', async change => {
    const { game, ring, calls } = fixture();
    const plan = await prepareGearPlan(game, id, addition());
    if (change === 'gm') game.user.isGM = false;
    if (change === 'world') game.world.id = 'other';
    if (change === 'user') game.user.id = 'other';
    if (change === 'version') game.version = '14.370';
    if (change === 'owner') ring.isOwner = false;
    if (change === 'pack') ring.pack = 'another.pack';
    if (change === 'parent') ring.parent = {};
    if (change === 'source') ring.data.system.uses.spent++;
    if (change === 'plan') plan.after.name = 'changed';
    await expect(commitGearPlan(game, plan)).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  test('rejects unapproved overwrites, unknown writes and native field loss during preview', async () => {
    const { game, faults, calls } = fixture();
    for (const fields of [{ 'system.uses.spent': 0 }, { 'flags.other': {} }, { 'system.activities': {} }, { 'system.uses.max': '0' }]) {
      await expect(prepareGearPlan(game, id, { ...addition(), fields })).rejects.toThrow();
    }
    faults.dropNative = true;
    await expect(prepareGearPlan(game, id, addition())).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  test('rejects later edits on undo and never acts on a different card', async () => {
    const { game, ring, calls } = fixture();
    const receipt = await commitGearPlan(game, await prepareGearPlan(game, id, addition()));
    ring.data.name = 'GM changed the name';
    const count = calls.length;
    await expect(undoGearPlan(game, receipt)).rejects.toThrow();
    expect(calls).toHaveLength(count);
    expect(ring.data.system.activities[newAct]).toBeDefined();
  });
  test('rejects a replacement document with the identical ID and source, and forged or edited receipts', async () => {
    const { game, ring, cards, calls } = fixture();
    const plan = await prepareGearPlan(game, id, addition());
    const replace = () => cards.set(id, new game.items.documentClass(ring.toObject()));
    replace();
    await expect(commitGearPlan(game, plan)).rejects.toThrow();
    expect(calls).toEqual([]);
    cards.set(id, ring);
    const receipt = await commitGearPlan(game, await prepareGearPlan(game, id, addition()));
    const count = calls.length;
    await expect(undoGearPlan(game, structuredClone(receipt))).rejects.toThrow();
    replace();
    await expect(undoGearPlan(game, receipt)).rejects.toThrow();
    cards.set(id, ring);
    receipt.kind = 'created';
    await expect(undoGearPlan(game, receipt)).rejects.toThrow();
    expect(calls).toHaveLength(count);
    expect(cards.get(id)).toBe(ring);
  });
  test.each(['continuous', 'intervening', 'after-undo'])('keeps exact revision checks across %s undo', async scenario => {
    const { game, ring } = fixture();
    const save = async (max: string) => commitGearPlan(game, await prepareGearPlan(game, id,
      { fields: { 'system.uses.max': max }, activities: [], effects: [] }));
    const first = await save('4');
    if (scenario === 'intervening') ring.data._stats.modifiedTime++;
    const second = await save('5');
    await expect(undoGearPlan(game, first)).rejects.toThrow();
    await undoGearPlan(game, second);
    expect(ring.data.system.uses.max).toBe('4');
    expect(ring.data._stats.modifiedTime).toBeGreaterThan(first.after._stats.modifiedTime);
    if (scenario === 'after-undo') ring.data._stats.modifiedTime++;
    if (scenario === 'continuous') {
      await undoGearPlan(game, first);
      expect(ring.data.system.uses.max).toBe('3');
    } else {
      await expect(undoGearPlan(game, first)).rejects.toThrow();
      expect(ring.data.system.uses.max).toBe('4');
    }
  });
  test.each(['rejectUpdate', 'drift', 'throwAfterEffect'] as const)('compensates local additions on %s and never deletes the original', async reason => {
    const { game, ring, faults, calls } = fixture();
    const before = ring.toObject();
    const plan = await prepareGearPlan(game, id, addition());
    faults[reason] = true;
    await expect(commitGearPlan(game, plan)).rejects.toThrow();
    expect(ring.data.system).toEqual(before.system);
    expect(ring.data.effects).toEqual(before.effects);
    expect(calls).not.toContain('delete');
  });
  test('reports incomplete cleanup with the precise card and effect', async () => {
    const { game, faults } = fixture();
    faults.rejectUpdate = faults.rejectRollback = true;
    await expect(commitGearPlan(game, await prepareGearPlan(game, id, addition()))).rejects.toThrow(new RegExp(newEffect));
  });
  test('a failed readback rolls back just the leaves still matching our write', async () => {
    const { game, ring } = fixture();
    const plan = await prepareGearPlan(game, id, {
      fields: { 'system.uses.max': '4' },
      activities: [{ _id: oldAct, type: 'utility', name: '我的改名', uses: { max: '3' } }],
      effects: [{ _id: oldEffect, type: 'base', name: '我的加值' }],
      replaceActivityIds: [oldAct], replaceEffectIds: [oldEffect],
    });
    const update = ring.update.bind(ring);
    ring.update = async changes => {
      const result = await update(changes);
      ring.update = update;
      ring.data.system.uses.max = '7';
      ring.data.system.activities[oldAct].name = '另一位 GM 的修改';
      ring.data.system.activities[oldAct].description = { value: '新文字' };
      ring.data.effects[0].name = '另一位 GM 的效果';
      return result;
    };
    await expect(commitGearPlan(game, plan)).rejects.toThrow(/回退未完成/);
    expect(ring.data.system.uses.max).toBe('7');
    expect(ring.data.system.activities[oldAct]).toMatchObject({ name: '另一位 GM 的修改', uses: { max: '2' }, description: { value: '新文字' } });
    expect(ring.data.effects[0].name).toBe('另一位 GM 的效果');
  });
  test('saves an independent copy and only deletes the new card on explicit undo', async () => {
    const { game, ring, cards } = fixture();
    ring.data.system.description = { value: '<p>原文</p>' };
    ring.data.system.identifier = 'echo';
    ring.data.system.activities[oldAct].macroData = { name: '', command: '' };
    const before = ring.toObject();
    const changes = addition();
    changes.fields.name = '第二枚回声之戒';
    const receipt = await commitGearPlan(game, await prepareGearPlan(game, id, changes, true));
    expect(receipt.kind).toBe('created');
    expect(receipt.id).not.toBe(id);
    expect(receipt.after.name).toBe('第二枚回声之戒');
    expect(receipt.after.system.identifier).not.toBe('echo');
    expect(receipt.after.flags?.[MODULE_ID]).toBeUndefined();
    expect(receipt.after.effects[0].origin).toBe('Item.' + receipt.id);
    expect(receipt.after.system.activities[oldAct].name).toBe('旧活动');
    expect(receipt.after.system.uses.spent).toBe(1);
    expect(ring.toObject()).toEqual(before);
    await undoGearPlan(game, receipt);
    expect(cards.size).toBe(1);
    expect(ring.toObject()).toEqual(before);
  });
  test('rejects executable third-party flags on copy without changing an existing card', async () => {
    const { game, ring, calls } = fixture();
    ring.data.flags['midi-qol'] = { onUseMacroName: 'Old Macro' };
    await expect(prepareGearPlan(game, id, addition(), true)).rejects.toThrow();
    expect(calls).toEqual([]);
  });
  test('accepts native patches from the draft compiler for both new and existing items', async () => {
    const { game, ring } = fixture();
    for (const original of [ring.toObject(), undefined]) {
      const changes = compileGearDraft({
        basics: original ? undefined : { ...emptyGearBasics(), name: '雷鸣戒 Thunder Ring', subtype: 'ring' },
        pool: { max: 5, period: 'dawn' },
        activities: [{ id: newAct, name: '震雷 Thunderclap', type: 'save', activation: 'action', ability: 'dex',
          dc: 15, damage: [{ formula: '4d6', type: 'thunder' }], onSave: 'half',
          template: { type: 'sphere', size: 10 }, effectIds: [newEffect], cost: 2 }],
        effects: [{ id: newEffect, name: '倒地 Prone', kind: 'status', value: 'prone', transfer: false }],
      }, original);
      const receipt = await commitGearPlan(game, await prepareGearPlan(game, original?._id, changes));
      const activity = receipt.after.system.activities[newAct];
      expect(activity.save.dc.formula).toBe('15');
      expect(activity.damage.onSave).toBe('half');
      expect(activity.effects).toEqual([{ _id: newEffect, onSave: false }]);
      expect(receipt.after.system.uses.spent).toBe(original ? 1 : 0);
      await undoGearPlan(game, receipt);
    }
  });
  test('creates and reads back a new world Item, cleans up only its own failed creation', async () => {
    const { game, cards, faults } = fixture();
    const changes = addition();
    changes.fields = { type: 'equipment', name: '新戒指', 'system.type.value': 'ring', 'system.uses.max': '3', 'system.uses.spent': 0 };
    faults.drift = true;
    await expect(commitGearPlan(game, await prepareGearPlan(game, undefined, changes))).rejects.toThrow();
    expect(cards.size).toBe(1);
    faults.drift = false;
    const receipt = await commitGearPlan(game, await prepareGearPlan(game, undefined, changes));
    expect(receipt.after.folder).toBe('items');
    expect(receipt.after.type).toBe('equipment');
    expect(cards.size).toBe(2);
    await undoGearPlan(game, receipt);
    expect(cards.size).toBe(1);
  });
});
