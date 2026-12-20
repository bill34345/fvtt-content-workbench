import type { ParsedNPC } from '@fvtt-json-generator/parser/mapping';
import type { DamagePart, StructuredActionData } from '@fvtt-json-generator/models/action';
import { sourceAttackDamageModes } from '@fvtt-json-generator/models/source-operations';
import type { GenerationDiagnostic } from './types';
import { mapDamageType } from './actor-text';

const compact = (text: unknown) => String(text ?? '').replace(/\s+/gu, '');
const abilityIds: Record<string,string> = {力量:'str', 敏捷:'dex', 体质:'con', 智力:'int', 感知:'wis', 魅力:'cha'};

// Source-derived. Only an implicit, purely descriptive trait may satisfy a
// parser-supplied activation by retaining the feature without a use button.
function passiveDescription(action: StructuredActionData, item: any): boolean {
  if (action.type !== 'utility' || action.activation?.explicit || action.activation?.condition
    || action.actorResource || action.recharge || action.uses || action.perLongRest || action.spellcastingFeatureKey
    || action.sourceOperations?.length || action.subActions?.length || action.embeddedEffects?.length
    || action.attack || action.attackType || action.damage?.length || action.DC !== undefined || action.healing
    || action.gmTriggeredSave || action.spellUseRecords?.length || item?.effects?.length
    || Object.keys(item?.system?.activities ?? {}).length) return false;
  const body = String(item?.system?.description?.value ?? '').replace(/<[^>]*>/gu, '')
    .replace(/&quot;/gu, '"').replace(/&#39;/gu, "'").replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&amp;/gu, '&');
  return !!compact(action.describe) && compact(body).includes(compact(action.describe));
}

function sameDamage(expected: DamagePart[], actual: any[]): boolean {
  // Compare printed dice and damage types, independent of the generator's
  // choice of a custom formula or a native dice part.
  return expected.length === actual.length && expected.every((part, index) => {
    const value = actual[index];
    const bonus = compact(value?.bonus);
    const formula = value?.custom?.enabled ? value.custom.formula
      : `${value?.number}d${value?.denomination}${bonus && !/^[+-]/u.test(bonus) ? '+' : ''}${bonus}`;
    const types = new Set((part.types?.length ? part.types : [part.type]).map(type => mapDamageType(type) || type.trim().toLowerCase()).filter(Boolean));
    const received = new Set(value?.types ?? []);
    return compact(formula).toLowerCase() === compact(part.formula).toLowerCase()
      && types.size === received.size && [...types].every(type => received.has(type));
  });
}

function isPrimaryActivity(activity: any): boolean {
  const flags = activity?.flags?.fvttJsonGenerator;
  return !flags?.sourceConditionStage && flags?.sourceResourceRole !== 'follow-up'
    && flags?.sourceOperation?.relationship !== 'follow-up'
    && !/\/(?:explicit-save|gm-save)$/u.test(flags?.sourceLogicalPath ?? '');
}

// Schema-derived: dnd5e 6 stores timing on Activities. A follow-up or a
// condition template cannot stand in for the original use of the Item.
export function summarizedActivation(system: Record<string,unknown>): string {
  const legacy = (system.activation as {type?:string} | undefined)?.type;
  if (legacy !== undefined) return String(legacy ?? '');
  const candidates = Object.values<any>(system.activities ?? {}).filter(isPrimaryActivity);
  const primary = candidates.find(activity => activity?.flags?.fvttJsonGenerator?.sourceOperation?.relationship === 'primary');
  return String((primary ?? candidates[0])?.activation?.type ?? '');
}

// Source-derived: lookup by source section/index and operation ID, never by
// translated feature name or by matching a similar attack on another Item.
export function inspectActorProjection(parsed: Pick<ParsedNPC, 'structuredActions'>, actor: any) {
  const diagnostics: GenerationDiagnostic[] = [];
  const passiveActivations = new Map<string,string>();
  // Schema-derived: this is the historical list wrapper, not an 18-skill
  // allowlist. World-defined custom skill keys must survive.
  if (Object.hasOwn(actor?.system?.skills ?? {}, 'value')) diagnostics.push({
    code:'GEN_ACTOR_INVALID_SKILL', severity:'error', stage:'schema', path:'system/skills/value',
    message:'技能列表混入了无效的 value 条目。',
  });
  const items: any[] = Array.isArray(actor?.items) ? actor.items : [];
  for (const [section, actions] of Object.entries(parsed.structuredActions ?? {})) {
    for (const [index, action] of (actions ?? []).entries()) {
      const key = `structuredActions/${section}/${index}/`;
      const path = 'actor/' + key;
      const report = (code: string, field: string, message: string) => diagnostics.push({
        code: 'GEN_ACTOR_' + code, severity:'error', stage:'semantic', path:path + field, message:action.name + '，' + message,
      });
      const itemIndex = items.findIndex(item => {
        const flags = item?.flags?.fvttJsonGenerator;
        return String(flags?.sourceLogicalPath ?? flags?.manualRule?.logicalPath ?? '').startsWith(key)
          || Object.values<any>(item?.system?.activities ?? {}).some(a => String(a?.flags?.fvttJsonGenerator?.sourceLogicalPath ?? '').startsWith(key));
      });
      const item = items[itemIndex];
      if (section === '特性' && passiveDescription(action, item)) {
        passiveActivations.set(path + 'activation', `documents/${itemIndex}/system/description/value`);
        continue;
      }
      if (action.spellcastingFeatureKey) continue; // Cast hydration owns its targets and costs.
      const entries = Object.values<any>(item?.system?.activities ?? {}).filter(a => {
        const flags = a?.flags?.fvttJsonGenerator;
        return !flags?.sourceConditionStage && String(flags?.sourceLogicalPath ?? '').startsWith(key);
      });
      const operations = action.sourceOperations ?? [];
      const modes = operations.length ? sourceAttackDamageModes(action.describe ?? '', operations, action.name) : undefined;
      for (const op of operations) {
        if (modes?.absorbedIds.includes(op.id) || op.id === modes?.attackId) continue;
        const owned = entries.filter(entry => entry.flags.fvttJsonGenerator.sourceOperation?.id === op.id);
        if (!owned.some(a => a.type === op.type || (op.type === 'attack' && a.flags.fvttJsonGenerator.sourceOperation?.role === 'attack-roll'))) {
          report('OPERATION_MISSING', 'sourceOperations/' + op.id, `缺少原文指定的 ${op.name} 操作。`);
        }
      }
      for (const entry of entries) {
        const flags = entry.flags.fvttJsonGenerator;
        const marker = flags.sourceOperation;
        const op = operations.find(o => o.id === marker?.id);
        const child = marker?.relationship === 'follow-up' || flags.sourceResourceRole === 'follow-up'
          || (!marker && flags.sourceLogicalPath !== key + action.name);
        const prefix = marker ? `sourceOperations/${marker.id}/` : '';
        if (child && entry.consumption?.targets?.some((cost:any) => cost.type === 'itemUses' && !cost.target)) {
          report('FOLLOW_UP_CONSUMPTION', prefix + 'uses', '后续操作重复消耗了本项的使用次数。');
        }
        if (!child) {
          if (action.activation && (section !== '特性' || action.activation.explicit)
            && entry.activation?.type !== action.activation.type) {
            report('ACTIVATION_MISMATCH', prefix + 'activation', `激活方式应为 ${action.activation.type}。`);
          }
          const trigger = compact(entry.activation?.condition);
          const wanted = compact(action.activation?.condition);
          if (wanted && !trigger.includes(wanted)) report('TRIGGER_MISMATCH', prefix + 'activation', '来源指定的触发条件丢失或改变。');
          if (entry.type === 'attack' && !wanted && !op?.condition && compact(action.describe) && trigger.includes(compact(action.describe))) {
            report('TRIGGER_BODY', prefix + 'activation', '完整攻击说明被写入了触发条件。');
          }
          const target = action.target;
          if (target && (!op || op.relationship === 'primary')) {
            const actual = entry.target?.affects;
            if (/^\d+$/u.test(String(target.count)) && String(actual?.count) !== String(target.count)) {
              report('TARGET_COUNT_MISMATCH', prefix + 'target/count', `目标数量应为 ${target.count}，实际为${actual?.count || '未指定'}。`);
            }
            if (target.type && actual?.type !== target.type) {
              report('TARGET_TYPE_MISMATCH', prefix + 'target/type', `目标类型应为 ${target.type}，实际为${actual?.type || '未指定'}。`);
            }
          }
        }
        const hit = op?.attack?.toHit ?? action.toHit;
        if (entry.type === 'attack' && hit !== undefined && !modes
          && (op?.attack && !entry.attack?.flat || entry.attack?.flat && compact(entry.attack.bonus) !== String(hit))) {
          report('ATTACK_BONUS_MISMATCH', prefix + 'attack', `固定命中加值应为 ${hit}。`);
        }
        if (entry.type === 'attack' && op?.attack && !modes) {
          const distance = entry.attack?.type?.value === 'melee' ? op.attack.reach ?? op.attack.range : op.attack.range;
          if (distance !== undefined && (entry.range?.units !== 'ft' || compact(entry.range.value) !== String(distance))) {
            report('RANGE_MISMATCH', prefix + 'range', `攻击距离应为 ${distance} 尺。`);
          }
        }
        if (entry.type === 'save' && (op?.save || !marker && action.type === 'save')) {
          const dc = op?.save?.dc ?? action.DC;
          const ability = action.ability;
          const expected = op?.save?.abilities ?? (ability ? [abilityIds[ability] ?? ability] : []);
          const actual = entry.save?.ability ?? [];
          if (dc !== undefined && (op?.save || action.dcSourceKind === 'literal' || !entry.save?.dc?.calculation)
            && (entry.save?.dc?.calculation || compact(entry.save?.dc?.formula) !== String(dc))) {
            report('SAVE_DC_MISMATCH', prefix + 'save/dc', `固定豁免 DC 应为 ${dc}。`);
          }
          if (expected.length && (actual.length !== expected.length || !expected.every(id => actual.includes(id)))) {
            report('SAVE_ABILITY_MISMATCH', prefix + 'save/ability', `豁免属性应为 ${expected.join(' / ')}。`);
          }
        }
        // Dynamic weapons, alternate damage modes and secondary GM rolls
        // have different storage/semantics from a literal roll on one activity.
        if (modes || marker?.role === 'attack-roll' || entry.type === 'attack' && !entry.attack?.flat) continue;
        const damage = op?.damage?.filter(part => (op.type !== 'attack' && op.type !== 'save')
          || !part.condition && part.relationship !== 'conditional' && part.relationship !== 'replacement')
          ?? (!marker && !child && entry.type === action.type && !action.failEffects?.length
            ? action.sourceDamageParts?.filter(part => !part.condition && ['base','additional'].includes(part.relationship)) ?? action.damage
            : undefined);
        if (damage?.length && !sameDamage(damage,entry.damage?.parts ?? [])) {
          report('DAMAGE_MISMATCH', prefix + 'damage', '伤害骰、加值、段数或伤害类型与来源不一致。');
        }
      }
      if (action.recharge && !action.uses && !action.perLongRest) {
        const uses = item?.system?.uses;
        const recovery = uses?.recovery?.[0];
        const primaryEntries = entries.filter(isPrimaryActivity);
        const primaryEntry = primaryEntries.find(entry => entry.flags?.fvttJsonGenerator?.sourceOperation?.relationship === 'primary') ?? primaryEntries[0];
        const costs = primaryEntry?.consumption?.targets ?? [];
        const consumes = costs.length === 1 && costs[0].type === 'itemUses' && !costs[0].target && String(costs[0].value) === '1';
        if (String(uses?.max) !== '1' || uses.recovery?.length !== 1 || recovery?.period !== 'recharge'
          || recovery?.type !== 'recoverAll' || String(recovery.formula) !== String(action.recharge[0])
          || (action.executionMode === 'gm-manual' ? costs.length > 0 : !consumes)) {
          report('RECHARGE_MISMATCH', 'uses', '充能阈值、恢复规则或使用消耗与来源不一致。');
        }
      }
    }
  }
  return {diagnostics, passiveActivations};
}
