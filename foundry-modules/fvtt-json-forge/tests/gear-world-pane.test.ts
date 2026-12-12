import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { ForgeGearPane } from '../src/gearPane';
import { GearWorldLibrary } from '../src/gearWorldLibrary';
import { makeLibraryWorld } from './gear-world-pack-fixture';

const html = readFileSync(new URL('../src/templates/forge-gear.hbs', import.meta.url), 'utf8');
const clients: JSDOM[] = [];
afterEach(() => { for (const dom of clients.splice(0)) dom.window.close(); });

type World = ReturnType<typeof makeLibraryWorld>;
const field = (id: string) => '[data-gear-' + id + ']';
const cardName = '[data-basic="name"]';
const cardDc = '[data-gear-form] [data-gear-field="dc"]';
const editDc = '[data-gear-edit-form] [data-gear-field="dc"]';
const storageKey = 'fvtt-json-forge.gear-templates.v1:world%3Agm';

async function client(world: World, options: { gm?: string; legacy?: string; mode?: 'gear' | 'modify' } = {}) {
  const dom = new JSDOM(html, { url: 'http://localhost/' });
  clients.push(dom);
  const storage = dom.window.localStorage;
  if (options.legacy) storage.setItem(storageKey, options.legacy);
  const game = { ...world.game, user: { isGM: true, id: options.gm ?? 'gm' }, packs: world.packs };
  const dialog = { accept: true, count: 0, async confirm() { dialog.count++; return dialog.accept; } };
  const foundry = { documents: world.documents, applications: { api: { DialogV2: dialog } } };
  const pane = new ForgeGearPane(game, foundry, {
    changed() {}, getAiOptions() { throw new Error('不应调用 AI'); },
  });
  const root = dom.window.document.querySelector<HTMLElement>('[data-forge-pane="gear"]')!;
  root.hidden = false;
  pane.mount(root, options.mode ?? 'gear');
  const error = () => ['library-error', 'error', 'library-status'].map(k => root.querySelector(field(k))?.textContent).join(' ');
  function find<T extends HTMLElement>(selector: string): T {
    const target = root.querySelector<T>(selector);
    if (!target) throw new Error('缺少控件 ' + selector + ' ' + error());
    return target;
  }
  async function settle() {
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(pane.locked, error()).toBe(false);
  }
  async function click(key: string) {
    const button = find<HTMLButtonElement>(field(key));
    expect(button.closest('[hidden]'), key + ' ' + error()).toBeNull();
    expect(button.disabled, key + ' ' + error()).toBe(false);
    button.click();
    await settle();
  }
  function enter(selector: string, value: string) {
    const input = find<HTMLInputElement | HTMLSelectElement>(selector);
    expect(input.closest('[hidden]'), selector + ' ' + error()).toBeNull();
    expect(input.disabled).toBe(false);
    input.value = value;
    expect(input.value, selector + ' ' + error()).toBe(value);
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  }
  const value = (selector: string) => find<HTMLInputElement>(selector).value;
  const picker = () => find<HTMLSelectElement>(field('template'));
  const choose = (id: string) => enter(field('template'), id);
  const insert = async (id: string) => { choose(id); await click('insert'); };
  const store = async (name: string, category: string) => {
    enter(field('template-name'), name);
    enter(field('template-category'), category);
    await click('store');
  };
  async function open() {
    find<HTMLDetailsElement>('[data-gear-tool="library"]').open = true;
    await settle();
    await click('refresh-library');
    find<HTMLDetailsElement>('[data-gear-tool="library"] details').open = true;
    await settle();
  }
  if (options.mode !== 'modify') await open();
  const library = new GearWorldLibrary(game, foundry);
  return { game, dialog, storage, pane, error, click, enter, value, picker, choose, insert, store, open, library,
    switchMode: async (mode: 'gear' | 'modify') => { pane.mount(root, mode); await settle(); },
    preview: () => find(field('result')).textContent,
  };
}

