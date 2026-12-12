import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { ForgeGearPane } from '../src/gearPane';
import { MODULE_ID } from '../src/runtime';
import { makeGearWorld } from './gear-world-fixture';

const html = readFileSync(new URL('../src/templates/forge-gear.hbs', import.meta.url), 'utf8');
let dom: JSDOM;
afterEach(() => dom.window.close());

function editor(mode: 'gear' | 'modify') {
  dom = new JSDOM(html, { url: 'http://localhost/' });
  const root = dom.window.document.querySelector<HTMLElement>('[data-forge-pane="gear"]')!;
  root.hidden = false;
  const world = makeGearWorld();
  const dialog = { accept: true, prompts: 0, async confirm() { dialog.prompts++; return dialog.accept; } };
  const pane = new ForgeGearPane(world.game, { applications: { api: { DialogV2: dialog } } }, {
    changed() {},
    getAiOptions() { throw new Error('本地编辑不应调用 AI'); },
  });
  pane.mount(root, mode);

  function element<T extends HTMLElement = HTMLElement>(selector: string) {
    const el = root.querySelector<T>(selector);
    if (!el) throw new Error('面板缺少控件 ' + selector + ' ' + root.querySelector('[data-gear-error]')?.textContent);
    return el;
  }
  const text = (key: string) => element('[data-gear-' + key + ']').textContent;
  const enter = (selector: string, value: string) => {
    const el = element<HTMLInputElement | HTMLSelectElement>(selector);
    expect(el.closest('[hidden]'), selector).toBeNull();
    expect(el.disabled).toBe(false);
    el.value = value;
    expect(el.value).toBe(value);
    el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    if (el.tagName === 'SELECT') el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  };
  const activity = (field: string, value: string) =>
    enter('[data-gear-activity] [data-gear-field="' + field + '"]', value);
  const click = async (key: string) => {
    const el = element<HTMLButtonElement>('[data-gear-' + key + ']');
    expect(el.closest('[hidden]'), key).toBeNull();
    expect(el.disabled, key + ' ' + text('error')).toBe(false);
    el.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(pane.locked).toBe(false);
  };
  const load = async (target = world.ring) => {
    enter('[data-gear-target]', target.id);
    await click('load');
    expect(text('name')).toContain(target.name);
  };
  const insert = async () => {
    enter('[data-gear-template]', 'builtin-thunder');
    await click('insert');
  };
  const linkEffect = async () => {
    await click('add-effect');
    enter('[data-gear-effect] [data-gear-field="name"]', '失衡 Prone');
    enter('[data-gear-effect] [data-gear-field="kind"]', 'status');
    enter('[data-gear-effect] [data-gear-field="value"]', 'prone');
    element('[data-gear-activity] [data-gear-field^="effect."]').click();
  };
  const preview = async () => {
    const writes = world.calls.length;
    await click('preview');
    expect(element<HTMLButtonElement>('[data-gear-commit]').disabled, text('error')).toBe(false);
    expect(world.calls).toHaveLength(writes);
  };
  const newCard = () => {
    expect(world.cards.size, text('error')).toBe(2);
    return world.game.items.contents.find(card => card.id !== world.ring.id)!;
  };
  const createSource = async () => {
    enter('[data-basic="name"]', '风暴之戒 Storm Ring');
    await insert();
    await linkEffect();
    await preview();
    await click('commit');
    const source = newCard();
    pane.mount(root, 'modify');
    return source;
  };
  return { ...world, pane, dialog, element, text, enter, activity, click, load, insert, linkEffect, preview, newCard, createSource };
}

function savedActivity(item: GearRecord) {
  const activity = Object.values<GearRecord>(item.system.activities).find(a => a.type === 'save');
  if (!activity) throw new Error('写回物品缺少原生豁免活动');
  return activity;
}

