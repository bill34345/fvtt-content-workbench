import { sha256 } from '@fvtt-json-generator/contracts/hash';
import type { CreatureBlueprintComponent } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import type { GearDraft, GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { decodeAbilityGroup } from './creatureAbilityData';
import { checkTemplate, gearTemplateNameKey, type Template } from './gearLibrary';
import { escapeHtml } from './itemPreview';
import { assertExactRuntime, assertGm, MODULE_ID } from './runtime';

const packName = 'fvtt-json-forge-abilities';
const collection = 'world.' + packName;
const label = 'Forge 能力库';
const ownership = { GAMEMASTER: 'OWNER', ASSISTANT: 'OWNER', TRUSTED: 'NONE', PLAYER: 'NONE' };

export interface WorldTemplate extends Template {
  category: string;
  revision: string;
}

export interface CreatureWorldTemplate extends Omit<WorldTemplate, 'draft'> {
  draft: CreatureBlueprintComponent[];
}

type Entry<D> = Omit<WorldTemplate, 'draft'> & { draft: D };

interface TemplateFormat<D> {
  flag: 'gearTemplate' | 'creatureTemplate';
  prepare?(input: D): D;
  decode(value: unknown, name: string, category: string, id: string): D;
  describe(draft: D, category: string): Array<string | undefined>;
}

const gear: TemplateFormat<GearDraft> = {
  flag: 'gearTemplate',
  prepare: ({ activities, effects, pool }) => ({ activities, effects, ...(pool && { pool }) }),
  decode(value, name, category, id) {
    // Run both labels through the same secret and plain-text checks as local templates.
    const draft = value as GearDraft;
    checkTemplate({ id, name: category ? name + ' · ' + category : name, draft });
    return draft;
  },
  describe: (draft, category) => [
    'Forge 能力模板。请在 Forge 的物品工作台中加入草稿，不能直接装备此模板。',
    category && '分类 · ' + category,
    ...draft.activities.map(a => '活动 · ' + a.name),
    ...draft.effects.map(e => '效果 · ' + e.name),
    draft.pool && '建议共用充能上限 · ' + draft.pool.max,
  ],
};

const componentLabels = { trait: '特性', attack: '攻击', save: '豁免', utility: '通用' };
const creature: TemplateFormat<CreatureBlueprintComponent[]> = {
  flag: 'creatureTemplate',
  decode: decodeAbilityGroup,
  describe: (draft, category) => [
    'Forge 生物能力模板。请在 Forge 的生物手工蓝图中加入能力，不能直接装备此模板。',
    category && '分类 · ' + category,
    ...draft.map(component => componentLabels[component.type] + ' · ' + component.name),
  ],
};

interface PackDocument {
  id: string;
  pack: string;
  parent?: unknown;
  toObject(): GearRecord;
  update(patch: GearRecord): Promise<unknown>;
  delete(): Promise<unknown>;
}

interface Pack {
  collection: string;
  documentName: string;
  metadata: GearRecord;
  locked: boolean;
  ownership: Record<string, string>;
  testUserPermission(user: unknown, permission: 'OWNER'): boolean;
  documentClass: { create(data: GearRecord, options: GearRecord): Promise<PackDocument | undefined> };
  getDocuments(query?: { _id__in: string[] }): Promise<PackDocument[]>;
}

class WorldLibrary<D> {
  private readonly world: string;
  private readonly user: string;
  private skipped: string[] = [];

  constructor(private readonly game: any, private readonly foundry: any, private readonly format: TemplateFormat<D>) {
    this.world = game.world?.id;
    this.user = game.user?.id;
  }

  get warning(): string {
    if (!this.skipped.length) return '';
    const ids = this.skipped.slice(0, 3).join('、') + (this.skipped.length > 3 ? '…' : '');
    return `已跳过 ${this.skipped.length} 条损坏或不兼容的模板，请检查「${label}」中的物品 ${ids}。原记录已保留。`;
  }

  async list(): Promise<Entry<D>[]> {
    const entries: Entry<D>[] = [];
    await this.scan(doc => {
      const entry = readRecord(doc, this.format);
      if (entry) entries.push(entry);
    });
    return entries;
  }

  async listAll(): Promise<{ gear: WorldTemplate[]; creature: CreatureWorldTemplate[] }> {
    const result = { gear: [] as WorldTemplate[], creature: [] as CreatureWorldTemplate[] };
    await this.scan(doc => {
      const row = doc.toObject();
      const item = readRecord(doc, gear, row);
      if (item) result.gear.push(item);
      else {
        const group = readRecord(doc, creature, row);
        if (group) result.creature.push(group);
      }
    });
    return result;
  }

  private async scan(visit: (doc: PackDocument) => void): Promise<void> {
    this.skipped = [];
    const pack = this.access();
    if (!pack) return;
    const docs = await pack.getDocuments();
    this.access(pack);
    for (const doc of docs) {
      try {
        visit(doc);
      } catch {
        // A rejected template may contain credentials. Report its ID, not user-supplied contents.
        this.skipped.push(doc.id);
      }
    }
  }

  async create(name: string, category: string, draft: D): Promise<Entry<D>> {
    return this.save(name, category, draft);
  }

  async update(original: Entry<D>, name: string, category: string, draft: D): Promise<Entry<D>> {
    return this.save(name, category, draft, original);
  }

  async remove(original: Entry<D>): Promise<void> {
    const pack = this.access(undefined, true);
    if (!pack) throw new Error('世界能力库已移除，请重新加载。');
    const { id, revision } = original;
    const [doc] = await pack.getDocuments({ _id__in: [id] });
    this.access(pack, true);
    checkOriginal(doc, id, revision, this.format);
    await doc.delete();
    this.access(pack);
    const remaining = await pack.getDocuments({ _id__in: [id] });
    this.access(pack);
    if (remaining.length) throw new Error('能力库仍有此记录，删除未生效，请刷新核对。');
  }

  private async save(name: string, category: string, input: D, original?: Entry<D>) {
    let pack = this.access(undefined, true);
    const prior = original && { id: original.id, revision: original.revision };
    name = name.trim();
    category = category.trim();
    const seed = gearTemplateNameKey(name);
    let id = prior ? prior.id : sha256(collection + ':' + seed).slice(0, 16);
    validate(id, name, category);
    const source = this.format.prepare ? this.format.prepare(input) : input;
    const draft = this.format.decode(structuredClone(source), name, category, id);
    if (!pack) {
      if (prior) throw new Error('世界能力库已移除，请重新加载。');
      const Collection = this.foundry?.documents?.collections?.CompendiumCollection;
      if (!Collection?.createCompendium) throw new Error('当前环境无法创建世界能力合集。');
      const created: Pack = await Collection.createCompendium({
        name: packName, label, type: 'Item', system: 'dnd5e', ownership: { ...ownership },
        flags: { [MODULE_ID]: { gearLibrary: 1 } },
      });
      this.access(created, true);
      pack = created;
    }
    const docs = await pack.getDocuments();
    this.access(pack, true);
    if (docs.some(doc => {
      const other = doc.toObject().name;
      return doc.id !== prior?.id && typeof other === 'string' && gearTemplateNameKey(other) === seed;
    })) {
      throw new Error('世界能力库中已有同名模板，请换一个名称。');
    }
    // The first ID follows the name to reject simultaneous duplicate creates. Renames retain their old ID.
    if (!prior) {
      const occupied = new Set(docs.map(doc => doc.id));
      while (occupied.has(id)) id = sha256(collection + ':' + seed + ':' + id).slice(0, 16);
    }
    // A single serialized field replaces optional values too (Foundry merges nested flag objects).
    const payload = JSON.stringify({ version: 1, category, draft });
    const description = this.format.describe(draft, category)
      .filter(Boolean).map(line => '<p>' + escapeHtml(line!) + '</p>').join('');

    if (prior) {
      const doc = docs.find(d => d.id === id);
      checkOriginal(doc, id, prior.revision, this.format);
      await doc.update({ name, 'system.description.value': description, [`flags.${MODULE_ID}.${this.format.flag}`]: payload });
    } else {
      const created = await pack.documentClass.create({
        _id: id, name, type: 'equipment',
        system: { type: { value: 'wondrous' }, source: { rules: '2024' }, description: { value: description } },
        flags: { [MODULE_ID]: { [this.format.flag]: payload } },
      }, { pack: collection, keepId: true, renderSheet: false });
      if (!created || created.id !== id || created.pack !== collection) throw new Error('无法确认新模板身份，请刷新世界能力库核对。');
    }
    this.access(pack);
    // getDocument may return a cached Item. getDocuments queries the server again.
    const [doc] = await pack.getDocuments({ _id__in: [id] });
    this.access(pack);
    const saved = doc && readRecord(doc, this.format);
    if (!saved || saved.id !== id || saved.name !== name || saved.category !== category
      || JSON.stringify(saved.draft) !== JSON.stringify(draft)) throw new Error('模板读回与本次保存不一致，请刷新能力库核对。');
    return saved;
  }

  private access(expected?: Pack, write = false): Pack | undefined {
    const { game } = this;
    assertGm(game);
    assertExactRuntime(game);
    if (!this.world || !this.user || game.world?.id !== this.world || game.user?.id !== this.user) {
      throw new Error('世界或 GM 已改变，请重新打开工作台。');
    }
    if (!game.packs?.get || !game.packs.values) throw new Error('世界合集尚未就绪，请稍后刷新。');
    const pack: Pack | undefined = game.packs.get(collection);
    if (expected && pack !== expected) throw new Error('世界能力合集已变化，请重新加载。');
    if (!pack) {
      if ([...game.packs.values()].some(p => p.metadata?.label === label)) throw new Error('已有同名合集，Forge 不会接管它。请先核对合集名称。');
      return;
    }
    const meta = pack.metadata;
    if (pack.collection !== collection || pack.documentName !== 'Item' || meta?.name !== packName
      || meta.packageType !== 'world' || meta.system !== 'dnd5e' || meta.flags?.[MODULE_ID]?.gearLibrary !== 1
      || (meta.packageName && meta.packageName !== this.world)) throw new Error('合集标识冲突，无法确认是本世界的 Forge 能力库。');
    if (!pack.ownership || Object.entries(pack.ownership).some(([role, level]) =>
      !['GAMEMASTER', 'ASSISTANT'].includes(role) && !['NONE', 'INHERIT'].includes(level))) {
      throw new Error('能力合集对非 GM 开放，请先将玩家和受信任玩家的权限设为无。');
    }
    if (!pack.testUserPermission?.(game.user, 'OWNER')) throw new Error('当前 GM 没有管理世界能力库的权限。');
    if (write && pack.locked !== false) throw new Error('能力合集已锁定，请由 GM 在合集目录解锁后重试。');
    return pack;
  }
}

export class GearWorldLibrary extends WorldLibrary<GearDraft> {
  constructor(game: any, foundry: any) { super(game, foundry, gear); }
}

export class CreatureWorldLibrary extends WorldLibrary<CreatureBlueprintComponent[]> {
  constructor(game: any, foundry: any) { super(game, foundry, creature); }
}

function validate(id: string, name: string, category: string) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9]{16}$/u.test(id)) throw new Error('世界能力模板标识无效。');
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw new Error('请填写不超过 80 字的模板名称。');
  if (typeof category !== 'string' || category.length > 40) throw new Error('分类不得超过 40 字。');
}