test('a second GM in a fresh browser can create an independent Item from a world ability', async () => {
  const w = makeLibraryWorld();
  const author = await client(w);
  expect(w.packs.size).toBe(0);
  author.enter(cardName, '不应入库 Private Ring');
  await author.insert('builtin-storm');
  await author.store('雷鸣与屏障', '元素');
  expect(w.records.size, author.error()).toBe(1);
  expect(w.calls).toHaveLength(0);
  expect(author.storage.length).toBe(0);
  expect(JSON.stringify([...w.records.values()])).not.toContain('Private Ring');
  const [template] = await author.library.list();
  expect(author.picker().value).toBe('world:' + template!.id);
  expect(template).toMatchObject({ name: '雷鸣与屏障', category: '元素', draft: { pool: { max: 7, formula: '1d6+1' } } });

  const other = await client(w, { gm: 'anotherGM' });
  expect(other.storage.length).toBe(0);
  await other.insert('world:' + template!.id);
  other.enter(cardName, '新雷戒 New Ring');
  other.enter(cardDc, '18');
  await other.click('preview');
  expect(w.calls).toHaveLength(0);
  await other.click('commit');
  const card = w.game.items.contents.find(entry => entry.name === '新雷戒 New Ring')!;
  const item = card.toObject();
  const activities = Object.values<GearRecord>(item.system.activities);
  const shield = activities.find(a => a.type === 'utility')!;
  const effect = item.effects.find((e: GearRecord) => !e.transfer);
  expect(activities.find(a => a.type === 'save')!.save.dc.formula).toBe('18');
  expect(shield.effects[0]._id).toBe(effect._id);
  expect(template!.draft.effects.map(e => e.id)).not.toContain(effect._id);
  expect(item.system.uses).toMatchObject({ spent: 0, max: '7' });
  expect(await author.library.list()).toEqual([template!]);
  await author.click('edit-template');
  author.enter(editDc, '20');
  await author.click('template-save');
  expect((await author.library.list())[0]!.draft.activities[0]!.dc).toBe(20);
  expect(card.toObject()).toEqual(item);
  expect(author.value(cardDc)).toBe('15');
  expect(w.calls).toEqual(['create']);
});

test('editing, searching, duplicating and deleting a world entry never rewrites the Item draft', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w);
  await ui.insert('builtin-thunder');
  ui.enter(cardName, '待创建的卡 Draft');
  await ui.store('雷鸣', '攻击');
  const [old] = await ui.library.list();
  await ui.click('edit-template');
  ui.enter(field('edit-name'), '雷鸣加强');
  ui.enter(field('edit-category'), '范围');
  ui.enter(editDc, '17');
  await ui.click('template-save');
  const [current] = await ui.library.list();
  expect(current, ui.error()).toMatchObject({ id: old!.id, name: '雷鸣加强', category: '范围' });
  expect(current!.draft.activities[0]!.dc).toBe(17);
  expect(ui.value(cardDc)).toBe('15');
  expect(ui.value(cardName)).toBe('待创建的卡 Draft');

  ui.enter(field('template-search'), '无匹配');
  expect(ui.picker().textContent).not.toContain('雷鸣加强');
  ui.enter(field('template-search'), '加强');
  ui.enter(field('template-filter'), '范围');
  expect(ui.picker().textContent).toContain('雷鸣加强');
  ui.enter(field('template-search'), '');
  ui.enter(field('template-filter'), '');
  ui.choose('world:' + old!.id);
  await ui.click('copy-template');
  ui.enter(field('edit-name'), '雷鸣副本');
  ui.enter(editDc, '19');
  await ui.click('template-save');
  const copy = (await ui.library.list()).find(x => x.name === '雷鸣副本')!;
  expect(copy.id).not.toBe(old!.id);
  expect(copy.draft.activities[0]!.dc).toBe(19);
  ui.choose('world:' + copy.id);
  const prompts = ui.dialog.count;
  ui.dialog.accept = false;
  await ui.click('remove-template');
  expect(ui.dialog.count).toBe(prompts + 1);
  expect(w.records.size).toBe(2);
  ui.dialog.accept = true;
  await ui.click('remove-template');
  expect(await ui.library.list()).toEqual([current!]);
  expect(ui.value(cardDc)).toBe('15');
  expect(w.calls).toHaveLength(0);
});

