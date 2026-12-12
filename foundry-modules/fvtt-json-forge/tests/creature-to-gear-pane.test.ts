import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import type { CreatureBlueprintComponent } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { CreatureWorldLibrary, GearWorldLibrary } from '../src/gearWorldLibrary';
import { ForgeGearPane } from '../src/gearPane';
import { MODULE_ID } from '../src/runtime';
import { makeLibraryWorld } from './gear-world-pack-fixture';

const html = readFileSync(new URL('../src/templates/forge-gear.hbs', import.meta.url), 'utf8');
const frost: CreatureBlueprintComponent = {
  type: 'save', name: '寒潮 Cold Wave', ability: 'dex', range: 60, dc: 15, success: 'half',
  damage: { formula: '4d6', type: 'cold' }, failureStatus: 'prone', uses: { max: 2, period: 'shortRest' },
};
const clients: JSDOM[] = [];
afterEach(() => { for (const client of clients.splice(0)) client.window.close(); });

function setup() {
  const w = makeLibraryWorld();
  const game = { ...w.game, packs: w.packs };
  const foundry = { documents: w.documents, applications: { api: { DialogV2: { confirm: async () => true } } } };
  const creatures = new CreatureWorldLibrary(game, foundry);
  const gear = new GearWorldLibrary(game, foundry);
  const dom = new JSDOM(html, { url: 'http://localhost/' });
  clients.push(dom);
  const root = dom.window.document.querySelector<HTMLElement>('[data-forge-pane="gear"]')!;
  root.hidden = false;
  const pane = new ForgeGearPane(game, foundry, {
    changed() {}, getAiOptions() { throw new Error('模板复用无需 AI'); },
  });
  pane.mount(root, 'gear');
  const field = (name: string) => root.querySelector<HTMLInputElement>('[data-gear-' + name + ']')!;
  function set(name: string, value: string) {
    const input = field(name);
    input.value = value;
    expect(input.value).toBe(value);
    input.dispatchEvent(new dom.window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  }
  async function click(name: string) {
    field(name).click();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(pane.locked).toBe(false);
  }
  return { get pack() { return w.pack; }, cards: w.cards, records: w.records, calls: w.calls,
    root, creatures, gear, field, set, click, storage: dom.window.localStorage };
}

test('searches creature ability names, filters by category and inserts independent failed-save effects', async () => {
  const ui = setup();
  const saved = await ui.creatures.create('极地守卫', '霜冻', [frost]);
  const before = structuredClone(ui.records);
  const get = ui.pack.getDocuments.bind(ui.pack);
  let reads = 0;
  ui.pack.getDocuments = async () => { reads++; return get(); };
  await ui.click('refresh-library');
  expect(reads).toBe(1);
  ui.set('template-search', 'Cold Wave');
  ui.set('template-filter', '霜冻');
  expect(ui.field('template').value).toBe('creature:' + saved.id);
  expect(ui.field('template').textContent).toContain('生物 · 霜冻 · 极地守卫');
  expect(ui.field('template-info').textContent).toContain('寒潮');
  expect(ui.field('template-info').textContent).toContain('DC 15');
  expect(ui.field('template-info').textContent).toContain('短休');
  expect(ui.field('template-info').textContent).toContain('可加入物品');
  expect(ui.field('edit-template').hidden).toBe(true);
  expect(ui.field('remove-template').hidden).toBe(true);
  await ui.click('insert');
  await ui.click('insert');
  const cards = [...ui.root.querySelectorAll<HTMLElement>('[data-gear-form] [data-gear-activity]')];
  const effects = [...ui.root.querySelectorAll<HTMLElement>('[data-gear-form] [data-gear-effect]')];
  expect(cards, ui.field('error').textContent ?? '').toHaveLength(2);
  expect(effects).toHaveLength(2);
  expect(cards[0]!.dataset.gearActivity).not.toBe(cards[1]!.dataset.gearActivity);
  expect(effects[0]!.dataset.gearEffect).not.toBe(effects[1]!.dataset.gearEffect);
  for (const [i, card] of cards.entries()) {
    const checked = card.querySelector<HTMLInputElement>('[data-gear-field^="effect."]:checked')!;
    expect(checked.dataset.gearField).toBe('effect.' + effects[i]!.dataset.gearEffect);
    expect(card.querySelector<HTMLInputElement>('[data-gear-field="dc"]')!.value).toBe('15');
  }
  expect(ui.records).toEqual(before);
  expect(ui.calls).toHaveLength(0);
  const name = ui.root.querySelector<HTMLInputElement>('[data-basic="name"]')!;
  name.value = '霜冻之戒 Frost Ring';
  name.dispatchEvent(new name.ownerDocument.defaultView!.Event('input', { bubbles: true }));
  await ui.click('preview');
  await ui.click('commit');
  const created = [...ui.cards.values()].find(item => item.name === name.value);
  expect(created, ui.field('error').textContent ?? '').toBeDefined();
  const card = created!.toObject();
  for (const activity of cards) {
    const savedActivity = card.system.activities[activity.dataset.gearActivity!];
    expect(savedActivity).toMatchObject({ type: 'save', uses: { max: '2', recovery: [{ period: 'sr' }] },
      save: { ability: ['dex'], dc: { formula: '15' } }, damage: { onSave: 'half' } });
    expect(savedActivity.effects[0].onSave).toBe(false);
    expect(card.effects).toContainEqual(expect.objectContaining({ _id: savedActivity.effects[0]._id, statuses: ['prone'] }));
  }
  expect(ui.records).toEqual(before);
});

test('item side only saves a detached copy and rejects a stale creature selection', async () => {
  const ui = setup();
  const source = await ui.creatures.create('霜之触', '辅助', [frost]);
  await ui.click('refresh-library');
  ui.set('template', 'creature:' + source.id);
  // Even a dispatched click on a hidden control must not edit the original creature group.
  await ui.click('edit-template');
  expect(ui.field('template-editor').hidden).toBe(true);
  await ui.click('remove-template');
  expect(await ui.creatures.list()).toEqual([source]);
  await ui.click('copy-template');
  ui.set('edit-name', '物品变体');
  await ui.click('template-save');
  const [copy] = await ui.gear.list();
  expect(copy?.name, ui.field('error').textContent ?? '').toBe('物品变体');
  expect(copy?.draft.activities[0]?.dc).toBe(15);
  expect(await ui.creatures.list()).toEqual([source]);
  ui.set('template', 'creature:' + source.id);
  const revised = structuredClone(source.draft);
  if (revised[0]!.type === 'save') revised[0]!.dc = 17;
  await ui.creatures.update(source, source.name, source.category, revised);
  await ui.click('insert');
  expect(ui.field('error').textContent).toContain('已改变');
  await ui.click('copy-template');
  expect(ui.field('error').textContent).toContain('已改变');
  expect(ui.field('template-editor').hidden).toBe(true);
  expect(ui.root.querySelector('[data-gear-form] [data-gear-activity]')).toBeNull();
  expect(ui.records.size).toBe(2);
});

test('incompatible groups stay searchable, cannot be partially inserted, and broken entries do not mask other templates', async () => {
  const ui = setup();
  const mixed = await ui.creatures.create('海兽', '', [frost, { type: 'trait', name: '水栖', description: '可以在水下呼吸。' }]);
  const invalid = await ui.creatures.create('损坏模板', '', [frost]);
  ui.records.get(invalid.id)!.flags[MODULE_ID].creatureTemplate = 'broken';
  await ui.click('refresh-library');
  expect(ui.field('library-error').textContent).toContain(invalid.id);
  ui.set('template', 'creature:' + mixed.id);
  expect(ui.field('template-info').textContent).toContain('水栖');
  expect(ui.field('template-info').textContent).toContain('无法等价转换');
  expect(ui.field('insert').disabled).toBe(true);
  expect(ui.field('copy-template').disabled).toBe(true);
  expect(ui.root.querySelector('[data-gear-form] [data-gear-activity]')).toBeNull();
  ui.set('template', 'builtin-thunder');
  await ui.click('insert');
  expect(ui.root.querySelector('[data-gear-form] [data-gear-activity]')).not.toBeNull();
});

test('legacy migration skips normalized creature names and still imports subsequent item templates', async () => {
  const ui = setup();
  const original = await ui.creatures.create('模板 A', '', [frost]);
  const key = 'fvtt-json-forge.gear-templates.v1:world%3Agm';
  const legacy = JSON.stringify(['模板 Ａ', '本机防护'].map((name, i) => ({
    id: 'legacyExample00' + i, name, draft: { activities: [],
      effects: [{ id: 'legacyEffect0001', name: '防护 Ward', kind: 'ac', value: '1', transfer: true }] },
  })));
  ui.storage.setItem(key, legacy);
  await ui.click('refresh-library');
  await ui.click('migrate');
  expect(ui.field('library-status').textContent).toContain('同名跳过 1');
  expect((await ui.gear.list()).map(t => t.name)).toEqual(['本机防护']);
  expect(await ui.creatures.list()).toEqual([original]);
  expect(ui.storage.getItem(key)).toBe(legacy);
});
