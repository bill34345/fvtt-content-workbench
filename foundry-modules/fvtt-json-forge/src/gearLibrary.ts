import {
  compileGearDraft, emptyGearBasics, gearId, type GearActivity, type GearDraft, type GearEffect, type GearRecord, type GearResource,
} from '@fvtt-json-generator/forge-browser-runtime/gear';
import { assertConfiguredSecretsAbsent } from '@fvtt-json-generator/forge-browser-runtime/source-library';
import { readForgeSessionSettings } from './settings';

export interface Template { id: string; name: string; draft: GearDraft }

export function gearTemplateNameKey(name: string): string {
  return name.trim().normalize('NFKC').toLowerCase();
}

export function readPool(source?: GearRecord): GearResource | undefined {
  const uses = source?.system?.uses;
  if (!uses?.max || !Number.isSafeInteger(Number(uses.max)) || Number(uses.max) <= 0) return;
  const rows = uses.recovery ?? [];
  if (rows.length > 1) return;
  const [row] = rows;
  if (row && (!['dawn', 'dusk', 'sr', 'lr', 'day'].includes(row.period) || !['recoverAll','formula'].includes(row.type))) return;
  return { max: Number(uses.max), period: row?.period ?? '', ...(row?.type === 'formula' ? { formula: row.formula } : {}) };
}

const thunder: GearActivity = {
  id: 'thunderclap00001', name: '震雷 Thunderclap', type: 'save', activation: 'action', cost: 1,
  ability: 'dex', dc: 15, onSave: 'half', damage: [{ formula: '4d6', type: 'thunder' }],
  range: 60, target: 'creature', template: { type: 'sphere', size: 10 },
};

const examples: Template[] = [
  { id: 'builtin-thunder', name: '震雷 · 范围豁免', draft: {
    pool: { max: 3, period: 'dawn' }, activities: [thunder], effects: [],
  } },
  { id: 'builtin-heal', name: '复苏 · 独立次数', draft: {
    activities: [{ id: 'healing000000001', name: '复苏 Restore', type: 'heal', activation: 'action',
      target: 'creature', count: 1, range: 30, uses: { max: 2, period: 'lr' }, ownCost: 1,
      healing: { formula: '2d8+2', type: 'healing' } }], effects: [],
  } },
  { id: 'builtin-storm', name: '风暴之戒 · 充能、反应与效果', draft: {
    pool: { max: 7, period: 'dawn', formula: '1d6+1' },
    activities: [thunder, {
      id: 'stormward0000001', type: 'utility', name: '风暴屏障 Storm Ward', activation: 'reaction',
      condition: '当一次攻击命中你时', target: 'self', uses: { max: 1, period: 'sr' }, ownCost: 1,
      duration: { value: 1, units: 'round' }, effectIds: ['stormarmor000001'],
    }],
    effects: [
      { id: 'stormguard000001', name: '闪电抗性 Lightning Resistance', kind: 'resistance', value: 'lightning', transfer: true },
      { id: 'stormarmor000001', name: '风暴屏障 Storm Ward', kind: 'ac', value: '2', transfer: false, duration: { value: 1, units: 'round' } },
    ],
  } },
];

export class GearLibrary {
  private readonly key: string;

  constructor(scope: string, private readonly storage: Storage | undefined = globalThis.localStorage) {
    if (!scope.trim()) throw new Error('请先选择世界和 GM。');
    this.key = 'fvtt-json-forge.gear-templates.v1:' + encodeURIComponent(scope);
  }

  list(onSkipped?: (count: number) => void): Array<Template & { builtin: boolean }> {
    return [...GearLibrary.builtins(), ...this.read(onSkipped).map(({ id, name, draft }) =>
      ({ id, name, draft: remap(draft), builtin: false }))];
  }

  static builtins() {
    return examples.map(({ id, name, draft }) => ({ id, name, draft: remap(draft), builtin: true }));
  }

  save(name: string, draft: GearDraft): void {
    const items = this.read();
    name = name.trim();
    if ([...examples, ...items].some(item => item.name === name)) throw new Error('模板重名，请换一个名称。');
    const { activities, effects, pool } = draft;
    const entry = { id: gearId(), name, draft: { activities, effects, ...(pool && { pool }) } };
    checkTemplate(entry);
    this.write([...items, { ...entry, draft: remap(entry.draft) }]);
  }

  remove(id: string): void {
    const items = this.read();
    if (!items.some(item => item.id === id)) throw new Error('只能删除自己保存的模板。');
    this.write(items.filter(item => item.id !== id));
  }