test('saving one ability from a loaded Item collects its linked effect only and leaves the source unchanged', async () => {
  const w = makeLibraryWorld();
  const creator = await client(w);
  creator.enter(cardName, '雷戒 Ring');
  await creator.insert('builtin-storm');
  await creator.click('preview');
  await creator.click('commit');
  const item = w.game.items.contents.find(entry => entry.name === '雷戒 Ring')!;
  const snapshot = item.toObject();
  const shield = Object.values<GearRecord>(snapshot.system.activities).find(a => a.type === 'utility')!;
  const writes = w.calls.length;
  const ui = await client(w, { mode: 'modify' });
  ui.enter(field('target'), item.id);
  await ui.click('load');
  await ui.open();
  ui.enter(field('template-source'), 'a:' + shield._id);
  await ui.store('风暴屏障', '防御');
  const [saved] = await ui.library.list();
  expect(saved?.draft.activities, ui.error()).toHaveLength(1);
  expect(saved!.draft.effects).toHaveLength(1);
  expect(saved!.draft.pool).toBeUndefined();
  const [activity] = saved!.draft.activities;
  const [effect] = saved!.draft.effects;
  expect(activity).toMatchObject({ type: 'utility', effectIds: [effect!.id], uses: { max: 1, period: 'sr' } });
  expect(effect).toMatchObject({ kind: 'ac', value: '2', transfer: false });
  expect(activity!.id).not.toBe(shield._id);
  expect(effect!.id).not.toBe(shield.effects[0]._id);
  expect(item.toObject()).toEqual(snapshot);
  expect(w.calls).toHaveLength(writes);
});

test('inserting after a fresh read compares template content and still rejects a changed ability', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w);
  await ui.insert('builtin-thunder');
  await ui.store('震雷', '临时元素');
  const [saved] = await ui.library.list();
  const other = await client(w, { gm: 'another' });
  w.records.get(saved!.id)!._stats.modifiedTime++;
  await other.insert('world:' + saved!.id);
  expect(other.value(cardDc)).toBe('15');
  const [fresh] = await ui.library.list();
  const changed = structuredClone(fresh!.draft);
  changed.activities[0]!.dc = 17;
  await ui.library.update(fresh!, '震雷', '临时元素', changed);
  await other.insert('world:' + saved!.id);
  expect(other.error()).toContain('这个模板已改变');
});

test('removing a selected ability cannot silently publish the rest of the draft', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w);
  await ui.insert('builtin-storm');
  const source = field('template-source');
  const select = clients[0]!.window.document.querySelector<HTMLSelectElement>(source)!;
  const thunder = [...select.options].find(o => o.text.includes('震雷'))!;
  ui.enter(source, thunder.value);
  await ui.click('remove');
  expect(ui.value(source)).toBe('');
  await ui.store('只想保存震雷', '豁免');
  expect(ui.error()).toContain('重新选择');
  expect(w.records.size).toBe(0);
  ui.enter(source, 'all');
  await ui.store('剩余能力', '防护');
  expect(w.records.size).toBe(1);
});

test('damaged local entries are isolated during migration without rewriting the browser or exposing their contents', async () => {
  const w = makeLibraryWorld();
  const legacy = JSON.stringify([null,
    { id: 'legacyExample008', name: 'invalid-private-marker', draft: { activities: [], effects: [] } },
    { id: 'legacyExample009', name: '可用的护佑', draft: { activities: [],
      effects: [{ id: 'legacyEffect0001', name: '防护 Ward', kind: 'ac', value: '1', transfer: true }] } }]);
  const ui = await client(w, { legacy });
  expect(ui.error()).toContain('已跳过 2');
  expect(ui.error()).not.toContain('invalid-private-marker');
  expect(ui.picker().textContent).toContain('可用的护佑');
  await ui.click('migrate');
  expect((await ui.library.list()).map(entry => entry.name)).toEqual(['可用的护佑']);
  expect(ui.storage.getItem(storageKey)).toBe(legacy);
  expect(ui.error()).toContain('已跳过 2');
});