test('manual creation previews and saves the entered DC, damage, area, charges and linked status', async () => {
  const ui = editor('gear');
  ui.enter('[data-basic="name"]', '霜冻之戒 Frost Ring');
  ui.enter('[data-basic="subtype"]', 'ring');
  await ui.click('pool-enable');
  ui.enter('[data-pool="max"]', '6');
  ui.enter('[data-pool="period"]', 'dawn');
  ui.enter('[data-pool="formula"]', '1d4+1');
  await ui.click('add="save"');
  ui.activity('name', '霜爆 Frost Burst');
  ui.activity('ability', 'con');
  ui.activity('dc', '17');
  ui.activity('damage.0.formula', '3d8');
  ui.activity('damage.0.type', 'cold');
  ui.activity('onSave', 'half');
  ui.activity('range', '90');
  ui.activity('template.type', 'sphere');
  ui.activity('template.size', '20');
  ui.activity('cost', '2');
  await ui.linkEffect();
  expect(ui.pane.hasDraft).toBe(true);
  await ui.preview();
  for (const label of ['霜冻之戒', 'DC 17', '3d8 寒冷', '成功时伤害减半', '90 尺', '20 尺球形', '失衡', '豁免失败']) {
    expect(ui.text('result')).toContain(label);
  }
  await ui.click('commit');
  const card = ui.newCard().toObject();
  expect(card.name).toBe('霜冻之戒 Frost Ring');
  expect(card.system.type.value).toBe('ring');
  expect(card.system.uses).toMatchObject({ max: '6', spent: 0, recovery: [{ period: 'dawn', formula: '1d4+1' }] });
  expect(card.effects).toHaveLength(1);
  expect(card.effects[0]).toMatchObject({ name: '失衡 Prone', transfer: false, statuses: ['prone'] });
  expect(savedActivity(card)).toMatchObject({
    name: '霜爆 Frost Burst', save: { ability: ['con'], dc: { formula: '17' } },
    damage: { onSave: 'half', parts: [{ number: 3, denomination: 8, types: ['cold'] }] },
    range: { value: '90', units: 'ft' }, target: { template: { type: 'sphere', size: '20', units: 'ft' } },
    consumption: { targets: [{ type: 'itemUses', value: '2' }] },
    effects: [{ _id: card.effects[0]._id, onSave: false }],
  });
  expect(ui.calls).toEqual(['create']);
});

test('editing invalidates preview, cancellation writes nothing, confirmation and undo preserve existing data', async () => {
  const ui = editor('modify');
  const original = ui.ring.toObject();
  await ui.load();
  expect(ui.text('before')).toContain('旧活动');
  expect(ui.text('before')).toContain('剩余 2 / 3');
  await ui.insert();
  await ui.linkEffect();
  await ui.preview();
  expect(ui.text('result')).toContain('DC 15');
  ui.activity('dc', '16');
  expect(ui.element<HTMLButtonElement>('[data-gear-commit]').disabled).toBe(true);
  await ui.preview();
  expect(ui.text('result')).toContain('DC 16');
  ui.dialog.accept = false;
  const prompts = ui.dialog.prompts;
  await ui.click('commit');
  expect(ui.dialog.prompts).toBe(prompts + 1);
  expect(ui.calls).toEqual([]);
  expect(ui.ring.toObject()).toEqual(original);
  ui.dialog.accept = true;
  await ui.click('commit');
  const updated = ui.ring.toObject();
  expect(savedActivity(updated)).toMatchObject({
    save: { ability: ['dex'], dc: { formula: '16' } }, damage: { onSave: 'half' },
    effects: [{ _id: updated.effects[1]._id, onSave: false }],
  });
  expect(updated.system.activities.ExistingAct00001).toEqual(original.system.activities.ExistingAct00001);
  expect(updated.system.uses).toEqual(original.system.uses);
  expect(updated.flags).toEqual(original.flags);
  expect(updated.effects[0]).toEqual(original.effects[0]);
  expect(ui.text('receipts')).toContain(ui.ring.name);
  await ui.click('undo');
  expect(ui.ring.data.system).toEqual(original.system);
  expect(ui.ring.data.effects).toEqual(original.effects);
  expect(ui.cards.get(ui.ring.id)).toBe(ui.ring);
});

test('saving a separate copy and undoing it both leave the original untouched', async () => {
  const ui = editor('modify');
  const original = ui.ring.toObject();
  await ui.load();
  await ui.insert();
  await ui.click('as-copy');
  ui.enter('[data-gear-copy-name]', '[[1d20]]');
  await ui.click('preview');
  expect(ui.text('error')).toContain('物品名称');
  expect(ui.element<HTMLButtonElement>('[data-gear-commit]').disabled).toBe(true);
  expect(ui.calls).toHaveLength(0);
  ui.enter('[data-gear-copy-name]', '雷鸣回声 Thunder Echo');
  await ui.preview();
  expect(ui.text('result')).toContain('原物品不变');
  await ui.click('commit');
  const copy = ui.newCard();
  expect(copy.name).toBe('雷鸣回声 Thunder Echo');
  expect(copy.data.flags?.[MODULE_ID]).toBeUndefined();
  expect(copy.data.system.uses).toEqual(original.system.uses);
  expect(copy.data.effects[0].origin).toBe(copy.uuid);
  expect(savedActivity(copy.data).save.dc.formula).toBe('15');
  expect(ui.ring.toObject()).toEqual(original);
  await ui.click('undo');
  expect(ui.calls).toEqual(['create', 'delete']);
  expect(ui.cards.has(copy.id)).toBe(false);
  expect(ui.ring.toObject()).toEqual(original);
});

test('repeating a template shows the duplicate ability warning before any write', async () => {
  const ui = editor('gear');
  ui.enter('[data-basic="name"]', '双雷戒 Twin Ring');
  await ui.insert();
  await ui.insert();
  await ui.preview();
  expect(ui.text('result')).toContain('同名活动');
  expect(ui.calls).toHaveLength(0);
});