  private read(onSkipped?: (count: number) => void): Template[] {
    const raw = this.storage?.getItem(this.key);
    if (raw == null) return [];
    let items: unknown;
    try { items = JSON.parse(raw); }
    catch { throw new Error('本地模板文件损坏，无法读取。原记录未改动。'); }
    if (!Array.isArray(items)) throw new Error('本地模板格式不正确，原记录未改动。');
    // Only the read-only migration view may isolate bad rows. Never rewrite a partial library.
    const valid = new Map<string, Template>();
    for (const item of items) {
      try {
        checkTemplate(item);
        if (valid.has(item.id)) throw new Error('模板标识重复，原记录未改动。');
        valid.set(item.id, item);
      } catch (error) {
        if (!onSkipped) throw error;
      }
    }
    if (valid.size < items.length) onSkipped?.(items.length - valid.size);
    return [...valid.values()];
  }

  private write(items: Template[]): void {
    if (!this.storage) throw new Error('当前浏览器未提供本地存储，不能保存模板。');
    this.storage.setItem(this.key, JSON.stringify(items));
  }
}

export function checkTemplate(entry: Template): void {
  if (!entry || typeof entry.id !== 'string' || !/^[a-zA-Z0-9]{16}$/u.test(entry.id)
    || typeof entry.name !== 'string' || !entry.name.trim() || !Array.isArray(entry.draft?.activities)
    || !Array.isArray(entry.draft?.effects) || Object.keys(entry).some(key => !['id', 'name', 'draft'].includes(key))
    || Object.keys(entry.draft).some(key => !['activities', 'effects', 'pool'].includes(key))) {
    throw new Error('请检查模板名称和活动、效果列表。');
  }
  const draft = entry.draft;
  if (!draft.activities.length && !draft.effects.length) throw new Error('请先添加活动或效果。');
  if (draft.activities.some(activity => activity.spellUuid || activity.actorUuid)) {
    throw new Error('含外部法术或生物链接的活动不能存为通用模板。');
  }
  assertSafeTemplateData(entry);
  // A cost may rely on the destination Item. Validate links in isolation without storing a fabricated pool.
  const cost = Math.max(0, ...draft.activities.map(activity => activity.cost ?? 0));
  compileGearDraft({ ...draft, basics: { ...emptyGearBasics(), name: entry.name },
    ...(draft.pool === undefined && cost > 0 && { pool: { max: cost, period: '' } }) });
}

