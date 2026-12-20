import { expect, test } from 'bun:test';
import { batchDuplicateNotices } from '../src/duplicateReview';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import Handlebars from 'handlebars';
import { hashArtifact } from '@fvtt-json-generator/forge-gateway-protocol';
import { sha256 } from '@fvtt-json-generator/contracts/hash';
import { buildForgeActorRequest, buildForgeItemRequest, convertFinalActorSource, convertFinalItemSource } from '@fvtt-json-generator/forge-browser-runtime';
import { generateSpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import { createCreatureBlueprint, renderCreatureBlueprintSource } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { checkDuplicate } from '../src/duplicateReview';
import { createForgeActorApplicationClass } from '../src/application';
import { createForgeItemApplicationClass } from '../src/itemApplication';
import { MODULE_ID } from '../src/runtime';
import { NativeDocumentFixture } from './native-document-fixture';

const load = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const actorText = load('tests/fixtures/plaintext/forge-standard-aboleth.md');
const itemText = load('obsidian/dnd数据转fvttjson/input/items/骑士之盾.md');
const options = { displayName: '审核', requestId: 'review', fvttVersion: '14.370', systemVersion: '6.0.6' };

function setup() {
  const cards: any[] = [];
  class Receiver extends NativeDocumentFixture {
    static async create(): Promise<never> { throw new Error('重复核对不能写入世界'); }
  }
  const game = { version: '14.370', system: { id: 'dnd5e', version: '6.0.6' }, user: { id: 'gm', isGM: true },
    actors: { contents: cards, documentClass: Receiver }, items: { contents: cards, documentClass: Receiver } };
  let decision = 'edit';
  const prompts: any[] = [];
  const foundry = { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base: any) => base,
    DialogV2: { wait: async (config: any) => {
      prompts.push(config);
      return config.buttons.find((button: any) => button.action === decision)?.callback({}, { form: { elements: { namedItem: () => ({ value: '0' }) } } });
    } },
  } } };
  return { cards, prompts, game, foundry, choose: (value: string) => { decision = value; } };
}

test('same-name actor can be opened instead of creating, or explicitly saved as a distinct document', async () => {
  const { game, foundry, cards, choose, prompts } = setup();
  const response = await convertFinalActorSource(buildForgeActorRequest({ ...options, content: load('obsidian/dnd数据转fvttjson/input/nightgaunt__夜魇.md') }));
  if (!('result' in response) || !response.result.artifact) throw new Error('缺少生物');
  const actor = response.result.artifact;
  let opened = false;
  cards.push({ id: 'other', name: '  ' + actor.name + ' ', sheet: { render: () => { opened = true; } },
    toObject: () => ({ ...actor, system: { attributes: { hp: { max: 102 } } } }) });
  const check = () => checkDuplicate(game, foundry, { kind: 'actor', response });
  expect(await check()).toBe(false);
  expect(prompts[0].content).toContain('102');
  expect(prompts[0].content).toContain('护甲等级 16');
  expect(prompts[0].buttons.find((button: any) => button.default).action).toBe('edit');
  choose('open');
  expect(await check()).toBe(false);
  expect(opened).toBe(true);
  choose('new');
  expect(await check()).toBe(true);
  choose('dismiss');
  expect(await check()).toBe(false);
});

test('item source conflicts cannot force new writes; matching icon-aware hash continues to normal readback', async () => {
  const { game, foundry, cards, choose, prompts } = setup();
  const response = await convertFinalItemSource(buildForgeItemRequest({ ...options, content: itemText }));
  if (!('result' in response) || !('artifact' in response.result) || !response.result.artifact) throw new Error('缺少物品');
  const { artifact, sourceIdentity: { sourceId } } = response.result;
  const iconPath = 'icons/alternate.webp';
  const flags = { [MODULE_ID]: { sourceId, artifactHash: hashArtifact({ ...artifact, img: iconPath }) as string } };
  cards.push({ id: hashArtifact({ sourceId }).slice(0, 16), name: '<img onerror=fail>', flags, toObject: () => artifact });
  const check = () => checkDuplicate(game, foundry, { kind: 'item', response, iconPath });
  expect(await check()).toBe(true);
  expect(prompts).toHaveLength(0);
  flags[MODULE_ID]!.artifactHash = 'different';
  choose('new');
  expect(await check()).toBe(false);
  expect(prompts[0].content).not.toContain('<img');
  expect(prompts[0].buttons.map((button: any) => button.action)).not.toContain('new');
});

test('batch confirmation distinguishes same names, same identities and different directories', () => {
  const { game, cards } = setup();
  cards.push({ id: 'existing', name: 'Guard' });
  game.items.contents = [];
  const notes = batchDuplicateNotices(game, [
    { objectKind: 'actor', documentId: 'existing', name: 'Guard' },
    { objectKind: 'actor', documentId: 'another', name: ' guard ' },
    { objectKind: 'item', documentId: 'third', name: 'Guard' },
  ]);
  expect(notes[0]).toContain('相同标识');
  expect(notes[1]).toContain('世界已有其他同名');
  expect(notes[1]).toContain('本批还有同名');
  expect(notes[2]).toBe('');
});

