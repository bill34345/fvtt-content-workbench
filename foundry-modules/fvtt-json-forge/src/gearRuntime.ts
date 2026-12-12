import { sha256 } from '@fvtt-json-generator/contracts/hash';
import type { GearChanges, GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import type { ForgeItemGameLike, ForgeItemLike } from './itemRuntime';
import { nativeProjectionForGame } from './nativeProjection';
import { assertExactRuntime, assertGm, MODULE_ID } from './runtime';
import { resolveForgeWorldFolder } from './worldFolder';

export interface GearPlan {
  id: string;
  targetId?: string;
  asCopy: boolean;
  before?: GearRecord;
  after: GearRecord;
}

export interface GearReceipt {
  id: string;
  name: string;
  kind: 'created' | 'updated';
  before?: GearRecord;
  after: GearRecord;
}

interface WorldItem extends ForgeItemLike {
  parent?: unknown;
  pack?: string | null;
  isOwner?: boolean;
  canUserModify?(user: unknown, action: 'update' | 'delete'): boolean;
  update(changes: GearRecord): Promise<unknown>;
  deleteActivity(id: string): Promise<unknown>;
  createEmbeddedDocuments(type: string, data: GearRecord[], options: GearRecord): Promise<Array<{id: string}>>;
  updateEmbeddedDocuments(type: string, updates: GearRecord[]): Promise<unknown>;
  deleteEmbeddedDocuments(type: string, ids: string[]): Promise<unknown>;
}

interface Proof {
  game: ForgeItemGameLike;
  session: string;
  signature: string;
  target?: WorldItem;
  changes: GearChanges;
}

// Authorization is local to the actual preview and receipt, never serialized into the card.
const previews = new WeakMap<GearPlan, Proof>();
const history = new WeakMap<GearReceipt, Proof & { previous?: WeakRef<GearReceipt>; restored?: GearRecord }>();
const latest = new WeakMap<WorldItem, WeakRef<GearReceipt>>();
const writing = new Set<string>();
const baseFields = new Set([
  'name', 'img', 'type', 'system.type.value', 'system.source.rules', 'system.rarities', 'system.attunement',
  'system.properties', 'system.description.value', 'system.weight', 'system.price', 'system.uses.spent',
]);
const poolFields = new Set(['system.uses.max', 'system.uses.recovery']);
const editableTypes = new Set(['equipment', 'weapon', 'consumable', 'tool']);

export async function prepareGearPlan(game: ForgeItemGameLike, targetId: string | undefined,
  changes: GearChanges, asCopy = false): Promise<GearPlan> {
  const session = authority(game);
  if (asCopy && !targetId) throw new Error('另存副本前请选择原物品。');
  if (targetId !== undefined && !targetId) throw new Error('物品标识为空，请重新选择。');
  const target = targetId ? worldItem(game, targetId) : undefined;
  const before = target && snapshot(target);
  const input = structuredClone(changes);
  const id = targetId && !asCopy ? targetId : sha256('gear:' + stable([targetId, input])).slice(0, 16);
  const next = before ? structuredClone(before) : { _id: id, system: { activities: {} }, effects: [] };
  if (asCopy) prepareCopy(next, id);
  // Item5e._preCreate otherwise derives a new identifier after the preview.
  if (!before || asCopy) next.system.identifier = 'forge-' + id;
  applyChanges(next, input, !!before, asCopy);
  if (!next.name?.trim() || (!before && next.type !== 'equipment')) throw new Error('请确认物品名称与类型。');
  const native = nativeProjectionForGame(game);
  if (!native) throw new Error('当前世界无法预检物品。');
  const after = await native.project('Item', next) as GearRecord;
  compare(next, after, '原生预检', true);
  if (target && !asCopy) {
    if (stable(clean(before!)) === stable(clean(after))) throw new Error('没有待保存的改动。');
    requireUpdateMethods(target, input);
  } else if (lookup(game, id)) throw new Error('对应卡片已存在，请在物品目录中核对。');
  const plan = { id, targetId, asCopy, before, after };
  previews.set(plan, { game, session, signature: stable(plan), target, changes: input });
  return plan;
}

export async function commitGearPlan(game: ForgeItemGameLike, plan: GearPlan): Promise<GearReceipt> {
  const proof = validateProof(game, plan, previews);
  const current = structuredClone(plan);
  return whileWriting(current.id, async () => {
    previews.delete(plan);
    const { id, targetId, asCopy, before } = current;
    if (targetId) assertOriginal(proof, targetId, before!);
    const editing = !!targetId && !asCopy;
    const saved = editing ? await writeChanges(proof, current) : await createCard(proof, current);
    const source = snapshot(saved);
    const receipt: GearReceipt = { id, name: source.name, kind: editing ? 'updated' : 'created',
      before: editing ? before : undefined, after: source };
    history.set(receipt, { ...proof, target: saved, signature: stable(receipt), previous: latest.get(saved) });
    latest.set(saved, new WeakRef(receipt));
    return receipt;
  });
}

export async function undoGearPlan(game: ForgeItemGameLike, receipt: GearReceipt): Promise<void> {
  const proof = validateProof(game, receipt, history);
  const { id, kind, before, after } = structuredClone(receipt);
  await whileWriting(id, async () => {
    const card = assertOriginal(proof, id, proof.restored ?? after);
    if (kind === 'created') {
      if (card.canUserModify && !card.canUserModify(game.user, 'delete')) throw new Error('没有撤销新建物品的权限。');
      await removeCreated(game, card, id);
    } else {
      await reverseChanges(proof, card, before!, after, proof.changes);
      const restored = snapshot(card);
      compare(before!, restored, '撤销读回');
      // Undo itself advances the document timestamps. Relink only an uninterrupted chain.
      const previous = proof.previous?.deref();
      const anchor = previous && history.get(previous);
      if (previous && anchor && anchor.target === card && anchor.session === proof.session && anchor.game === game
        && stable(previous) === anchor.signature && stable(anchor.restored ?? previous.after) === stable(before)) {
        anchor.restored = restored;
        latest.set(card, new WeakRef(previous));
      } else latest.delete(card);
    }
    history.delete(receipt);
  });
}

function authority(game: ForgeItemGameLike): string {
  assertGm(game);
  assertExactRuntime(game);
  const world = (game as ForgeItemGameLike & { world?: { id?: string } }).world?.id;
  if (!world || !game.user?.id || !game.items || !game.items.get && !game.items.contents) {
    throw new Error('无法确认当前世界、GM 或物品目录。');
  }
  return stable([world, game.user.id, game.version, game.system?.version]);
}

function validateProof<T extends object, P extends Proof>(game: ForgeItemGameLike, value: T, store: WeakMap<T, P>): P {
  const proof = store.get(value);
  if (!proof || proof.game !== game || proof.session !== authority(game) || proof.signature !== stable(value)) {
    throw new Error('世界、GM 或预览记录已变化，请重新核对。');
  }
  return proof;
}

async function whileWriting<T>(id: string, write: () => Promise<T>): Promise<T> {
  if (writing.has(id)) throw new Error('这张物品卡正在保存或撤销。');
  writing.add(id);
  try { return await write(); }
  finally { writing.delete(id); }
}

function lookup(game: ForgeItemGameLike, id: string): WorldItem | undefined {
  return (game.items?.get ? game.items.get(id) : game.items?.contents?.find(item => item.id === id)) as WorldItem | undefined;
}

function worldItem(game: ForgeItemGameLike, id: string): WorldItem {
  const card = lookup(game, id);
  if (!card || card.id !== id || card.uuid !== 'Item.' + id || card.parent || card.pack
    || card.isOwner !== true || card.canUserModify && !card.canUserModify(game.user, 'update')) {
    throw new Error('只能编辑当前世界物品目录里有权限的原件，请重新选择。');
  }
  return card;
}

function snapshot(item: WorldItem): GearRecord {
  const data = JSON.parse(JSON.stringify(item.toObject()));
  if (data._id !== item.id || !editableTypes.has(data.type)) throw new Error('物品身份或类型不支持编辑。');
  return data;
}

function assertOriginal(proof: Proof, id: string, expected: GearRecord): WorldItem {
  const current = worldItem(proof.game, id);
  if (authority(proof.game) !== proof.session || current !== proof.target || stable(snapshot(current)) !== stable(expected)) {
    throw new Error('原物品或当前世界已变化，未覆盖后续编辑。请重新预览。');
  }
  return current;
}

function prepareCopy(next: GearRecord, id: string) {
  const oldUuid = 'Item.' + next._id;
  next._id = id;
  next.name += ' · 副本';
  for (const key of ['_stats', 'folder', 'ownership', 'sort']) delete next[key];
  if (next.flags) delete next.flags[MODULE_ID];
  if (next.flags?.core) delete next.flags.core.sourceId;
  if (next.system.container) next.system.container = null;
  for (const effect of next.effects ?? []) {
    delete effect._stats;
    if (effect.origin === oldUuid) effect.origin = 'Item.' + id;
    if (effect.system?.origin?.item === oldUuid) effect.system.origin.item = 'Item.' + id;
  }
  if (hasAutomation(next)) {
    throw new Error('原物品含有脚本、宏或其他模块的自动化，不能安全复制。原卡未改变。');
  }
}

function hasAutomation(value: unknown): boolean {
  if (typeof value === 'string') return /@Macro\[|<script\b|javascript:|\bon(?:error|load|click)\s*=/iu.test(value);
  if (!value || typeof value !== 'object') return false;
  return Object.entries(value).some(([key, entry]) => {
    if (key === 'key' && /^(?:macro\.|flags\.)/iu.test(entry)) return true;
    // Midi injects empty macroData into every activity, even those without automation.
    if (/macro|command|^script|dependents/iu.test(key) && populated(entry)) return true;
    return hasAutomation(entry);
  });
}

function populated(value: unknown): boolean {
  return value && typeof value === 'object' ? Object.values(value).some(populated) : !!value;
}

function applyChanges(next: GearRecord, input: GearChanges, existing: boolean, asCopy: boolean) {
  for (const [path, value] of Object.entries(input.fields)) {
    if (!poolFields.has(path) && !(asCopy && path === 'name') && (existing || !baseFields.has(path))) {
      throw new Error('物品不能改写该字段：' + path);
    }
    const keys = path.split('.');
    const key = keys.pop()!;
    const record = keys.reduce((part, key) => part[key] ??= {}, next);
    record[key] = structuredClone(value);
  }
  const pool = next.system.uses;
  if ('system.uses.max' in input.fields && (!Number.isSafeInteger(Number(pool.max)) || Number(pool.max) < Math.max(1, pool.spent ?? 0))) {
    throw new Error('物品次数上限必须为正整数且不能低于已消耗次数。');
  }
  next.system.activities ??= {};
  next.effects ??= [];
  const effects = Object.fromEntries(next.effects.map((entry: GearRecord) => [entry._id, entry]));
  applyEntries(effects, input.effects, input.replaceEffectIds ?? []);
  next.effects = Object.values(effects);
  applyEntries(next.system.activities, input.activities, input.replaceActivityIds ?? []);
  for (const activity of input.activities) {
    if ((activity.effects ?? []).some((link: GearRecord) => !Object.hasOwn(effects, link._id))) {
      throw new Error('活动引用了不存在的效果，请重新选择。');
    }
  }
}

function applyEntries(entries: GearRecord, inputs: GearRecord[], replaceIds: string[]) {
  const seen = new Set<string>();
  for (const draft of inputs) {
    const id = draft._id;
    if (typeof id !== 'string' || !/^[a-zA-Z0-9]{16}$/u.test(id) || seen.has(id)) throw new Error('活动或效果标识无效或重复。');
    seen.add(id);
    const old = entries[id];
    if (Boolean(old) !== replaceIds.includes(id) || old && old.type !== draft.type) throw new Error('活动或效果身份冲突，请重新预览。');
    if (draft.flags || draft._stats || draft.origin || hasAutomation(draft)) throw new Error('不接受活动或效果中的来源、标记或脚本。');
    if (!old) { entries[id] = structuredClone(draft); continue; }
    const changed = mergeFields(old, draft);
    for (const key of ['sort', 'img', 'icon', 'disabled']) if (Object.hasOwn(old, key)) changed[key] = old[key];
    if (old.uses?.spent !== undefined) {
      changed.uses.spent = old.uses.spent;
      if (old.uses.spent > 0 && !(Number(changed.uses.max) >= old.uses.spent)) throw new Error('活动次数上限低于已消耗次数。');
    }
    entries[id] = changed;
  }
  if (replaceIds.some(id => !seen.has(id))) throw new Error('要编辑的活动或效果没有对应的预览。');
}

function mergeFields(base: GearRecord, draft: GearRecord): GearRecord {
  const result = { ...base };
  for (const [key, value] of Object.entries(draft)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key) || key.includes('.') || key.includes('=')) throw new Error('不允许修改该字段。');
    result[key] = isObject(value) && isObject(base[key]) ? mergeFields(base[key], value) : structuredClone(value);
  }
  return result;
}