export function assertSafeTemplateData(entry: object): void {
  const settings = readForgeSessionSettings();
  const serialized = JSON.stringify(entry);
  try { assertConfiguredSecretsAbsent(serialized, [settings.apiKey, settings.endpoint, ...Object.values(settings.savedApiKeys)]); }
  catch { throw new Error('模板含有密钥、连接信息或供应商内部数据，请移除后再保存。'); }
  if (/\b(?:password|token|api[-_]?key|credential)\s*[:=]|\b(?:Actor|Item|Compendium)\.[\w.-]+|@Macro\[|<script\b/iu.test(serialized)) {
    throw new Error('不能在模板中保存连接信息、文档标识或脚本。');
  }
}

export function remap(draft: GearDraft): GearDraft {
  const copy = structuredClone(draft);
  const ids = new Map([...copy.activities, ...copy.effects].map(entry => [entry.id, gearId()]));
  const next = (id: string) => {
    const replacement = ids.get(id);
    if (!replacement) throw new Error('活动或效果引用不完整，请一并选择被引用的内容。');
    return replacement;
  };
  for (const effect of copy.effects) effect.id = next(effect.id);
  for (const activity of copy.activities) {
    activity.id = next(activity.id);
    if (activity.forwardId) activity.forwardId = next(activity.forwardId);
    if (activity.effectIds) activity.effectIds = activity.effectIds.map(next);
  }
  return copy;
}

export function importGearActivity(source: GearRecord, id: string, edit = false): GearDraft {
  const draft: GearDraft = { activities: [], effects: [] };
  const read = (key: string) => {
    const data = source.system?.activities?.[key];
    if (!data || data._id !== key) throw new Error('未找到原活动，请刷新物品后重试。');
    const activity = readActivity(data);
    draft.activities.push(activity);
    if (!edit) for (const effectId of activity.effectIds ?? []) {
      if (!draft.effects.some(effect => effect.id === effectId)) draft.effects.push(readEffect(source, effectId, false));
    }
    return activity;
  };
  const first = read(id);
  if (!edit && first.forwardId) {
    if (first.forwardId === id || read(first.forwardId).type === 'forward') throw new Error('不能复制循环或连续转发。');
  }
  verifyReconstruction(source, draft);
  return edit ? draft : remap(draft);
}

export function importGearEffect(source: GearRecord, id: string, edit = false): GearDraft {
  const draft = { activities: [], effects: [readEffect(source, id, edit)] };
  verifyReconstruction(source, draft);
  return edit ? draft : remap(draft);
}

function unsupported(field: string): never {
  throw new Error('无法完整保留原物品的“' + field + '”，请在原卡中编辑。');
}

function readEffect(source: GearRecord, id: string, edit: boolean): GearEffect {
  const effect = source.effects?.find((entry: GearRecord) => entry._id === id);
  if (!effect) throw new Error('未找到活动关联的效果，请核对原物品。');
  if (effect.disabled && !edit) unsupported('已停用效果');
  if (effect.origin && (!source._id || effect.origin !== 'Item.' + source._id)) unsupported('外部效果来源');
  const changes = effect.system?.changes ?? [];
  const statuses = effect.statuses ?? [];
  if (changes.length + statuses.length !== 1) unsupported('多重变更或状态');
  const keys: Record<string, GearEffect['kind']> = {
    'system.attributes.ac.bonus': 'ac', 'system.rolls.ability.save.bonus': 'saves',
    'system.attributes.movement.speeds.walk': 'speed', 'system.traits.dr.value': 'resistance',
  };
  const kind = statuses.length ? 'status' : keys[changes[0]?.key];
  if (!kind) unsupported('效果变更');
  const entry: GearEffect = { id, name: effect.name, kind,
    value: String(statuses[0] ?? changes[0]?.value), transfer: effect.transfer };
  const { value, units } = effect.duration ?? {};
  if (value != null) {
    if (units === 'rounds') entry.duration = { value, units: 'round' };
    else if (units === 'seconds' && value % 60 === 0) entry.duration = value % 3600 === 0
      ? { value: value / 3600, units: 'hour' } : { value: value / 60, units: 'minute' };
    else unsupported('效果持续时间');
  }
  return entry;
}

function readActivity(data: GearRecord): GearActivity {
  const { target, duration, range, activation, uses } = data;
  const activity: GearActivity = {
    id: data._id, name: data.name, type: data.type, activation: activation?.type ?? 'action',
  };
  if (data.visibility?.requireMagic === true) activity.requireMagic = true;
  if (activation?.condition) activity.condition = activation.condition;
  if (data.description?.value) activity.description = plainDescription(data.description.value);
  const cast = data.type === 'cast';
  // An untargeted manual rule overrides the parent range without requesting a self target.
  const manualRange = data.type === 'utility' && range?.units === 'self' && !target?.affects?.type
    && !target?.affects?.count && !target?.template?.type;
  if (range?.value || (range?.override && !manualRange)) activity.range = Number(range.value ?? 0);
  if (!cast || target?.override) {
    if (target?.affects?.type && !(data.type === 'summon' && target.affects.type === 'space')) activity.target = target.affects.type;
    if (target?.affects?.count) activity.count = Number(target.affects.count);
  }
  const area = target?.template;
  if (area?.type) activity.template = { type: area.type, size: Number(area.size),
    ...(area.width && { width: Number(area.width) }), ...(area.height && { height: Number(area.height) }) };
  if (duration?.value) activity.duration = { value: Number(duration.value), units: duration.units, concentration: Boolean(duration.concentration) };
  if (uses?.max) {
    const recovery = uses.recovery?.[0];
    activity.uses = { max: Number(uses.max), period: recovery?.period ?? '',
      ...(recovery?.formula && { formula: recovery.formula }) };
    activity.ownCost = 0;
  }
  for (const cost of data.consumption?.targets ?? []) {
    if (cost.type === 'itemUses') activity.cost = Number(cost.value);
    else if (cost.type === 'activityUses') activity.ownCost = Number(cost.value);
    else unsupported('消耗类型');
  }
  if (data.effects?.length) activity.effectIds = data.effects.map((entry: GearRecord) => entry._id);
  if (data.damage?.parts?.length) activity.damage = data.damage.parts.map(readRoll);
  if (data.type === 'save') {
    activity.ability = data.save?.ability?.[0];
    activity.dc = Number(data.save?.dc?.formula);
    activity.onSave = data.damage?.onSave;
  } else if (data.type === 'attack') {
    activity.attackType = data.attack?.type?.value;
    if (data.attack?.flat) activity.attackBonus = Number(data.attack.bonus);
    else activity.ability = data.attack?.ability;
  } else if (data.type === 'heal') activity.healing = readRoll(data.healing);
  else if (data.type === 'forward') activity.forwardId = data.activity?.id;
  else if (data.type === 'cast') {
    activity.spellUuid = data.spell?.uuid;
    if (data.spell?.level != null) activity.level = data.spell.level;
    if (data.spell?.challenge?.override) activity.dc = Number(data.spell.challenge.save);
  } else if (data.type === 'summon') {
    activity.actorUuid = data.profiles?.[0]?.uuid;
    activity.summonCount = Number(data.profiles?.[0]?.count);
  }
  return activity;
}

function readRoll(part: GearRecord) {
  if (!part || part.types?.length !== 1) unsupported('骰式类型');
  const bonus = String(part.bonus ?? '').trim();
  const dice = part.number ? String(part.number) + 'd' + part.denomination : '';
  const formula = part.custom?.enabled ? part.custom.formula
    : dice + (bonus && dice && !/^[+-]/u.test(bonus) ? '+' : '') + bonus;
  return { formula, type: part.types[0] };
}

function plainDescription(html: string): string {
  const text = html.replace(/^<p>([\s\S]*)<\/p>$/iu, '$1').replace(/<br\s*\/?>/giu, '\n');
  if (/<[^>]*>/u.test(text)) unsupported('富文本说明');
  return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&amp;', '&');
}

// Compare against the actual compiler, not just the subset understood by the form.
function verifyReconstruction(source: GearRecord, draft: GearDraft): void {
  const changes = compileGearDraft(draft, source);
  for (const activity of changes.activities) {
    const original = source.system.activities[activity._id];
    // Let the installed system supply defaults, including inert module fields. Never feed it source overrides.
    const Model = (globalThis as GearRecord).CONFIG?.DND5E?.activityTypes?.[activity.type]?.documentClass;
    const projected = Model ? new Model(structuredClone(activity)).toObject() : activity;
    compareNative(original, projected, '活动');
  }
  for (const effect of changes.effects) compareNative(source.effects.find((entry: GearRecord) => entry._id === effect._id), effect, '效果');
}

function compareNative(saved: any, rebuilt: any, path: string): void {
  if (saved === rebuilt) return;
  if (saved == null || saved === '') {
    if (rebuilt != null && rebuilt !== '' && rebuilt !== false) unsupported(path);
    return;
  }
  if (Array.isArray(saved)) {
    if (saved.length !== (rebuilt?.length ?? 0)) unsupported(path);
    saved.forEach((value, index) => compareNative(value, rebuilt[index], path + '.' + index));
  } else if (typeof saved === 'object') {
    // Standard Forge item dice default to whole scaling, dormant on activities with scaling disabled.
    if (/^活动\.(?:damage\.parts\.\d+|healing)\.scaling$/u.test(path) && !rebuilt?.mode
      && saved.mode === 'whole' && saved.number === 1 && !saved.formula
      && Object.keys(saved).every(key => ['mode', 'number', 'formula'].includes(key))) return;
    for (const [key, value] of Object.entries(saved)) {
      const field = path + '.' + key;
      if (['活动.img', '活动.sort', '活动.uses.spent', '活动.flags.fvttJsonGenerator.sourceLogicalPath',
        '效果.img', '效果._stats', '效果.sort', '效果.origin', '活动.profiles.0._id', '效果.system.changes.0._id'].includes(field)) continue;
      if (path === '活动' && !Object.hasOwn(rebuilt, key) && !['flags', 'behaviors', 'visibility'].includes(key)) unsupported(field);
      if (path.endsWith('.flags') && field !== '活动.flags.fvttJsonGenerator') unsupported(field);
      if ((field === '效果.tint' && value === '#ffffff') || (field === '效果.showIcon' && value === 1)
        // dnd5e supplies an empty FiltersField on both the effect and its single change.
        || ((field === '效果.system.conditions' || field === '效果.system.changes.0.conditions') && value === '{}')) continue;
      compareNative(value, rebuilt?.[key], field);
    }
  } else if (rebuilt == null && (saved === false || (saved === 0 && path.endsWith('.spent'))
    || (path === '活动.range.units' && saved === 'self')
    || (path === '活动.duration.units' && saved === 'inst')
    || (path === '活动.target.template.units' && saved === 'ft')
    || (path.endsWith('.scaling.number') && saved === 1))) return;
  else if (String(saved) !== String(rebuilt)) unsupported(path);
}