test('spell checks identifier even when renamed; unchanged spell still uses normal verification', async () => {
  const { game, foundry, cards, choose, prompts } = setup();
  const { item, source: { identifier } } = await generateSpellArtifact(load('tests/fixtures/forge-spells/fireball.md'));
  const card = { id: sha256('forge-spell:' + identifier).slice(0, 16), type: 'spell', name: '别名', system: { identifier },
    flags: { [MODULE_ID]: { spellArtifactHash: sha256(JSON.stringify(item)) } }, toObject: () => item };
  cards.push(card);
  const check = () => checkDuplicate(game, foundry, { kind: 'spell', item, identifier });
  expect(await check()).toBe(true);
  expect(prompts).toHaveLength(0);
  choose('new');
  card.flags[MODULE_ID]!.spellArtifactHash = 'changed';
  expect(await check()).toBe(false);
  expect(prompts[0].content).toContain('identifier');
  expect(prompts[0].content).toContain('8d6 火焰');
  expect(prompts[0].content).toContain('豁免成功时伤害减半');
  expect(prompts[0].content).toContain('20 尺球形');
  card.id = 'other';
  expect(await check()).toBe(true);
});

for (const kind of ['actor', 'item'] as const) {
  test(kind + ' saves before preview, loads with the same identity, and protects the current draft', async () => {
    const { game, foundry, cards, prompts, choose } = setup();
    const dom = new JSDOM('<body></body>');
    const saved: string[] = [];
    const pane = { active: () => true, changed: () => {}, saveStandardSource: async (text: string) => { saved.push(text); } };
    const Class = (kind === 'actor' ? createForgeActorApplicationClass : createForgeItemApplicationClass)({ game, foundry, pane });
    const app = new Class();
    try {
      const root = dom.window.document.body;
      root.innerHTML = Handlebars.compile(load('foundry-modules/fvtt-json-forge/src/templates/forge-' + kind + '.hbs'))({});
      app.mount(root);
      const source = root.querySelector<HTMLTextAreaElement>('[name="source"]')!;
      const save = root.querySelector<HTMLButtonElement>('[data-action="save-standard"]')!;
      expect(app.hasStandardDraft()).toBe(false);
      expect(save.hidden).toBe(false);
      expect(save.disabled).toBe(true);
      source.value = kind === 'actor' ? actorText : itemText;
      source.dispatchEvent(new dom.window.Event('input'));
      expect(app.hasStandardDraft()).toBe(true);
      save.click();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(saved[0]).toContain('forge-source-id: ' + kind + ':v1:');
      expect(source.value).toBe(saved[0]!);
      expect(app.loadStandardSource(saved[0], '重新打开')).toBe(true);
      await app.generate(root);
      expect(app.response.result.artifact.name).toContain(kind === 'actor' ? 'Aboleth' : 'Cavalier');
      expect(saved[0]).toContain(app.response.result.sourceIdentity.sourceId);
      let opened = false;
      cards.push({ id: 'other', name: app.response.result.artifact.name, toObject: () => app.response.result.artifact,
        sheet: { render: () => { opened = true; } } });
      choose('open');
      if (kind === 'item') {
        expect(app.response.result.diagnostics).toEqual([]);
        expect(app.response.result.status).toBe('accepted');
        expect(root.querySelector<HTMLButtonElement>('[data-action="create"]')!.disabled).toBe(false);
      }
      await app.create();
      expect(app.errorMessage).toBe('');
      expect(prompts).toHaveLength(1);
      expect(opened).toBe(true);
      expect(app.created).toBeUndefined();
      expect(app.workspaceState().locked).toBe(false);
      expect(app.loadStandardSource(saved[0], '再次打开')).toBe(true);
      expect(app.response).toBeUndefined();
      if (kind === 'actor') {
        const blueprint = renderCreatureBlueprintSource({ ...createCreatureBlueprint(), name: '新蓝图' });
        expect(app.loadStandardSource(blueprint, '新蓝图', true)).toBe(true);
        expect(root.querySelector<HTMLSelectElement>('[name="mode"]')!.value).toBe('blueprint');
        expect(save.hidden).toBe(true);
        expect(app.loadStandardSource(saved[0], '再次打开')).toBe(true);
        expect(source.value).toBe(saved[0]!);
        source.value = actorText;
        source.dispatchEvent(new dom.window.Event('input'));
        await app.generate(root);
        const generatedId = app.response.result.sourceIdentity.sourceId;
        expect(source.value).toBe(actorText);
        save.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(saved[1]).toContain(generatedId);
        expect(saved[1]).toContain(actorText);
      }
    } finally { await app.dispose(); dom.window.close(); }
  });
}
