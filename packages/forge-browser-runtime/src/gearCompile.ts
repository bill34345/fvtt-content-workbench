import { ActivityGenerator } from '@fvtt-json-generator/generation/activity';
import { applyEffectTargetFields } from '@fvtt-json-generator/generation/actor-target-metadata';
import { createStableDocumentId } from '@fvtt-json-generator/generation/stable-id';
import { SPELL_AREAS, SPELL_DAMAGE_TYPES, SPELL_HEALING_TYPES, SPELL_SAVE_ABILITIES } from '@fvtt-json-generator/models/spell';
import { SOURCE_NATIVE_FAILURE_LABELS } from '@fvtt-json-generator/models/source-rule-facts';
import type { GearActivity, GearChanges, GearDraft, GearEffect, GearRecord, GearResource } from './gearTypes';

const generator = new ActivityGenerator({ fvttVersion: '14' });
const effectKeys = {
  ac: 'system.attributes.ac.bonus',
  saves: 'system.rolls.ability.save.bonus',
  resistance: 'system.traits.dr.value',
  speed: 'system.attributes.movement.speeds.walk',
};
const extraFields: Record<GearActivity['type'], string> = {
  save: 'ability dc onSave damage', attack: 'ability attackType attackBonus damage',
  damage: 'damage', heal: 'healing', utility: '', cast: 'spellUuid level dc',
  summon: 'actorUuid summonCount', forward: 'forwardId',
};

// The plan owns new native fields only. The commit layer separately authorizes
// replacements and merges them into the exact source snapshot that was previewed.
export function compileGearDraft(draft: GearDraft, before?: GearRecord): GearChanges {
  fields(draft, 'basics pool activities effects', '物品草稿');
  if (!Array.isArray(draft.activities) || !Array.isArray(draft.effects)) throw new Error('物品草稿需要活动和效果列表。');
  const base = compileBasics(draft, before);
  const existing = before?.system?.activities ?? {};
  const previousEffects = new Map<string, GearRecord>((before?.effects ?? []).map((effect: GearRecord) => [effect._id, effect]));
  const seen = new Set<string>();
  for (const entry of [...draft.activities, ...draft.effects]) {
    documentId(entry?.id, '活动或效果');
    if (seen.has(entry.id)) throw new Error('活动或效果的标识重复，请移除重复项。');
    seen.add(entry.id);
  }
  const effects = draft.effects.map(effect => compileEffect(effect, previousEffects.get(effect.id)));
  const effectMap = new Map(previousEffects);
  for (const effect of effects) effectMap.set(effect._id, effect);
  const types = new Map<string, string>(Object.entries<GearRecord>(existing).map(([id, activity]) => [id, activity.type]));
  for (const activity of draft.activities) types.set(activity.id, activity.type);
  const shared = draft.pool?.max ?? Number(before?.system?.uses?.max ?? 0);
  const activities = draft.activities.map(activity => compileActivity(activity, existing[activity.id], shared, types, effectMap, before));
  const merged = new Map<string, GearRecord>(Object.entries(existing));
  const requiresAttunement = (before?.system?.attunement ?? base['system.attunement']) === 'required';
  for (const activity of activities) {
    // dnd5e derives requireAttunement from requireMagic. Existing activities may intentionally be mundane.
    if (requiresAttunement && !merged.has(activity._id)) activity.visibility = { requireMagic: true };
    merged.set(activity._id, activity);
  }
  const bound = new Set<string>();
  for (const entry of merged.values()) {
    for (const ref of entry.effects ?? []) if (ref?._id) bound.add(ref._id);
    if (draft.pool && entry.consumption?.targets?.some((cost: GearRecord) =>
      cost.type === 'itemUses' && !cost.target && Number(cost.value) > shared)) {
      throw new Error('共用充能上限低于“' + entry.name + '”的消耗。');
    }
  }
  for (const effect of effects) {
    if (!effect.transfer && !bound.has(effect._id)) throw new Error('请为“' + effect.name + '”选择关联活动，或改为被动效果。');
    if (effect.transfer && bound.has(effect._id)) throw new Error('“' + effect.name + '”已关联活动，不能同时作为被动效果。');
  }
  return { fields: base, activities, effects };
}

export function gearItemName(value: string): string {
  return text(value, '物品名称');
}

