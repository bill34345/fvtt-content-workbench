import { expect, test } from 'bun:test';
import type { CreatureBlueprintComponent } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { emptyGearBasics, type GearDraft, type GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { GearLibrary, remap } from '../src/gearLibrary';
import { CreatureWorldLibrary, GearWorldLibrary } from '../src/gearWorldLibrary';
import { MODULE_ID } from '../src/runtime';

const key = 'world.fvtt-json-forge-abilities';
const sample = (): GearDraft => new GearLibrary('w:gm').list().find(t => t.id === 'builtin-storm')!.draft;
const abilities = (): CreatureBlueprintComponent[] => [
  { type: 'trait', name: '寒冰行者 Ice Walker', description: '  在冰面上移动不会额外消耗移动力。  ' },
  { type: 'save', name: '霜环 Frost Ring', activation: 'action', ability: 'dex', dc: 15, range: 60,
    damage: { formula: '4d6', type: 'cold' }, success: 'half', failureStatus: 'prone' },
];

function fixture() {
  const game = {
    user: { id: 'gm', isGM: true }, world: { id: 'test' }, system: { id: 'dnd5e', version: '6.1.1' },
    version: '14.370', packs: new Map<string, GearRecord>(),
  };
  const rows = new Map<string, GearRecord>();
  const writes: string[] = [];
  const hooks = { afterFetch: () => {}, afterWrite: () => {}, permitted: true, skipDelete: false };
  let tick = 0;
  class Card {
    readonly pack = key;
    constructor(readonly id: string, private data: GearRecord) {}
    toObject() { return structuredClone(this.data); }
    static async create(data: GearRecord, options: GearRecord) {
      expect(options).toMatchObject({ pack: key, keepId: true, renderSheet: false });
      if (rows.has(data._id)) throw new Error('duplicate');
      writes.push('create');
      rows.set(data._id, structuredClone(data));
      hooks.afterWrite();
      return new Card(data._id, data);
    }
    async update(update: GearRecord) {
      writes.push('update');
      const record = rows.get(this.id)!;
      for (const [path, value] of Object.entries(update)) {
        const parts = path.split('.');
        const last = parts.pop()!;
        const holder = parts.reduce((obj, field) => obj[field] ??= {}, record);
        holder[last] = structuredClone(value);
      }
      record._stats = { modifiedTime: ++tick };
      hooks.afterWrite();
      return this;
    }
    async delete() {
      writes.push('delete');
      if (!hooks.skipDelete) rows.delete(this.id);
      hooks.afterWrite();
      return this;
    }
  }
  class Pack {
    collection = key;
    documentName = 'Item';
    documentClass = Card;
    locked = false;
    get ownership() { return this.metadata.ownership; }
    constructor(readonly metadata: GearRecord) {}
    static async createCompendium(metadata: GearRecord) {
      writes.push('pack');
      const pack = new Pack({ ...metadata, id: key, packageType: 'world', packageName: game.world.id });
      game.packs.set(key, pack);
      return pack;
    }
    testUserPermission(user: unknown, level: string) { return hooks.permitted && game.user === user && level === 'OWNER'; }
    async getDocuments(query: GearRecord = {}) {
      const documents = [...rows].filter(([id]) => !query._id__in || query._id__in.includes(id))
        .map(([id, row]) => new Card(id, structuredClone(row)));
      hooks.afterFetch();
      return documents;
    }
  }
  const foundry = { documents: { collections: { CompendiumCollection: Pack } } };
  const open = () => new GearWorldLibrary(game, foundry);
  const creatures = () => new CreatureWorldLibrary(game, foundry);
  return { game, rows, writes, hooks, open, creatures, lib: open(), pack: () => game.packs.get(key)! };
}

test('creature and gear templates share a single pack, preserve decoded components and list only their own records', async () => {
  const { game, rows, lib, creatures, writes } = fixture();
  const book = creatures();
  expect(await book.list()).toEqual([]);
  await expect(book.create('空白', '', [])).rejects.toThrow();
  await expect(book.create('名称'.repeat(41), '', abilities())).rejects.toThrow();
  await expect(book.create('霜环', '分类'.repeat(21), abilities())).rejects.toThrow();
  await expect(book.create('霜环', '测试', [{ type: 'trait', name: '命令', description: '@Macro[example]' }])).rejects.toThrow();
  expect(writes).toEqual([]);
  const raw = abilities();
  const saved = await book.create('  寒冰 Ice  ', ' 元素 ', raw);
  expect(saved).toMatchObject({ name: '寒冰 Ice', category: '元素' });
  expect(saved.draft[0]).toMatchObject({ type: 'trait', description: '在冰面上移动不会额外消耗移动力。' });
  expect(saved.draft[1]).not.toHaveProperty('activation');
  expect(saved.draft[1]).toMatchObject({ type: 'save', dc: 15, success: 'half', failureStatus: 'prone' });
  const card = rows.get(saved.id)!;
  const flags = card.flags[MODULE_ID];
  expect(flags.gearTemplate).toBeUndefined();
  expect(JSON.parse(flags.creatureTemplate)).toEqual({ version: 1, category: '元素', draft: saved.draft });
  expect(card.system.description.value).toContain('生物');
  expect(card.system.description.value).toContain('霜环 Frost Ring');
  raw[0]!.name = '本地修改';
  expect((await book.list())[0]).toEqual(saved);
  await expect(lib.create('寒冰 ＩＣＥ', '', sample())).rejects.toThrow();
  const gear = await lib.create('护符', '', sample());
  await expect(book.update(saved, '护符', '', saved.draft)).rejects.toThrow();
  expect(await lib.list()).toEqual([gear]);
  expect(await book.list()).toEqual([saved]);
  expect(lib.warning + book.warning).toBe('');
  expect(writes).toEqual(['pack', 'create', 'create']);
  expect(game.packs.size).toBe(1);
});

test('another GM can update and remove a creature template while older revisions and wrong-kind calls fail closed', async () => {
  const { game, rows, lib, creatures, open } = fixture();
  const gear = await lib.create('护符', '', sample());
  const saved = await creatures().create('寒冰', '', abilities());
  const before = structuredClone(rows.get(gear.id));
  await expect(lib.remove({ ...gear, id: saved.id, revision: saved.revision })).rejects.toThrow();
  await expect(creatures().remove({ ...saved, id: gear.id, revision: gear.revision })).rejects.toThrow();
  await expect(lib.update({ ...gear, id: saved.id, revision: saved.revision }, '覆盖', '', sample())).rejects.toThrow();
  await expect(creatures().update({ ...saved, id: gear.id, revision: gear.revision }, '覆盖', '', abilities())).rejects.toThrow();
  game.user = { id: 'second', isGM: true };
  const book = creatures();
  const [current] = await book.list();
  expect(current).toEqual(saved);
  rows.get(saved.id)!.system.unrelatedDefault = 123;
  rows.get(saved.id)!.flags.other = { preserve: true };
  const edited = await book.update(current!, '暴雪', '严寒', [saved.draft[1]!]);
  expect(edited.id).toBe(saved.id);
  expect(edited.draft).toEqual([saved.draft[1]!]);
  expect(rows.get(saved.id)!.flags.other.preserve).toBeTrue();
  await expect(book.update(saved, '旧版', '', saved.draft)).rejects.toThrow();
  await expect(book.remove(saved)).rejects.toThrow();
  const refreshed = (await book.list())[0]!;
  rows.get(saved.id)!._stats.modifiedTime++;
  await expect(book.remove(refreshed)).rejects.toThrow();
  await book.remove((await book.list())[0]!);
  expect(await book.list()).toEqual([]);
  expect(await open().list()).toEqual([gear]);
  expect(rows.get(gear.id)).toEqual(before);
});

test('broken templates affect only their own reader and ambiguous dual tags are never modified', async () => {
  const { rows, writes, lib, creatures } = fixture();
  const book = creatures();
  const gear = await lib.create('护符', '', sample());
  const saved = await book.create('寒冰', '', abilities());
  const flags = rows.get(saved.id)!.flags[MODULE_ID];
  const original = flags.creatureTemplate;
  flags.creatureTemplate = '{broken';
  expect(await lib.list()).toEqual([gear]);
  expect(lib.warning).toBe('');
  expect(await book.list()).toEqual([]);
  expect(book.warning).toContain(saved.id);
  flags.creatureTemplate = original;
  flags.gearTemplate = rows.get(gear.id)!.flags[MODULE_ID].gearTemplate;
  expect(await book.list()).toEqual([]);
  expect(await lib.list()).toEqual([gear]);
  await expect(book.remove(saved)).rejects.toThrow();
  await expect(lib.remove({ ...gear, id: saved.id })).rejects.toThrow();
  expect(writes).toEqual(['pack', 'create', 'create']);
});

test('mixed search uses one server read and reports bad entries once without leaking either template kind', async () => {
  const { rows, hooks, lib, creatures } = fixture();
  const book = creatures();
  const gear = await lib.create('护符', '', sample());
  const group = await book.create('寒冰', '', abilities());
  const wrong = await lib.create('坏模板', '', sample());
  const flags = rows.get(wrong.id)!.flags[MODULE_ID];
  flags.gearTemplate = rows.get(group.id)!.flags[MODULE_ID].creatureTemplate;
  let reads = 0;
  hooks.afterFetch = () => { reads++; };
  expect(await lib.listAll()).toEqual({ gear: [gear], creature: [group] });
  expect(reads).toBe(1);
  expect(lib.warning).toContain(wrong.id);
  expect(await book.list()).toEqual([group]);
  expect(book.warning).toBe('');
  flags.creatureTemplate = flags.gearTemplate;
  expect(await book.listAll()).toEqual({ gear: [gear], creature: [group] });
  expect(reads).toBe(3);
  expect(book.warning).toContain('已跳过 1 条');
  expect(book.warning).toContain(wrong.id);
  delete flags.gearTemplate;
  flags.creatureTemplate = rows.get(gear.id)!.flags[MODULE_ID].gearTemplate;
  expect(await book.list()).toEqual([group]);
  expect(book.warning).toContain(wrong.id);
});

test('no empty pack on read or invalid input; first save creates exactly one private world Item pack', async () => {
  const { game, pack, lib, rows, writes } = fixture();
  expect(await lib.list()).toEqual([]);
  await expect(lib.create('空白', '', { activities: [], effects: [] })).rejects.toThrow();
  await expect(lib.create('试验', '<b>分类</b>', sample())).rejects.toThrow();
  await expect(lib.create('试验', '测试', { ...sample(), effects: [] })).rejects.toThrow();
  expect(writes).toEqual([]);
  const draft = { ...sample(), basics: { ...emptyGearBasics(), name: '不保存原卡', description: '测试私密说明' } };
  const saved = await lib.create(' 风暴 ', ' 辅助 ', draft);
  expect(writes).toEqual(['pack', 'create']);
  expect(game.packs.size).toBe(1);
  expect(pack().metadata).toMatchObject({ name: key.slice(6), label: 'Forge 能力库', type: 'Item', system: 'dnd5e',
    flags: { [MODULE_ID]: { gearLibrary: 1 } }, ownership: { PLAYER: 'NONE', TRUSTED: 'NONE', ASSISTANT: 'OWNER' } });
  expect(saved).toMatchObject({ name: '风暴', category: '辅助' });
  expect(saved.draft).not.toHaveProperty('basics');
  expect(saved.draft.activities[1]!.effectIds).toEqual([saved.draft.effects[1]!.id]);
  const item = rows.get(saved.id)!;
  expect(item).toMatchObject({ _id: saved.id, type: 'equipment', system: { type: { value: 'wondrous' } } });
  expect(item.system.description.value).toContain('风暴屏障');
  expect(JSON.stringify(item)).not.toContain('测试私密说明');
});

test('another GM can read and edit one record without changing copies, other flags or existing items', async () => {
  const { game, open, lib, writes, rows } = fixture();
  const first = await lib.create('风暴', '辅助', sample());
  const second = await lib.create('冰霜', '', sample());
  const before = structuredClone(rows.get(second.id));
  rows.get(first.id)!.flags.other = { keep: true };
  game.user = { id: 'another', isGM: true };
  const other = open();
  const row = (await other.list()).find(t => t.id === first.id)!;
  const copy = remap(row.draft);
  expect(copy.activities[1]!.effectIds).toEqual([copy.effects[1]!.id]);
  expect(copy.effects[1]!.id).not.toBe(row.draft.effects[1]!.id);
  copy.activities[0]!.dc = 19;
  expect(row.draft.activities[0]!.dc).toBe(15);
  delete copy.pool;
  const edited = await other.update(row, ' 雷暴 ', '进攻', copy);
  expect(edited.id).toBe(first.id);
  expect(edited.draft.pool).toBeUndefined();
  expect(edited.draft.activities[0]!.dc).toBe(19);
  expect(rows.get(first.id)!.flags.other.keep).toBeTrue();
  expect(rows.get(second.id)).toEqual(before);
  await expect(other.update(row, '旧版本', '', row.draft)).rejects.toThrow();
  await expect(other.remove(row)).rejects.toThrow();
  await other.remove(edited);
  expect((await other.list()).map(t => t.name)).toEqual(['冰霜']);
  expect(writes).toEqual(['pack', 'create', 'create', 'update', 'delete']);
});

test('reading a pack twice ignores unrelated client defaults but detects real revisions and payload changes', async () => {
  const { lib, rows } = fixture();
  const saved = await lib.create('风暴', '临时元素', sample());
  const stored = rows.get(saved.id)!;
  stored.system.unrelatedDefault = { value: null };
  stored.flags.transient = { indexed: true };
  expect((await lib.list())[0]!.revision).toBe(saved.revision);
  const encoded = stored.flags[MODULE_ID].gearTemplate;
  const changed = JSON.parse(encoded);
  changed.draft.activities[0].dc = 18;
  stored.flags[MODULE_ID].gearTemplate = JSON.stringify(changed);
  await expect(lib.update(saved, saved.name, saved.category, saved.draft)).rejects.toThrow('已被修改');
  stored.flags[MODULE_ID].gearTemplate = encoded;
  stored._stats = { modifiedTime: 12 };
  await expect(lib.remove(saved)).rejects.toThrow('已被修改');
});

test('same-name conflicts cannot overwrite or delete another record; renaming frees the name', async () => {
  const { lib, rows } = fixture();
  const old = await lib.create('Storm', 'a', sample());
  await expect(lib.create(' STORM ', 'b', sample())).rejects.toThrow();
  const renamed = await lib.update(old, 'Blizzard', 'b', old.draft);
  const fresh = await lib.create('Storm', 'a', sample());
  expect(renamed.id).not.toBe(fresh.id);
  await expect(lib.update(fresh, 'Blizzard', 'a', fresh.draft)).rejects.toThrow();
  expect(rows.size).toBe(2);
});

test('never takes over another pack or a non-template document', async () => {
  const { lib, game, rows, writes, pack } = fixture();
  game.packs.set('world.another', { metadata: { label: 'Forge 能力库' } });
  await expect(lib.create('风暴', '', sample())).rejects.toThrow();
  expect(writes).toHaveLength(0);
  game.packs.clear();
  const saved = await lib.create('风暴', '', sample());
  delete rows.get(saved.id)!.flags[MODULE_ID];
  expect(await lib.list()).toEqual([]);
  await expect(lib.remove(saved)).rejects.toThrow();
  delete pack().metadata.flags[MODULE_ID];
  await expect(lib.create('冰霜', '', sample())).rejects.toThrow();
  expect(writes).toEqual(['pack', 'create']);
});

test('lock, visibility changes, lost authority, and an in-flight switch block writes', async () => {
  const { lib, pack, writes, hooks, game } = fixture();
  const saved = await lib.create('风暴', '', sample());
  pack().locked = true;
  await expect(lib.create('冰霜', '', sample())).rejects.toThrow();
  await expect(lib.remove(saved)).rejects.toThrow();
  pack().locked = false;
  pack().ownership.TRUSTED = 'OBSERVER';
  await expect(lib.list()).rejects.toThrow();
  pack().ownership.TRUSTED = 'NONE';
  hooks.permitted = false;
  await expect(lib.update(saved, '雷暴', '', saved.draft)).rejects.toThrow();
  hooks.permitted = true;
  game.user.isGM = false;
  await expect(lib.list()).rejects.toThrow();
  game.user.isGM = true;
  hooks.afterFetch = () => { game.world.id = 'switched'; };
  await expect(lib.remove(saved)).rejects.toThrow();
  expect(writes).toEqual(['pack', 'create']);
});

test('a failed removal or a readback conflict is never reported as success', async () => {
  const { lib, rows, hooks } = fixture();
  const saved = await lib.create('风暴', '', sample());
  hooks.skipDelete = true;
  await expect(lib.remove(saved)).rejects.toThrow();
  hooks.afterWrite = () => { rows.get(saved.id)!.name = '其他 GM 已修改'; };
  await expect(lib.update(saved, '雷暴', '', saved.draft)).rejects.toThrow();
  expect(rows.get(saved.id)!.name).toBe('其他 GM 已修改');
});

test('one broken or incompatible entry is isolated, identified and never silently replaced', async () => {
  const { lib, rows } = fixture();
  const saved = await lib.create('风暴', '', sample());
  const kept = await lib.create('微风', '', sample());
  const flags = rows.get(saved.id)!.flags[MODULE_ID];
  const initial = flags.gearTemplate;
  const data = JSON.parse(flags.gearTemplate);
  data.draft.activities[0].macro = 'unsafe';
  flags.gearTemplate = JSON.stringify(data);
  expect(await lib.list()).toEqual([kept]);
  expect(lib.warning).toContain(saved.id);
  expect(lib.warning).not.toContain('unsafe');
  flags.gearTemplate = '{broken';
  expect(await lib.list()).toEqual([kept]);
  expect(lib.warning).toContain(saved.id);
  await expect(lib.create(saved.name, '', sample())).rejects.toThrow();
  expect((await lib.update(kept, '轻风', '', kept.draft)).name).toBe('轻风');
  expect(flags.gearTemplate).toBe('{broken');
  flags.gearTemplate = initial;
  expect(await lib.list()).toHaveLength(2);
  expect(lib.warning).toBe('');
});