function requireUpdateMethods(card: WorldItem, changes: GearChanges) {
  const added = changes.activities.some(a => !changes.replaceActivityIds?.includes(a._id));
  const effects = changes.effects.some(e => !changes.replaceEffectIds?.includes(e._id));
  if (!card.update || added && !card.deleteActivity
    || effects && (!card.createEmbeddedDocuments || !card.deleteEmbeddedDocuments)
    || changes.replaceEffectIds?.length && !card.updateEmbeddedDocuments) {
    throw new Error('当前物品缺少写入或撤销接口，未进行修改。');
  }
}

async function createCard(proof: Proof, plan: GearPlan): Promise<WorldItem> {
  const { game } = proof;
  const doc = game.items?.documentClass;
  if (typeof doc?.create !== 'function') throw new Error('当前世界无法创建新物品。');
  const folder = await resolveForgeWorldFolder(game, 'Item');
  if (plan.targetId) assertOriginal(proof, plan.targetId, plan.before!);
  if (authority(game) !== proof.session || lookup(game, plan.id)) throw new Error('物品标识已占用或世界已变化，请重新预览。');
  const data = { ...plan.after, folder };
  const card = await doc.create(structuredClone(data), { keepId: true, keepEmbeddedIds: true, renderSheet: false });
  if (!card || card.id !== plan.id || lookup(game, plan.id) !== card) {
    throw new Error('未能确认新物品身份，请检查物品目录。未删除其他文档。');
  }
  try {
    const saved = worldItem(game, plan.id);
    compare(data, snapshot(saved), '新卡读回', false, true);
    return saved;
  } catch (error) {
    try {
      if (authority(game) !== proof.session) throw new Error('世界或权限已变化。');
      await removeCreated(game, card, plan.id);
    } catch (failure) {
      throw new Error(`${message(error)} 新卡 Item.${plan.id} 未能清理：${message(failure)}`, { cause: error });
    }
    throw error;
  }
}

