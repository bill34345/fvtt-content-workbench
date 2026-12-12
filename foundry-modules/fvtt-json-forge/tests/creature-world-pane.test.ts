import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { ManagedForgeSourceLibrary, MemoryForgeSourceLibraryStore } from '@fvtt-json-generator/forge-browser-runtime/source-library';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { createForgeActorApplicationClass } from '../src/application';
import { GearLibrary } from '../src/gearLibrary';
import { CreatureWorldLibrary, GearWorldLibrary } from '../src/gearWorldLibrary';
import { makeLibraryWorld } from './gear-world-pack-fixture';
import { NativeDocumentFixture } from './native-document-fixture';

const template = readFileSync(new URL('../src/templates/forge-actor.hbs', import.meta.url), 'utf8');
const field = (key: string) => '[data-ability-' + key + ']';
const componentField = (key: string) => '[data-blueprint-field="' + key + '"]';
const action = (key: string) => '[data-action="' + key + '"]';
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

async function client(world: ReturnType<typeof makeLibraryWorld>, gm = 'gm', npc?: GearRecord) {
  const dom = new JSDOM(template, { url: 'https://forge.test/' });
  const root = dom.window.document.querySelector('form')!;
  const sourceLibrary = new ManagedForgeSourceLibrary(new MemoryForgeSourceLibraryStore());
  const messages: string[] = [];
  const dialog = { accept: true, count: 0, async confirm() { dialog.count++; return dialog.accept; } };
  const foundry = { documents: world.documents, applications: { api: {
    ApplicationV2: class {}, HandlebarsApplicationMixin: (base: unknown) => base, DialogV2: dialog,
  } } };
  const contents = npc ? [{
    id: npc._id, name: npc.name, type: npc.type, uuid: 'Actor.' + npc._id,
    testUserPermission: (user: GearRecord, role: string) => user.isGM && role === 'OBSERVER',
    toObject: () => structuredClone(npc),
  }] : [];
  const game = { ...world.game, packs: world.packs, user: { id: gm, isGM: true },
    actors: { contents, get: (id: string) => contents.find(actor => actor.id === id), documentClass: NativeDocumentFixture } };
  const Class = createForgeActorApplicationClass({
    game, foundry, sourceLibrary, window: dom.window as any, pane: { active: () => true, changed() {} },
    ui: { notifications: { info() {}, error: (message: string) => messages.push(message) } },
  });
  const app = new Class();
  app.mount(root);
  cleanups.push(async () => { await app.dispose(); sourceLibrary.close(); dom.window.close(); });
  const errors = () => [root.querySelector('[data-error]')?.textContent,
    root.querySelector(field('error'))?.textContent, ...messages].join(' ');
  function find<T extends HTMLElement>(selector: string, parent: HTMLElement = root): T {
    const element = parent.querySelector<T>(selector);
    if (!element) throw new Error('控件不存在 ' + selector + ' ' + errors());
    return element;
  }
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(app.workspaceState().locked, errors()).toBe(false);
  };
  const click = async (selector: string) => {
    const button = find<HTMLButtonElement>(selector);
    expect(button.closest('[hidden]'), selector + ' ' + errors()).toBeNull();
    expect(button.disabled, selector + ' ' + errors()).toBe(false);
    button.click();
    await settle();
  };
  const input = (selector: string, value: string, parent?: HTMLElement) => {
    const control = find<HTMLInputElement | HTMLSelectElement>(selector, parent);
    expect(control.closest('[hidden]'), selector + ' ' + errors()).toBeNull();
    expect(control.disabled).toBe(false);
    control.value = value;
    expect(control.value, selector + ' ' + errors()).toBe(value);
    control.dispatchEvent(new dom.window.Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  const cards = () => [...root.querySelectorAll<HTMLElement>('[data-blueprint-component]')]
    .filter(card => !card.closest(field('edit-cards')));
  const read = (index: number, key: string) => find<HTMLInputElement>(componentField(key), cards()[index]!).value;
  const choose = (id: string) => input(field('template'), 'creature:' + id);
  const store = async (name: string, source = 'all') => {
    input(field('source'), source);
    input(field('name'), name);
    input(field('category'), '风暴');
    await click(field('store'));
  };
  const generate = async (): Promise<GearRecord> => {
    await app.generate(root);
    const actor = app.response?.result?.artifact;
    expect(actor?.type, errors()).toBe('npc');
    expect(find<HTMLButtonElement>(action('create')).disabled, errors()).toBe(false);
    return actor;
  };
  const addReaction = async () => {
    await click(action('blueprint-add-save'));
    for (const [key, value] of Object.entries({
      name: '惊雷 Thunder', activation: 'reaction', trigger: '当敌人命中时', recovery: 'shortRest', usesMax: '2',
      range: '60', dc: '16', ability: 'dex', damageFormula: '4d6', damageType: 'thunder', onSave: 'half', failureStatus: 'prone',
    })) input(componentField(key), value, cards().at(-1));
    return cards().at(-1)!.dataset.blueprintComponent!;
  };
  input('[name="mode"]', 'blueprint');
  await settle();
  input('[name="displayName"]', '守卫 Guard ' + gm);
  await click('[data-blueprint-tab="abilities"]');
  find<HTMLDetailsElement>(field('library')).open = true;
  await settle();
  find(field('source')).closest('details')!.open = true;
  await settle();
  return { app, game, dialog, root, errors, input, click, cards, read, choose, store, generate, addReaction, find,
    library: new CreatureWorldLibrary(game, foundry), gear: new GearWorldLibrary(game, foundry) };
}

function checkReaction(actor: GearRecord, dc: string) {
  const item = actor.items.find((entry: GearRecord) => entry.name === '惊雷 Thunder');
  expect(item.system.uses).toMatchObject({ max: '2', spent: 0, recovery: [{ period: 'sr', type: 'recoverAll' }] });
  const effect = item.effects.find((entry: GearRecord) => entry.statuses.includes('prone'));
  expect(effect._id).toBeTruthy();
  const activity = Object.values<GearRecord>(item.system.activities)[0]!;
  expect(activity).toMatchObject({
    type: 'save', activation: { type: 'reaction', condition: '当敌人命中时' },
    save: { ability: ['dex'], dc: { formula: dc } }, damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] },
    consumption: { targets: [{ type: 'itemUses', value: '1' }] }, effects: [{ _id: effect._id, onSave: false }],
  });
}