function compileBasics({ basics, pool }: GearDraft, before?: GearRecord): GearRecord {
  const result: GearRecord = {};
  if (before && basics !== undefined) throw new Error('编辑已有物品时不能覆盖基础资料。');
  if (!before) {
    if (!basics) throw new Error('新建物品需要基础资料。');
    fields(basics, 'name subtype rarity attunement description weight price img', '基础资料');
    option(basics.subtype, ['wondrous', 'ring', 'wand', 'rod', 'clothing', 'trinket'], '物品类型');
    option(basics.rarity, ['', 'common', 'uncommon', 'rare', 'veryRare', 'legendary', 'artifact'], '稀有度');
    if (typeof basics.attunement !== 'boolean') throw new Error('请选择是否需要同调。');
    if (![basics.weight, basics.price].every(value => Number.isFinite(value) && value >= 0)) throw new Error('价格与重量需要填写非负数字。');
    if (basics.img !== undefined && (typeof basics.img !== 'string' ||
      (basics.img && !/^(?!\/|.*(?:[:\\<>"'?#]|\.\.))[^ \t\r\n][^\r\n]*\.(?:png|jpe?g|webp|svg|gif|avif)$/iu.test(basics.img)))) {
      throw new Error('图标请选择 Foundry 本地图库中的图片路径。');
    }
    Object.assign(result, {
      name: gearItemName(basics.name), type: 'equipment', ...(basics.img ? { img: basics.img } : {}),
      'system.type.value': basics.subtype, 'system.source.rules': '2024',
      'system.rarities': basics.rarity ? [basics.rarity] : [], 'system.attunement': basics.attunement ? 'required' : '',
      'system.properties': ['mgc'], 'system.description.value': html(basics.description),
      'system.weight': { value: basics.weight, units: 'lb' }, 'system.price': { value: basics.price, denomination: 'gp' },
    });
  }
  if (pool !== undefined) {
    const uses = resource(pool, before?.system?.uses?.spent ?? 0, '物品共用充能');
    result['system.uses.max'] = uses.max;
    result['system.uses.recovery'] = uses.recovery;
    if (!before) result['system.uses.spent'] = 0;
  }
  return result;
}

function compileActivity(
  activity: GearActivity, previous: GearRecord | undefined, shared: number,
  types: Map<string, string>, effects: Map<string, GearRecord>, parent?: GearRecord,
): GearRecord {
  const { id, type, activation } = activity;
  const name = text(activity.name, '活动名称');
  option(type, Object.keys(extraFields), name + '的活动类型');
  const forward = type === 'forward';
  fields(activity, 'id name type activation condition description cost uses ownCost effectIds requireMagic '
    + (forward ? '' : 'range target count template duration ') + extraFields[type], name);
  if (previous && previous.type !== type) throw new Error('不能直接更改已有活动类型，请另建活动。');
  if (activity.requireMagic !== undefined && activity.requireMagic !== true) throw new Error('活动只能明确要求魔法生效。');
  option(activation, ['action', 'bonus', 'reaction', 'special'], name + '的激活方式');
  const condition = text(activity.condition ?? '', name + '的触发条件', activation === 'reaction');
  const priorSpent = previous?.uses?.spent ?? 0;
  if (priorSpent && !activity.uses) throw new Error(name + '仍有已消耗次数，不能直接移除独立次数。');
  const uses = activity.uses !== undefined ? resource(activity.uses, priorSpent, name) : { max: '', spent: 0, recovery: [] };
  const common: GearRecord = {
    _id: id, type, name, ...(previous?.img ? { img: previous.img } : {}),
    ...((previous ? previous.visibility?.requireMagic : activity.requireMagic) ? { visibility: { requireMagic: true } } : {}),
    activation: { type: activation, value: activation === 'special' ? null : 1, condition, override: type === 'cast' },
    description: { value: html(activity.description ?? '') },
    consumption: consumption(activity, shared), uses,
  };
  const links = activity.effectIds ?? [];
  if (!Array.isArray(links) || new Set(links).size !== links.length) throw new Error(name + '的效果关联无效或重复。');
  if ((forward || type === 'cast') && links.length) throw new Error(name + '的活动类型不能直接挂接效果。');
  if (forward) {
    // Forward delegates to a sibling; the system omits effects, range, duration and target entirely.
    const target = documentId(activity.forwardId, '转发目标');
    const targetType = types.get(target);
    if (!targetType || !Object.hasOwn(extraFields, targetType) || targetType === 'forward') {
      throw new Error('请选择同一物品中支持的非转发活动。');
    }
    return { ...common, activity: { id: target } };
  }
  if (type !== 'cast') common.effects = links.map(effectId => {
    const effect = effects.get(documentId(effectId, '关联效果'));
    if (!effect || effect.transfer !== false || (effect.type && effect.type !== 'base')) throw new Error(name + '引用了不存在或不能直接关联的效果。');
    return { _id: effectId, ...(type === 'save' ? { onSave: false } : {}) };
  });
  Object.assign(common, shape(activity, previous, parent));
  switch (type) {
    case 'save': {
      option(activity.ability, SPELL_SAVE_ABILITIES, name + '的豁免属性');
      const parts = damageParts(activity.damage ?? []);
      const onSave = activity.onSave ?? (!parts.length ? 'none' : undefined);
      option(onSave, ['none', 'half', 'full'], name + '的豁免成功结果');
      if (!parts.length && onSave !== 'none') throw new Error('无伤害的豁免不能选择成功半伤或全伤。');
      return { ...common, save: { ability: [activity.ability], dc: { calculation: '', formula: String(integer(activity.dc, name + '的 DC')) } },
        damage: { parts, onSave } };
    }
    case 'attack': {
      option(activity.attackType, ['melee', 'ranged'], name + '的攻击类型');
      const flat = activity.attackBonus !== undefined;
      if (flat && activity.ability !== undefined) throw new Error(name + '请选择固定命中或属性命中之一。');
      if (flat) integer(activity.attackBonus, name + '的命中', Number.MIN_SAFE_INTEGER);
      else option(activity.ability, SPELL_SAVE_ABILITIES, name + '的攻击属性');
      return { ...common, attack: { type: { value: activity.attackType, classification: 'weapon' },
        flat, ability: activity.ability ?? '', bonus: flat ? String(activity.attackBonus) : '' },
        damage: { includeBase: false, parts: damageParts(activity.damage ?? []) } };
    }
    case 'damage': {
      const parts = damageParts(activity.damage ?? []);
      if (!parts.length) throw new Error(name + '需要伤害公式。');
      return { ...common, damage: { parts } };
    }
    case 'heal': {
      const part = activity.healing;
      if (!part) throw new Error(name + '需要治疗公式。');
      fields(part, 'formula type', '治疗');
      option(part.type, SPELL_HEALING_TYPES, '治疗类型');
      return { ...common, healing: roll(part) };
    }
    case 'cast': {
      const uuid = referencedDocument(activity.spellUuid, 'Item');
      // Foundry merges nested fields. Explicitly clear a previous fixed level when switching back to the spell default.
      const level = activity.level === undefined ? null : integer(activity.level, '施法环阶', 0, 9);
      const dc = activity.dc !== undefined ? String(integer(activity.dc, '施法 DC')) : '';
      return { ...common, spell: { uuid, level, challenge: { override: Boolean(dc), save: dc, attack: '' } } };
    }
    case 'summon': {
      const uuid = referencedDocument(activity.actorUuid, 'Actor');
      const count = String(integer(activity.summonCount ?? 1, '召唤数量'));
      const profile = previous?.profiles?.find((entry: GearRecord) => entry.uuid === uuid);
      return { ...common, summon: { mode: '', prompt: true },
        profiles: [{ _id: profile?._id ?? createStableDocumentId([id, uuid]), uuid, count }] };
    }
    case 'utility': return common;
  }
}

function shape(activity: GearActivity, previous?: GearRecord, parent?: GearRecord) {
  const { range, duration, template, count } = activity;
  if (range !== undefined) integer(range, '射程', 0);
  if (duration !== undefined) {
    fields(duration, 'value units concentration', '活动持续时间');
    integer(duration.value, '持续时间');
    option(duration.units, ['round', 'minute', 'hour'], '持续时间单位');
    if (duration.concentration !== undefined && typeof duration.concentration !== 'boolean') throw new Error('专注选项无效。');
  }
  if (activity.target !== undefined) option(activity.target, ['self', 'creature', 'object', 'creatureOrObject'], '目标');
  if (count !== undefined) integer(count, '目标数量');
  if (template !== undefined) {
    fields(template, 'type size width height', '模板');
    option(template.type, SPELL_AREAS, '模板形状');
    integer(template.size, '模板尺寸');
    if (template.type === 'line') integer(template.width, '线形宽度');
    else if (template.width !== undefined) throw new Error('只有线形模板需要宽度。');
    if (template.type === 'cylinder') integer(template.height, '柱形高度');
    else if (template.height !== undefined) throw new Error('只有柱形模板需要高度。');
  }
  const cast = activity.type === 'cast';
  // A manual rule has no mechanical target. dnd5e inherits parent fields unless explicitly overridden.
  const manual = activity.type === 'utility' && !!activity.description?.trim() && !duration && !activity.effectIds?.length
    && range === undefined && activity.target === undefined && count === undefined && !template;
  const overrideRange = parent?.type === 'weapon' || parent?.system?.range !== undefined || previous?.range?.override === true;
  const overrideTarget = manual ? parent?.system?.target !== undefined || previous?.target?.override === true
    : cast && Boolean(activity.target || template || count);
  const targetType = manual ? '' : activity.target ?? (activity.type === 'summon' ? 'space' : 'creature');
  return {
    range: { units: range ? 'ft' : 'self', value: range ? String(range) : '', override: (manual || range !== undefined) && (cast || overrideRange) },
    duration: { value: duration ? String(duration.value) : '', units: duration?.units ?? 'inst',
      concentration: duration?.concentration ?? false, override: cast && Boolean(duration) },
    target: { override: overrideTarget, prompt: !manual && (Boolean(template) || targetType !== 'self'),
      affects: { type: targetType, count: String(count ?? (manual || template ? '' : 1)) },
      template: { type: template?.type ?? '', units: 'ft', size: String(template?.size ?? ''),
        width: String(template?.width ?? ''), height: String(template?.height ?? '') } },
  };
}

function resource(value: GearResource, spent: number, label: string) {
  fields(value, 'max period formula', label + '的使用次数');
  const max = integer(value.max, label + '的次数上限');
  if (integer(spent, '已消耗次数', 0) > max) throw new Error(label + '的上限不能低于已消耗次数。');
  option(value.period, ['', 'sr', 'lr', 'day', 'dawn', 'dusk'], label + '的恢复时点');
  const formula = value.formula === undefined || value.formula === '' ? '' : rollFormula(value.formula, false);
  if (!value.period && formula) throw new Error(label + '的回充公式需要恢复时点。');
  return { max: String(max), spent, recovery: value.period ? [{ period: value.period,
    ...(formula ? { type: 'formula', formula } : { type: 'recoverAll' }) }] : [] };
}

function consumption(activity: GearActivity, max: number) {
  const cost = integer(activity.cost ?? 0, '共用消耗', 0);
  const own = integer(activity.ownCost ?? (activity.uses ? 1 : 0), '独立消耗', 0);
  if (cost && (!Number.isSafeInteger(max) || cost > max)) throw new Error(activity.name + '的消耗超过物品共用充能上限或未设置共用充能。');
  if (own > (activity.uses?.max ?? 0)) throw new Error(activity.name + '的消耗超过独立次数上限或未设置独立次数。');
  const targets = [];
  if (cost) targets.push({ type: 'itemUses', target: '', value: String(cost) });
  if (own) targets.push({ type: 'activityUses', target: '', value: String(own) });
  return { targets, spellSlot: false, scaling: { allowed: false, max: '' } };
}

function compileEffect(effect: GearEffect, previous?: GearRecord) {
  fields(effect, 'id name kind value transfer duration', '效果');
  const name = text(effect.name, '效果名称');
  option(effect.kind, [...Object.keys(effectKeys), 'status'], '效果类型');
  if (typeof effect.transfer !== 'boolean') throw new Error('请指定效果是否为被动。');
  if (previous && previous.type !== 'base') throw new Error('此效果不是可编辑的基础效果。');
  const status = effect.kind === 'status';
  if (typeof effect.value !== 'string') throw new Error('效果值应为文字。');
  if (status) option(effect.value, Object.keys(SOURCE_NATIVE_FAILURE_LABELS), '状态');
  else if (effect.kind === 'resistance') option(effect.value, SPELL_DAMAGE_TYPES, '抗性类型');
  else if (!/^[+-]?\d+$/u.test(effect.value) || !Number.isSafeInteger(Number(effect.value))) throw new Error(name + '的效果加值需要整数。');
  const result: GearRecord = {
    _id: effect.id, name, type: 'base', disabled: previous?.disabled ?? false, transfer: effect.transfer,
    ...(previous?.img ? { img: previous.img } : {}), statuses: status ? [effect.value] : [],
    system: { magical: true, changes: effect.kind === 'status' ? [] : [{
      _id: previous?.system?.changes?.[0]?._id,
      // V14 migrates numeric effect deltas to numbers before native preflight returns.
      key: effectKeys[effect.kind], value: effect.kind === 'resistance' ? effect.value : Number(effect.value),
      type: 'add', phase: 'initial', priority: null,
    }] },
  };
  if (effect.duration !== undefined) {
    fields(effect.duration, 'value units', '效果持续时间');
    const { units, value } = effect.duration;
    integer(value, '效果持续时间');
    option(units, ['round', 'minute', 'hour'], '效果持续时间单位');
    result.duration = units === 'round' ? { rounds: value } : { seconds: value * (units === 'hour' ? 3600 : 60) };
  }
  applyEffectTargetFields(result, '14', effect.id);
  return result;
}

function damageParts(parts: NonNullable<GearActivity['damage']>) {
  if (!Array.isArray(parts)) throw new Error('伤害需要逐项填写。');
  return parts.map(part => {
    fields(part, 'formula type', '伤害');
    option(part.type, SPELL_DAMAGE_TYPES, '伤害类型');
    return roll(part);
  });
}

function roll(part: { formula: string; type: string }) {
  return generator.formatDamage({ type: part.type, formula: rollFormula(part.formula, true), scaling: { mode: '', number: 0 } });
}

export function rollFormula(value: string, modifiers: boolean): string {
  if (typeof value !== 'string' || value.length > 256) throw new Error('公式必须是 256 字以内的骰式或整数。');
  const formula = value.toLowerCase().trim().replace(/\s*([+-])\s*/gu, '$1');
  for (const term of formula.split(/[+-]/u)) {
    if (modifiers && /^@(?:mod|prof|abilities\.(?:str|dex|con|int|wis|cha)\.mod)$/u.test(term)) continue;
    const dice = /^([1-9]\d{0,2})d(?:4|6|8|10|12|20|100)$/u.test(term);
    if (!dice && !/^(?:0|[1-9]\d{0,8})$/u.test(term)) throw new Error('公式仅接受数字、常规骰式与支持的加减项。');
  }
  return formula;
}

function referencedDocument(uuid: unknown, kind: 'Actor' | 'Item') {
  if (typeof uuid !== 'string' || !new RegExp('^(?:Compendium\\.[a-zA-Z0-9_-]+\\.[a-zA-Z0-9_-]+\\.)?' + kind + '\\.[A-Za-z0-9]{16}$', 'u').test(uuid)) {
    throw new Error(kind === 'Actor' ? '请选择要召唤的生物。' : '请选择要施放的法术。');
  }
  return uuid;
}

function documentId(value: unknown, field: string) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9]{16}$/u.test(value)) throw new Error(field + '的标识无效。');
  return value;
}

function integer(value: unknown, field: string, min = 1, max = Number.MAX_SAFE_INTEGER) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(field + '需要有效整数。');
  return value;
}

function fields(value: unknown, keys: string, label: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(label + '资料格式无效。');
  }
  const allowed = keys.split(' ');
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key) && (value as GearRecord)[key] !== undefined) throw new Error(label + '不支持字段 ' + key + '。');
  }
}

function option(value: unknown, allowed: readonly string[], field: string) {
  if (typeof value !== 'string' || !allowed.includes(value)) throw new Error(field + '无效，请核对。');
}

function text(value: string, field: string, required = true) {
  if (typeof value !== 'string' || (required && !value.trim())) throw new Error('请填写' + field + '。');
  if (/[<>]|\[\[|@[A-Za-z][\w.]*\[|[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)) throw new Error(field + '仅允许纯文本，不接受 HTML、命令、内联掷骰或链接。');
  return value.trim();
}

function html(value: string) {
  const plain = text(value, '说明', false);
  return plain ? '<p>' + plain.replaceAll('&', '&amp;').replace(/\r?\n/gu, '<br>') + '</p>' : '';
}