async function removeCreated(game: ForgeItemGameLike, card: ForgeItemLike, id: string) {
  if (worldItem(game, id) !== card) throw new Error('物品已被替换。');
  await card.delete();
  if (lookup(game, id)) throw new Error(`Item.${id} 未能移除。`);
}

function byId(source: GearRecord, id: string): GearRecord | undefined {
  return source.effects?.find((entry: GearRecord) => entry._id === id);
}

async function writeChanges(proof: Proof, plan: GearPlan): Promise<WorldItem> {
  const { changes, target: card } = proof;
  const { before, after } = plan;
  if (!card || !before) throw new Error('预览中缺少原物品。');
  requireUpdateMethods(card, changes);
  const adding = changes.effects.filter(e => !byId(before, e._id)).map(e => byId(after, e._id)!);
  const editing = changes.effects.filter(e => byId(before, e._id)).map(e => byId(after, e._id)!);
  const rollback: GearChanges = { fields: {}, activities: [], effects: [] };
  try {
    // Create the linked effects first: the added activity must never refer to a missing effect.
    const checkpoint = structuredClone(before);
    if (adding.length) {
      rollback.effects.push(...adding);
      const created = await card.createEmbeddedDocuments('ActiveEffect', structuredClone(adding), { keepId: true });
      for (const effect of created) {
        if (effect.id && !byId(before, effect.id) && !adding.some(e => e._id === effect.id)) rollback.effects.push({ _id: effect.id });
      }
      checkpoint.effects.push(...adding);
      assertCheckpoint(proof, card, checkpoint);
    }
    if (editing.length) {
      rollback.effects.push(...editing);
      await card.updateEmbeddedDocuments('ActiveEffect', editing.map(effect => effectEdits(byId(before, effect._id)!, effect)));
      checkpoint.effects = after.effects;
      assertCheckpoint(proof, card, checkpoint);
    }
    const patch = { ...changes.fields };
    for (const activity of changes.activities) {
      const id = activity._id;
      const value = after.system.activities[id];
      const path = 'system.activities.' + id;
      const old = before.system.activities?.[id];
      if (old) changedFields(patch, path, old, value);
      else patch[path] = structuredClone(value);
    }
    if (Object.keys(patch).length) {
      rollback.fields = changes.fields;
      rollback.activities = changes.activities;
      await card.update(patch);
    }
    assertCheckpoint(proof, card, after);
    return card;
  } catch (error) {
    try {
      await reverseChanges(proof, card, before, after, rollback);
      compare(before, snapshot(card), '回退读回');
    } catch (failure) {
      throw new Error(`${message(error)} Item.${card.id} 回退未完成，请核查：${message(failure)}`, { cause: error });
    }
    throw new Error(`${message(error)} 本次修改已回退。`, { cause: error });
  }
}