test('migration is explicit, retryable in another session, and preserves the exact old browser record', async () => {
  const w = makeLibraryWorld();
  const legacy = JSON.stringify([{ id: 'legacyExample001', name: '旧版护佑', draft: { activities: [],
    effects: [{ id: 'legacyEffect0001', name: '防护 Ward', kind: 'ac', value: '1', transfer: true }] } }]);
  const ui = await client(w, { legacy });
  expect(w.packs.size).toBe(0);
  expect(ui.picker().textContent).toContain('旧版护佑');
  ui.dialog.accept = false;
  await ui.click('migrate');
  expect(ui.dialog.count).toBe(1);
  expect(w.packs.size).toBe(0);
  ui.dialog.accept = true;
  await ui.click('migrate');
  expect(w.records.size, ui.error()).toBe(1);
  expect(ui.storage.getItem(storageKey)).toBe(legacy);
  const migrated = await ui.library.list();
  const again = await client(w, { legacy });
  await again.click('migrate');
  expect(await again.library.list()).toEqual(migrated);
  expect(again.storage.getItem(storageKey)).toBe(legacy);
  const colleague = await client(w, { gm: 'second' });
  await colleague.insert('world:' + migrated[0]!.id);
  colleague.enter(cardName, '防护之戒 Ward Ring');
  await colleague.click('preview');
  expect(colleague.error()).not.toContain('请检查');
  expect(colleague.value('[data-gear-form] [data-gear-effect] [data-gear-field="name"]')).toBe('防护 Ward');
  expect(colleague.storage.length).toBe(0);
  expect(w.calls).toHaveLength(0);
});

test('concurrent GMs cannot silently overwrite an edited template with a stale form', async () => {
  const w = makeLibraryWorld();
  const first = await client(w);
  await first.insert('builtin-thunder');
  await first.store('闪电', '范围');
  const [initial] = await first.library.list();
  const second = await client(w, { gm: 'otherGM' });
  second.choose('world:' + initial!.id);
  await second.click('edit-template');
  second.enter(editDc, '16');
  await first.click('edit-template');
  first.enter(editDc, '18');
  await first.click('template-save');
  await second.click('template-save');
  expect(second.value(editDc)).toBe('16');
  expect((await first.library.list())[0]!.draft.activities[0]!.dc).toBe(18);
  expect(w.records.size).toBe(1);
  expect(w.calls).toHaveLength(0);
});

test('migration skips equivalent full-width names and continues with later entries', async () => {
  const w = makeLibraryWorld();
  const seed = await client(w);
  await seed.insert('builtin-thunder');
  await seed.store('雷鸣 A', '范围');
  const [existing] = await seed.library.list();
  const legacy = JSON.stringify(['雷鸣 Ａ', '春雷 B'].map((name, index) => ({
    id: 'legacyExample00' + index, name, draft: existing!.draft,
  })));
  const ui = await client(w, { legacy });
  await ui.click('migrate');
  const entries = await ui.library.list();
  expect(entries.map(entry => entry.name).sort(), ui.error()).toEqual(['雷鸣 A', '春雷 B'].sort());
  expect(entries.find(entry => entry.id === existing!.id)).toEqual(existing);
  expect(ui.storage.getItem(storageKey)).toBe(legacy);
});