test('one blueprint ability round-trips through the world pack and invalidates only the stale creation path', async () => {
  const world = makeLibraryWorld();
  const first = await client(world);
  expect(world.packs.size).toBe(0);
  const source = await first.addReaction();
  await first.click('[data-blueprint-store="' + source + '"]');
  expect(first.find<HTMLInputElement>(field('name')).value).toBe('惊雷 Thunder');
  expect(first.find<HTMLSelectElement>(field('source')).value).toBe(source);
  first.input(field('name'), '惊雷反应');
  first.input(field('category'), '风暴');
  await first.click(field('store'));
  const [saved] = await first.library.list();
  expect(saved?.draft, first.errors()).toHaveLength(1);
  expect(saved!.draft[0]).toMatchObject({ name: '惊雷 Thunder', type: 'save', ability: 'dex', dc: 16,
    failureStatus: 'prone', uses: { max: 2, period: 'shortRest' } });
  const other = await client(world, 'other');
  const oldActor = await other.generate();
  expect(oldActor.items).toHaveLength(1);
  other.choose(saved!.id);
  await other.click(field('insert'));
  expect(other.find<HTMLButtonElement>(action('create')).disabled).toBe(true);
  const notice = other.find('[data-blueprint-draft-warning]');
  expect(notice.hidden).toBe(false);
  expect(notice.textContent).toContain('重新');
  expect(other.app.response.result.artifact).toEqual(oldActor);
  expect(other.cards()).toHaveLength(2);
  other.input(componentField('dc'), '18', other.cards()[1]);
  checkReaction(await other.generate(), '18');
  expect(notice.hidden).toBe(true);
  expect(first.read(1, 'dc')).toBe('16');
  expect(await first.library.list()).toEqual([saved!]);
  expect(world.calls).toHaveLength(0);
});