function assertCheckpoint(proof: Proof, card: WorldItem, expected: GearRecord) {
  if (authority(proof.game) !== proof.session || worldItem(proof.game, expected._id) !== card) {
    throw new Error('写入期间世界或物品身份已变化。');
  }
  compare(expected, snapshot(card), '物品读回');
}

async function reverseChanges(proof: Proof, card: WorldItem, before: GearRecord, after: GearRecord, changes: GearChanges) {
  const guard = () => {
    if (authority(proof.game) !== proof.session || worldItem(proof.game, before._id) !== card) {
      throw new Error('当前世界或物品身份已变化。');
    }
  };
  guard();
  const patch: GearRecord = {};
  const current = snapshot(card);
  for (const path of Object.keys(changes.fields)) {
    const key = path.split('.').at(-1)!;
    if (stable(current.system.uses?.[key]) === stable(after.system.uses?.[key])
      && stable(before.system.uses?.[key]) !== stable(current.system.uses?.[key])) {
      patch[path] = previousValue(before.system.uses?.[key]);
    }
  }
  for (const entry of changes.activities) {
    const id = entry._id;
    const old = before.system.activities?.[id];
    const saved = current.system.activities?.[id];
    if (old && saved) changedFields(patch, 'system.activities.' + id, after.system.activities[id], old, saved);
    else if (!old && saved) {
      guard();
      await card.deleteActivity(id);
    }
  }
  if (Object.keys(patch).length) {
    guard();
    await card.update(patch);
  }
  const restored: GearRecord[] = [];
  const remove: string[] = [];
  for (const entry of changes.effects) {
    const old = byId(before, entry._id);
    const saved = byId(current, entry._id);
    if (old && saved) {
      const update = effectEdits(byId(after, entry._id)!, old, saved);
      if (Object.keys(update).length > 1) restored.push(update);
    }
    if (!old && saved) remove.push(entry._id);
  }
  if (restored.length) {
    guard();
    await card.updateEmbeddedDocuments('ActiveEffect', restored);
  }
  if (remove.length) {
    guard();
    try { await card.deleteEmbeddedDocuments('ActiveEffect', remove); }
    catch (cause) { throw new Error(`效果 ${remove.join('、')} 未能移除：${message(cause)}`, { cause }); }
  }
}