test('locking the library or losing GM access cannot fall back to a browser save or destroy a draft', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w);
  await ui.insert('builtin-thunder');
  await ui.store('雷鸣', '范围');
  const baseline = structuredClone(w.records);
  ui.enter(cardDc, '19');
  w.pack.locked = true;
  await ui.store('新雷鸣', '范围');
  expect(ui.error()).toMatch(/锁定|解锁/);
  expect(ui.value(cardDc)).toBe('19');
  expect(w.records).toEqual(baseline);
  w.pack.locked = false;
  ui.game.user.isGM = false;
  await ui.store('失去权限', '范围');
  expect(ui.error()).toMatch(/GM|权限/);
  expect(ui.value(cardDc)).toBe('19');
  expect(ui.pane.hasDraft).toBe(true);
  expect(ui.storage.length).toBe(0);
  expect(w.records).toEqual(baseline);
  expect(w.calls).toHaveLength(0);
});

test('a failed import keeps both old entries and can be retried without replacing the successful write', async () => {
  const w = makeLibraryWorld();
  const legacy = JSON.stringify(['甲', '乙'].map((name, i) => ({
    id: 'legacyExample00' + i, name, draft: { activities: [],
      effects: [{ id: 'legacyEffect000' + i, name, kind: 'ac', value: '1', transfer: true }] },
  })));
  const ui = await client(w, { legacy });
  w.faults.rejectTemplate = '乙';
  await ui.click('migrate');
  expect(ui.error()).toContain('写入中断');
  expect(ui.error()).toContain('已导入 1 条');
  expect(ui.storage.getItem(storageKey)).toBe(legacy);
  const partial = await ui.library.list();
  expect(partial.map(t => t.name)).toEqual(['甲']);
  w.faults.rejectTemplate = '';
  await ui.click('migrate');
  const complete = await ui.library.list();
  expect(complete.map(t => t.name).sort()).toEqual(['甲', '乙'].sort());
  expect(complete.find(t => t.name === '甲')).toEqual(partial[0]);
  expect(ui.storage.getItem(storageKey)).toBe(legacy);
});

test('mode changes preserve the separate template editor and saving it keeps the reviewed original Item plan', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w, { mode: 'modify' });
  ui.enter(field('target'), w.ring.id);
  await ui.click('load');
  await ui.open();
  await ui.insert('builtin-thunder');
  await ui.click('preview');
  const review = ui.preview();
  expect(review).toContain('DC 15');
  await ui.store('新雷鸣', '范围');
  await ui.click('edit-template');
  ui.enter(editDc, '18');
  ui.enter(field('edit-name'), '强雷鸣');
  await ui.switchMode('gear');
  ui.enter(cardName, '独立草稿 Independent');
  await ui.switchMode('modify');
  expect(ui.value(editDc)).toBe('18');
  expect(ui.value(field('edit-name'))).toBe('强雷鸣');
  await ui.click('template-save');
  expect(ui.preview()).toBe(review);
  expect(ui.value(cardDc)).toBe('15');
  expect(w.calls).toHaveLength(0);
  await ui.click('commit');
  const activity = Object.values<GearRecord>(w.ring.toObject().system.activities).find(a => a.type === 'save');
  expect(activity?.save.dc.formula, ui.error()).toBe('15');
  expect((await ui.library.list())[0]!.draft.activities[0]!.dc).toBe(18);
  await ui.switchMode('gear');
  expect(ui.value(cardName)).toBe('独立草稿 Independent');
});

test('sensitive text and explicit spell references stay out of the world pack and remain editable', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w);
  await ui.insert('builtin-thunder');
  await ui.store('雷鸣', 'password=not-a-real-secret');
  expect(ui.error()).toMatch(/密钥|连接|凭据|敏感/);
  expect(w.packs.size).toBe(0);
  await ui.click('add="cast"');
  const ref = '[data-gear-form] [data-gear-field="spellUuid"]';
  ui.enter(ref, 'Item.ExternalSpell001');
  await ui.store('复合模板', '范围');
  expect(ui.error()).toMatch(/外部|法术|链接/);
  expect(ui.value(ref)).toBe('Item.ExternalSpell001');
  expect(ui.value(cardDc)).toBe('15');
  expect(w.packs.size).toBe(0);
  expect(w.calls).toHaveLength(0);
});