test('a changed world ability must be refreshed before insertion and cannot invalidate a current preview on rejection', async () => {
  const world = makeLibraryWorld();
  const author = await client(world);
  await author.store('标准动作');
  const [original] = await author.library.list();
  const user = await client(world, 'reader');
  user.choose(original!.id);
  const candidate = await user.generate();
  author.choose(original!.id);
  await author.click(field('edit'));
  author.input(componentField('name'), '雷枪 Storm Lance', author.find(field('edit-cards')));
  await author.click(field('save-edit'));
  await user.click(field('insert'));
  expect(user.errors()).toContain('刷新');
  expect(user.cards()).toHaveLength(1);
  expect(user.find<HTMLButtonElement>(action('create')).disabled).toBe(false);
  expect(user.app.response.result.artifact).toEqual(candidate);
  await user.click(field('refresh'));
  user.choose(original!.id);
  await user.click(field('insert'));
  expect(user.read(1, 'name')).toBe('雷枪 Storm Lance');
  expect(user.find<HTMLButtonElement>(action('create')).disabled).toBe(true);
});

test('a new blueprint cannot reuse the previous creature’s selected ability and pending template name', async () => {
  const world = makeLibraryWorld();
  const ui = await client(world);
  await ui.click('[data-blueprint-command="store"]');
  ui.input(field('name'), '上一张的模板');
  await ui.click(action('clear'));
  expect(ui.find<HTMLInputElement>(field('name')).value).toBe('');
  expect(ui.find<HTMLSelectElement>(field('source')).value).toBe('');
  await ui.click(field('store'));
  expect(world.records.size).toBe(0);
});

test('saving all, independent edits, copies, and confirmed removal preserve the original blueprint', async () => {
  const world = makeLibraryWorld();
  const ui = await client(world);
  await ui.addReaction();
  await ui.store('守卫套组');
  const [original] = await ui.library.list();
  expect(original?.draft.map(c => c.type), ui.errors()).toEqual(['attack', 'save']);
  ui.choose(original!.id);
  await ui.click(field('edit'));
  ui.input(field('edit-name'), '精英套组');
  ui.input(field('edit-category'), '精英');
  ui.input(componentField('dc'), '19', ui.find(field('edit-cards')));
  await ui.click(field('save-edit'));
  const [updated] = await ui.library.list();
  expect(updated).toMatchObject({ id: original!.id, category: '精英', name: '精英套组' });
  expect(updated!.draft[1]).toMatchObject({ dc: 19 });
  expect(ui.read(1, 'dc')).toBe('16');
  ui.input(field('filter'), '精英');
  ui.input(field('search'), '精英套组');
  ui.choose(updated!.id);
  await ui.click(field('copy'));
  ui.input(field('edit-name'), '独立副本');
  ui.input(componentField('dc'), '20', ui.find(field('edit-cards')));
  await ui.click(field('save-edit'));
  const copy = (await ui.library.list()).find(t => t.name === '独立副本')!;
  expect(copy.id).not.toBe(original!.id);
  expect(copy.draft[1]).toMatchObject({ dc: 20 });
  ui.choose(copy.id);
  ui.dialog.accept = false;
  await ui.click(field('remove'));
  expect(world.records.size).toBe(2);
  ui.dialog.accept = true;
  await ui.click(field('remove'));
  expect(await ui.library.list()).toEqual([updated!]);
  checkReaction(await ui.generate(), '16');
  expect(world.calls).toHaveLength(0);
});

test('a lost GM role cannot publish the current blueprint to a world pack', async () => {
  const w = makeLibraryWorld();
  const ui = await client(w);
  const source = await ui.addReaction();
  ui.game.user.isGM = false;
  await ui.store('无权限', source);
  expect(ui.errors()).toMatch(/GM|权限/);
  expect(w.packs.size).toBe(0);
  expect(w.calls).toHaveLength(0);
  expect(ui.read(1, 'dc')).toBe('16');
});