function previousValue(value: unknown) {
  if (value !== undefined) return structuredClone(value);
  const Deletion = (globalThis as any).foundry?.data?.operators?.ForcedDeletion;
  if (!Deletion) throw new Error('当前环境缺少原生字段撤销接口。');
  return new Deletion();
}

function effectEdits(old: GearRecord, next: GearRecord, current = old): GearRecord {
  const patch = { _id: old._id };
  changedFields(patch, '', old, next, current);
  return patch;
}

// For compensation, reverse only the previewed leaves which still match our write.
function changedFields(patch: GearRecord, prefix: string, old: GearRecord, next: GearRecord, current = old) {
  for (const key of new Set([...Object.keys(next), ...Object.keys(old)])) {
    if (['_id', '_stats', 'flags', 'sort', 'img', 'icon', 'disabled', 'spent'].includes(key)) continue;
    const path = prefix ? prefix + '.' + key : key;
    if (isObject(old[key]) && isObject(next[key])) {
      if (isObject(current[key])) changedFields(patch, path, old[key], next[key], current[key]);
    } else if (stable(old[key]) !== stable(next[key]) && stable(old[key]) === stable(current[key])) {
      patch[path] = previousValue(next[key]);
    }
  }
}

function clean(data: GearRecord, created = false): GearRecord {
  const copy = structuredClone(data);
  delete copy._stats;
  if (created) { delete copy.ownership; delete copy.sort; }
  for (const effect of copy.effects ?? []) delete effect._stats;
  return copy;
}

function compare(expected: GearRecord, actual: GearRecord, stage: string, preflight = false, created = false) {
  const issue = difference(clean(expected, created), clean(actual, created), '', preflight);
  if (issue) throw new Error(`${stage}与预览不一致：${issue}。`);
}

function difference(left: any, right: any, path: string, partial: boolean): string | undefined {
  if (left === right) return;
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return path;
    for (const [index, value] of left.entries()) {
      const failure = difference(value, right[index], path + '.' + index, partial);
      if (failure) return failure;
    }
    return;
  }
  if (isObject(left) && isObject(right)) {
    for (const key of partial ? Object.keys(left) : new Set([...Object.keys(left), ...Object.keys(right)])) {
      const failure = difference(left[key], right[key], path ? path + '.' + key : key, partial);
      if (failure) return failure;
    }
    return;
  }
  return path || '物品';
}

function isObject(value: unknown): value is GearRecord {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function stable(value: unknown): string {
  return JSON.stringify(value, (_, entry) => isObject(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