test('copying an ability from another Item remaps its bound effect without modifying its source', async () => {
  const ui = editor('gear');
  const source = await ui.createSource();
  const snapshot = source.toObject();
  await ui.load();
  ui.enter('[data-gear-copy-item]', source.id);
  const option = [...ui.element<HTMLSelectElement>('[data-gear-copy-entry]').options].find(o => o.text.includes('震雷'));
  expect(option).toBeDefined();
  ui.enter('[data-gear-copy-entry]', option!.value);
  await ui.click('insert-copy');
  await ui.preview();
  await ui.click('commit');
  const copied = savedActivity(ui.ring.data);
  expect(copied._id).not.toBe(savedActivity(snapshot)._id);
  expect(copied.save).toEqual(savedActivity(snapshot).save);
  expect(copied.consumption).toEqual(savedActivity(snapshot).consumption);
  expect(ui.ring.data.effects[1]._id).not.toBe(snapshot.effects[0]._id);
  expect(copied.effects).toMatchObject([{ _id: ui.ring.data.effects[1]._id, onSave: false }]);
  expect(source.toObject()).toEqual(snapshot);
});

test('editing an existing Save and effect keeps their IDs, spent charges and link through undo', async () => {
  const ui = editor('gear');
  const card = await ui.createSource();
  card.data.system.uses.spent = 2;
  const original = card.toObject();
  const id = savedActivity(original)._id;
  await ui.load(card);
  await ui.click('edit-activity="' + id + '"');
  ui.activity('dc', '19');
  await ui.click('edit-effect="' + original.effects[0]._id + '"');
  ui.enter('[data-gear-effect] [data-gear-field="name"]', '失去平衡 Off Balance');
  await ui.click('pool-enable');
  ui.enter('[data-pool="max"]', '5');
  await ui.preview();
  expect(ui.text('result')).toContain('DC 15');
  expect(ui.text('result')).toContain('DC 19');
  await ui.click('commit');
  expect(card.data.system.uses).toMatchObject({ max: '5', spent: 2 });
  expect(Object.keys(card.data.system.activities)).toEqual([id]);
  expect(savedActivity(card.data)).toMatchObject({ save: { dc: { formula: '19' } }, effects: savedActivity(original).effects });
  expect(card.data.effects).toEqual([{ ...original.effects[0], name: '失去平衡 Off Balance' }]);
  await ui.click('undo="0"');
  expect(card.data.system).toEqual(original.system);
  expect(card.data.effects).toEqual(original.effects);
  expect(ui.cards.get(card.id)).toBe(card);
});

test('another GM spending charges after preview prevents a stale update', async () => {
  const ui = editor('modify');
  await ui.load();
  await ui.insert();
  await ui.preview();
  ui.ring.data.system.uses.spent++;
  const latest = ui.ring.toObject();
  await ui.click('commit');
  expect(ui.ring.toObject()).toEqual(latest);
  expect(ui.calls).toEqual([]);
  expect(ui.element('[data-gear-error]').hidden).toBe(false);
  expect(ui.text('error')).toBeTruthy();
  expect(ui.pane.hasDraft).toBe(true);
});

test('invalid input blocks preview and repeated clicks cannot write while confirmation is open', async () => {
  const ui = editor('modify');
  await ui.load();
  await ui.insert();
  ui.activity('dc', '0');
  await ui.click('preview');
  const commit = ui.element<HTMLButtonElement>('[data-gear-commit]');
  expect(commit.disabled).toBe(true);
  expect(ui.element('[data-gear-error]').hidden).toBe(false);
  ui.activity('dc', '15');
  await ui.preview();
  const approval = Promise.withResolvers<boolean>();
  ui.dialog.confirm = () => approval.promise;
  const pending = ui.click('commit');
  expect(ui.pane.locked).toBe(true);
  expect(commit.disabled).toBe(true);
  commit.click();
  expect(ui.calls).toEqual([]);
  approval.resolve(true);
  await pending;
  expect(ui.calls).toEqual(['update']);
  expect(savedActivity(ui.ring.data).save.dc.formula).toBe('15');
});

test('an update failure rolls back the added effect, reports the cause and leaves the draft editable', async () => {
  const ui = editor('modify');
  const original = ui.ring.toObject();
  await ui.load();
  await ui.insert();
  await ui.linkEffect();
  await ui.preview();
  ui.faults.rejectUpdate = true;
  await ui.click('commit');
  expect(ui.calls).toEqual(['add effect', 'update', 'delete effect']);
  expect(ui.ring.data.system).toEqual(original.system);
  expect(ui.ring.data.effects).toEqual(original.effects);
  expect(ui.text('error')).toContain('write refused');
  expect(ui.pane.hasDraft).toBe(true);
  ui.faults.rejectUpdate = false;
  ui.activity('dc', '18');
  await ui.preview();
  await ui.click('commit');
  expect(savedActivity(ui.ring.data).save.dc.formula).toBe('18');
  expect(ui.ring.data.effects).toHaveLength(2);
});