function readRecord<D>(doc: PackDocument, format: TemplateFormat<D>, row = doc.toObject()): Entry<D> | undefined {
  const flags = row.flags?.[MODULE_ID];
  const encoded = flags?.[format.flag];
  if (encoded === undefined) return;
  if (flags.gearTemplate !== undefined && flags.creatureTemplate !== undefined) throw new Error('同一条记录含有两种能力模板，无法确认归属。');
  if (doc.pack !== collection || doc.parent || doc.id !== row._id || row.type !== 'equipment'
    || row.system?.type?.value !== 'wondrous' || typeof encoded !== 'string') throw new Error('世界能力模板的物品身份或格式无效。');
  let payload: GearRecord;
  try { payload = JSON.parse(encoded); }
  catch { throw new Error('世界能力库中有损坏的模板，请检查合集中的物品 ' + doc.id + '。'); }
  if (payload?.version !== 1 || Object.keys(payload).some(key => !['version', 'category', 'draft'].includes(key))) {
    throw new Error('世界能力模板版本不受支持，请核对 Forge 版本。');
  }
  const { category } = payload;
  validate(doc.id, row.name, category);
  const draft = format.decode(payload.draft, row.name, category, doc.id);
  // Compendium reads can materialize additional system defaults between the index and the document.
  // Compare the fields Forge owns and the persisted version, not the entire hydrated Item.
  const revision = sha256(JSON.stringify([doc.id, row.name, encoded, row.system.description?.value,
    row._stats?.createdTime, row._stats?.modifiedTime]));
  return { id: doc.id, name: row.name, category, draft, revision };
}

function checkOriginal<D>(doc: PackDocument | undefined, id: string, revision: string, format: TemplateFormat<D>): asserts doc is PackDocument {
  if (!doc || doc.id !== id || !revision || readRecord(doc, format)?.revision !== revision) {
    throw new Error('能力已被修改或删除，请刷新能力库再编辑。');
  }
}