test.each(['cone', 'sphere'])('a self-origin %s survives creation, a new GM editing its size, and Actor generation', async area => {
  const w = makeLibraryWorld();
  const author = await client(w);
  const source = await author.addReaction();
  const card = author.cards()[1]!;
  author.input(componentField('range'), '0', card);
  author.input(componentField('area'), area, card);
  author.input(componentField('areaSize'), '30', card);
  await author.store('近身震波', source);
  const [template] = await author.library.list();
  expect(template?.draft[0], author.errors()).toMatchObject({ type: 'save', range: 0, template: { type: area, size: 30 } });

  const other = await client(w, 'second');
  other.choose(template!.id);
  await other.click(field('edit'));
  const editor = other.find(field('edit-cards'));
  expect(other.find<HTMLInputElement>(componentField('range'), editor).value).toBe('0');
  expect(other.find<HTMLSelectElement>(componentField('area'), editor).value).toBe(area);
  expect(other.find<HTMLInputElement>(componentField('areaSize'), editor).value).toBe('30');
  other.input(componentField('areaSize'), '20', editor);
  await other.click(field('save-edit'));
  await other.click(field('refresh'));
  other.choose(template!.id);
  await other.click(field('insert'));
  expect(other.read(1, 'range')).toBe('0');
  expect(other.read(1, 'area')).toBe(area);
  expect(other.read(1, 'areaSize')).toBe('20');
  expect(author.read(1, 'areaSize')).toBe('30');
  const actor = await other.generate();
  checkReaction(actor, '16');
  const item = actor.items.find((entry: GearRecord) => entry.name === '惊雷 Thunder');
  expect(Object.values(item.system.activities)[0]).toMatchObject({
    range: { units: 'self', value: '' },
    target: { affects: { type: 'creature', count: '' }, template: { type: area, size: 20, units: 'ft' } },
  });
});

test('an Item template can be brought into a creature blueprint without moving the source Item or inventing a charge pool', async () => {
  const w = makeLibraryWorld();
  const author = await client(w);
  const thunder = GearLibrary.builtins().find(t => t.id === 'builtin-thunder')!;
  const ability = await author.gear.create('震雷之戒', '物品', thunder.draft);
  const healing = GearLibrary.builtins().find(t => t.id === 'builtin-heal')!;
  const unsupported = await author.gear.create('复苏', '物品', healing.draft);
  const ui = await client(w, 'other');
  ui.input(field('template'), 'gear:' + unsupported.id);
  expect(ui.find<HTMLButtonElement>(field('insert')).disabled).toBe(true);
  expect(ui.find(field('info')).textContent).toContain('治疗');
  expect(ui.cards()).toHaveLength(1);
  ui.input(field('template'), 'gear:' + ability.id);
  await ui.click(field('insert'));
  expect(ui.cards(), ui.errors()).toHaveLength(2);
  const actor = await ui.generate();
  const item = actor.items.find((entry: GearRecord) => entry.name === '震雷 Thunderclap');
  expect(item.system.uses).toMatchObject({ max: '3', recovery: [{ period: 'dawn' }] });
  expect(Object.values(item.system.activities)[0]).toMatchObject({ type: 'save', save: { ability: ['dex'], dc: { formula: '15' } },
    range: { units: 'ft', value: '60' }, target: { template: { type: 'sphere', size: 10, units: 'ft' } },
    damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] } });
  expect(await author.gear.list()).toEqual([ability, unsupported]);
  expect(w.calls).toHaveLength(0);
});

test('copying one NPC reaction leaves its spent uses behind and preserves both the NPC and the target blueprint', async () => {
  const w = makeLibraryWorld();
  const author = await client(w);
  await author.addReaction();
  const original = structuredClone(await author.generate());
  original._id = 'OriginalStorm001';
  const reaction = original.items.find((item: GearRecord) => item.name === '惊雷 Thunder');
  reaction.system.uses.spent = 1;
  const before = structuredClone(original);
  const target = await client(w, 'second', original);
  target.find<HTMLDetailsElement>(field('npc-panel')).open = true;
  await new Promise(resolve => setTimeout(resolve, 0));
  target.input(field('npc'), original._id);
  target.input(field('npc-entry'), reaction._id);
  await target.click(field('npc-insert'));
  expect(target.cards(), target.errors()).toHaveLength(2);
  expect(target.read(0, 'name')).toBe('Spear');
  await target.store('惊雷副本', target.cards()[1]!.dataset.blueprintComponent!);
  const [copy] = await target.library.list();
  expect(copy!.draft).toHaveLength(1);
  expect(copy!.draft[0]).toMatchObject({ type: 'save', uses: { max: 2, period: 'shortRest' } });
  checkReaction(await target.generate(), '16');
  expect(original).toEqual(before);
  expect(w.calls).toHaveLength(0);
});
