import {
  describeCreatureBlueprintComponent, type CreatureBlueprintComponent,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { decodeAbilityGroup } from './creatureAbilityData';
import { assertSafeTemplateData } from './gearLibrary';

type Entry = { id: string; name: string; component?: CreatureBlueprintComponent; reason?: string };
class Unsupported extends Error {}
function requireRule(valid: unknown, reason: string): asserts valid {
  if (!valid) throw new Unsupported(reason);
}

/** Read source data only. Never transfer an embedded document or its flags to the destination. */
export function npcAbilities(actor: GearRecord): Entry[] {
  if (actor?.type !== 'npc' || !Array.isArray(actor.items)) return [];
  const ids = new Set<string>();
  const entries: Entry[] = [];
  for (const item of actor.items) {
    const id = item?._id;
    if (!id || typeof id !== 'string' || ids.has(id)) continue;
    ids.add(id);
    let name = '未命名能力';
    try {
      assertSafeTemplateData({ name: item.name });
      if (typeof item.name === 'string' && item.name.trim()) name = item.name;
      const raw = readComponent(actor, item);
      const [component] = decodeAbilityGroup([raw], name, '');
      requireRule(component, '没有可提取的能力。');
      checkDescription(item, component);
      entries.push({ id, name, component });
    } catch (error) {
      // Schema failures may include source text. Display only locally authored diagnostics.
      entries.push({ id, name, reason: error instanceof Unsupported ? error.message : '规则包含不支持的字段、格式或敏感内容。' });
    }
  }
  return entries;
}

function readComponent(actor: GearRecord, item: GearRecord): GearRecord {
  const { name, system } = item;
  requireRule(item.type === 'feat' || (item.type === 'weapon' && system?.type?.value === 'natural'), '只支持特性和天生攻击。');
  requireRule(!system.requirements && !system.properties?.length && !system.attunement && !system.magicalBonus
    && !system.prerequisites?.items?.length && !system.description?.chat, '含有额外要求、属性或聊天说明。');
  checkFlags(item.flags, ['literalMechanics', 'manualRule', 'effectHints', 'rules', 'sourceLogicalPath']);
  requireRule(!Object.keys(item.flags?.fvttJsonGenerator?.effectHints ?? {}).length, '包含额外效果提示。');
  const activities = Object.entries<GearRecord>(system.activities ?? {});
  const rules = item.flags?.fvttJsonGenerator?.rules;
  if (rules !== undefined) {
    const activity = activities[0]?.[1];
    requireRule(activities.length === 1 && activity?.type === 'save' && activity.damage?.onSave === 'half'
      && rules?.halfDamageOnSave === true && Object.keys(rules).length === 1,
      '附加规则与豁免结果不一致，或含有无法独立复制的条件。');
  }
  if (!activities.length && item.type === 'feat') {
    requireRule(!item.effects?.length && !system.uses?.max && !system.uses?.recovery?.length, '无活动的特性带有额外消耗或效果。');
    return { type: 'trait', name, description: plain(system.description?.value) };
  }
  requireRule(activities.length === 1, '只支持单一活动，不能拆分多个关联活动。');
  const [id, activity] = activities[0]!;
  const { type, activation, target, range, damage } = activity;
  requireRule(id === activity._id && (!activity.name || activity.name === name), '活动身份或名称与原项不一致。');
  requireRule(['attack', 'save', 'utility'].includes(type) && (item.type === 'feat' || type === 'attack'),
    '只支持攻击、豁免、通用动作或被动特性。');
  checkFlags(activity.flags, ['sourceLogicalPath']);
  checkDefaults(activity);
  requireRule(activation?.value == null || activation.value === 1, '不支持多段使用时机。');
  const timing = readTiming(system, activity);
  const status = failureStatus(item, activity);
  const template = target?.template;
  requireRule(!target?.affects?.choice && !target?.affects?.special && !range?.special, '包含额外目标或射程条件。');
  if (type === 'utility') {
    requireRule(!template?.type && !target?.affects?.count && !target?.affects?.type && !range?.value
      && (!range?.units || range.units === 'self') && !activity.roll?.name && !activity.roll?.prompt,
      '通用动作含有无法保留的范围、目标或掷骰。');
    const description = plain(system.description?.value);
    if (!activation?.type) {
      requireRule(!Object.keys(timing).length, '被动特性不能带有独立次数。');
      return { type: 'trait', name, description };
    }
    return { type, name, description, ...timing };
  }
  const atSelf = type === 'save' && template?.type && range?.units === 'self' && !range?.value;
  requireRule(activation?.type && target?.prompt !== false && (range?.units === 'ft' || atSelf) && target?.affects?.type === 'creature'
    && (template?.type ? !target.affects.count : Number(target.affects.count) === 1),
    '只支持以尺计的明确射程和生物目标。');
  const base = { type, name, range: atSelf ? 0 : integer(range.value), ...timing };
  if (type === 'attack') {
    requireRule(!template?.type && activity.attack?.type?.classification === 'weapon'
      && !system.range?.long && !activity.attack.critical?.threshold && !damage?.critical?.bonus, '攻击类型、射程或重击规则无法完整保留。');
    return { ...base, ...readAttack(actor, item, activity) };
  }
  const save = activity.save;
  requireRule(!save?.dc?.calculation && !save?.bonus && save?.visible !== false && save?.ability?.length === 1,
    '只支持公开、单一属性且无额外加值的固定豁免 DC。');
  requireRule(damage?.parts?.length === 1, '只支持单段伤害。');
  requireRule(!template?.type || (['sphere', 'cone', 'cube'].includes(template.type) && template.units === 'ft'
    && !template.width && !template.height && !template.contiguous && !template.stationary && (!template.count || Number(template.count) === 1)),
    '无法完整保留这个范围模板。');
  return { ...base, dc: integer(save.dc.formula), ability: save.ability[0], damage: readDamage(damage.parts[0]),
    success: damage.onSave, ...(status && { failureStatus: status }),
    ...(template?.type && { template: { type: template.type, size: integer(template.size) } }) };
}

function readTiming(system: GearRecord, activity: GearRecord): GearRecord {
  const { type, condition } = activity.activation ?? {};
  requireRule(!condition || type === 'reaction', '仅反应支持触发条件。');
  const timing: GearRecord = { ...(type && { activation: type }), ...(condition && { trigger: condition }) };
  const targets = activity.consumption?.targets ?? [];
  const recovery = system.uses?.recovery ?? [];
  if (!targets.length && !system.uses?.max && !recovery.length) return timing;
  const [cost] = targets;
  requireRule(targets.length === 1 && cost.type === 'itemUses' && !cost.target && String(cost.value) === '1'
    && !cost.scaling?.mode && recovery.length === 1 && recovery[0].type === 'recoverAll', '次数、消耗或恢复规则无法完整保留。');
  const max = integer(system.uses.max);
  const { period, formula } = recovery[0];
  if (period === 'recharge') {
    requireRule(max === 1, '掷骰充能只能恢复一次使用。');
    timing.recharge = integer(formula);
  } else {
    const periods: Record<string, string> = { sr: 'shortRest', lr: 'longRest', dawn: 'dawn', day: 'day' };
    requireRule(Object.hasOwn(periods, period) && !formula, '恢复时点或自定义恢复量不受支持。');
    timing.uses = { max, period: periods[period] };
  }
  return timing;
}

function failureStatus(item: GearRecord, activity: GearRecord): string | undefined {
  const effects = item.effects ?? [], links = activity.effects ?? [];
  if (!effects.length && !links.length) return;
  const [effect] = effects, [link] = links;
  requireRule(activity.type === 'save' && effects.length === 1 && links.length === 1 && effect._id === link._id
    && !link.uuid && !link.onSave && !link.level?.min && !link.level?.max && effect.type === 'base'
    && !effect.disabled && effect.transfer === false && !effect.origin && effect.statuses?.length === 1
    && !effect.system?.changes?.length && (!effect.system?.conditions || effect.system.conditions === '{}')
    && !effect.system?.rider?.statuses?.length && !effect.system?.magical
    && effect.duration?.value == null && !effect.duration?.expiry && !effect.duration?.expired && !effect.start,
    '只支持单个无时限、仅豁免失败时施加的状态。');
  checkFlags(effect.flags, ['sourceDerivedEmbeddedEffect', 'sourceDuration', 'conditionLifecycle']);
  const rule = effect.flags?.fvttJsonGenerator?.conditionLifecycle;
  requireRule(!rule || (rule.mode === 'native' && !rule.conditions?.length), '效果还有额外解除或持续条件。');
  return effect.statuses[0];
}

function integer(value: unknown): number {
  requireRule(/^[+-]?\d+$/u.test(String(value)) && Number.isSafeInteger(Number(value)), '不支持动态公式或空白数值。');
  return Number(value);
}

function readDamage(part: GearRecord, modifier?: number): GearRecord {
  requireRule(part?.types?.length === 1 && !part.modifiers?.length && !part.scaling?.formula
    && (!part.scaling?.mode || (part.scaling.mode === 'whole' && part.scaling.number === 1)), '额外伤害类型、加值或成长规则无法保留。');
  if (part.custom?.enabled) {
    requireRule(modifier == null && !part.number && !part.denomination && !part.bonus, '自定义伤害存在额外修正。');
    return { type: part.types[0], formula: part.custom.formula };
  }
  requireRule(modifier == null || !part.bonus || part.bonus === '@mod', '攻击伤害存在其他动态加值。');
  const bonus = modifier ?? (part.bonus ? integer(part.bonus) : 0);
  return { type: part.types[0], formula: integer(part.number) + 'd' + integer(part.denomination)
    + (bonus > 0 ? '+' + bonus : bonus || '') };
}

function readAttack(actor: GearRecord, item: GearRecord, activity: GearRecord): GearRecord {
  const { attack, damage } = activity;
  const mode = attack.type.value, base = item.system.damage?.base;
  const hasBase = damage?.includeBase && (base?.number || base?.custom?.enabled || base?.bonus);
  const part = hasBase ? base : damage?.parts?.[0];
  const itemRange = mode === 'melee' ? item.system.range?.reach : item.system.range?.value;
  requireRule(!itemRange || integer(itemRange) === integer(activity.range.value), '物品和活动的射程不一致。');
  requireRule(part && damage.parts?.length === (hasBase ? 0 : 1), '不支持复合攻击伤害。');
  if (attack.flat) {
    requireRule(!hasBase, '固定命中的基础伤害可能包含额外修正。');
    return { mode, hitBonus: integer(attack.bonus), damage: readDamage(part) };
  }
  // Forge can lower a fixed attack into an equivalent proficiency + ability attack.
  // Accept that projection only if its current numbers still reproduce the exact authored rule below.
  const score = actor.system?.abilities?.[attack.ability]?.value;
  const cr = actor.system?.details?.cr;
  requireRule(activity.flags?.fvttJsonGenerator?.sourceLogicalPath?.startsWith('structuredActions/')
    && !attack.bonus && (hasBase || part.bonus === '@mod') && Number.isSafeInteger(score) && Number.isFinite(cr)
    && (item.system.proficient == null || item.system.proficient === 1 || item.system.proficient === true)
    && !actor.effects?.some((e: GearRecord) => !e.disabled),
    '动态命中或属性加值不能直接移植。');
  const modifier = Math.floor((score - 10) / 2);
  return { mode, hitBonus: Math.max(2, 1 + Math.ceil(cr / 4)) + modifier, damage: readDamage(part, modifier) };
}

// Modules add defaults to all activities. Only accept extension fields matching a fresh native model.
const activityKeys = new Set(['_id', 'type', 'name', 'img', 'sort', 'flags', 'description', 'activation',
  'consumption', 'range', 'target', 'uses', 'duration', 'effects', 'visibility', 'attack', 'save', 'damage', 'roll']);
function checkDefaults(activity: GearRecord) {
  const { duration, visibility, uses } = activity;
  requireRule(!duration?.concentration && !duration?.value && (!duration?.units || duration.units === 'inst')
    && !duration?.expiry && !visibility?.requireMagic && !visibility?.requireAttunement
    && !visibility?.requireIdentification && !visibility?.level?.min && !visibility?.level?.max
    && !uses?.max && !uses?.recovery?.length && !activity.consumption?.scaling?.allowed,
    '活动包含独立资源、持续时间或使用限制。');
  requireRule(!(activity.type !== 'attack' && activity.attack) && !(activity.type !== 'save' && activity.save)
    && !(activity.type === 'utility' && activity.damage) && !activity.roll?.formula,
    '含有额外检定或伤害规则。');
  const extra = Object.keys(activity).filter(key => !activityKeys.has(key));
  if (!extra.length) return;
  const Model = (globalThis as GearRecord).CONFIG?.DND5E?.activityTypes?.[activity.type]?.documentClass;
  const defaults = Model ? new Model({ type: activity.type, _id: activity._id }).toObject() : {};
  for (const key of extra) {
    const value = activity[key];
    if (value == null || value === false || value === '' || (Array.isArray(value) && !value.length)) continue;
    requireRule(Object.hasOwn(defaults, key) && JSON.stringify(value) === JSON.stringify(defaults[key]),
      '含有额外自动化、脚本或模块配置。');
  }
}

function checkFlags(flags: GearRecord | undefined, allowed: string[]) {
  for (const [scope, data] of Object.entries<GearRecord>(flags ?? {})) {
    if (scope === 'tidy5e-sheet' && Object.keys(data).every(key => key === 'section' || key === 'actionSection')) continue;
    requireRule(scope === 'fvttJsonGenerator' && Object.keys(data).every(key => allowed.includes(key)),
      '含有无法独立复制的模块配置。');
  }
}

function checkDescription(item: GearRecord, component: CreatureBlueprintComponent) {
  const rule = describeCreatureBlueprintComponent(component);
  const activity = Object.values<GearRecord>(item.system.activities ?? {})[0];
  const mechanic = item.flags?.fvttJsonGenerator?.manualRule;
  const texts = [item.system.description?.value, activity?.description?.value, activity?.description?.chatFlavor,
    item.effects?.[0]?.description, mechanic?.sourceText, mechanic?.nativeRuleText, mechanic?.manualRemainder];
  const verified = texts.filter(Boolean).map(t => plain(t));
  requireRule(verified.every(text => text === rule || (mechanic?.mode === 'native-with-gm' &&
    /^本项已配置：[^\n]+。其余目标资格、条件和后续特殊规则由 GM 按完整正文处理；程序不自动结算这些规则。\n/u.test(text)
    && text.slice(text.indexOf('\n') + 1) === rule)), '原文与可复用规则不一致，可能存在额外条件。');
  if (component.type === 'attack' && !activity?.attack?.flat) {
    requireRule(verified.includes(rule), '无法核对动态攻击的原始数值。');
  }
}

function plain(value: string): string {
  const text = value.replace(/<\/p>\s*<p>|<br\s*\/?>/giu, '\n').replace(/<\/?(?:p|ul|li|strong|b|em|i)>/giu, '');
  requireRule(!/[<>]/u.test(text), '无法保留复杂富文本或脚本。');
  return text.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#39;', "'")
    .replaceAll('&quot;', '"').replaceAll('&amp;', '&').trim();
}
