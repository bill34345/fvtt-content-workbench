import {
  CREATURE_BLUEPRINT_FAILURE_LABELS, type CreatureBlueprintComponent,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import {
  gearId, type GearActivity, type GearDraft, type GearEffect, type GearResource,
} from '@fvtt-json-generator/forge-browser-runtime/gear';
import { decodeAbilityGroup } from './creatureAbilityData';
import { checkTemplate } from './gearLibrary';

const label = '跨模式能力';
const toCreaturePeriod = { sr: 'shortRest', lr: 'longRest', day: 'day', dawn: 'dawn' } as const;
const toItemPeriod = { shortRest: 'sr', longRest: 'lr', day: 'day', dawn: 'dawn' } as const;
const blueprintHints: Record<string, string> = {
  'damage.formula': '伤害公式需为一组骰子和可选的固定加减值，例如 2d6+3。骰子数量和加减值绝对值均不能超过 100。',
  'damage.type': '蓝图不支持这种伤害类型。',
  'template.size': '范围尺寸须为 1 至 1000 尺。',
  hitBonus: '固定命中加值须为 −30 至 30。',
  dc: '豁免 DC 须为 1 至 40。',
  name: '名称必须是单行文字，不能包含句点后跟空格。',
  trigger: '反应触发条件必须是单行文字。',
};

export function gearToCreature(draft: GearDraft): CreatureBlueprintComponent[] {
  checkTemplate({ id: gearId(), name: label, draft });
  const consumers = draft.activities.filter(a => a.cost);
  if (consumers.length > 1) throw new Error('多个活动共用充能，拆为生物独立次数会改变可用次数。');
  if (draft.pool && !consumers.length) throw new Error('共用充能没有对应的消耗活动，无法转为生物次数。');
  if (draft.effects.some(effect => effect.transfer)) throw new Error('物品的被动效果无法转为生物蓝图中的文字特性。');
  const effects = new Map(draft.effects.map(effect => [effect.id, effect]));
  const components = draft.activities.map(activity => toComponent(activity, draft.pool, effects));
  try {
    return decodeAbilityGroup(components, label, '');
  } catch (error) {
    const match = error instanceof TypeError && /^blueprint\.components\[(\d+)\]\.([\w.]+)/u.exec(error.message);
    if (!match) throw error;
    const reason = blueprintHints[match[2]!] ?? error.message;
    throw new Error('“' + draft.activities[Number(match[1])]!.name + '”无法转为生物能力：' + reason, { cause: error });
  }
}

function toComponent(a: GearActivity, pool: GearResource | undefined, effects: Map<string, GearEffect>) {
  const fail = (reason: string): never => { throw new Error('“' + a.name + '”无法转为生物能力：' + reason); };
  if (a.type !== 'utility' && a.type !== 'save' && a.type !== 'attack') {
    return fail('只支持攻击、豁免与文字型通用动作，不能转换治疗、伤害、施法、召唤或联动。');
  }
  if (a.requireMagic) return fail('蓝图无法保留物品的魔法生效或同调限制。');
  if (a.activation === 'special') return fail('无法保留特殊使用时机。');
  if (a.condition?.trim() && a.activation !== 'reaction') return fail('只有反应可保留触发条件。');
  if (a.template && (a.type !== 'save' || !['sphere', 'cone', 'cube'].includes(a.template.type))) {
    return fail('范围模板仅支持球形、锥形或立方体的豁免。');
  }
  if (a.duration) return fail('无法保留活动持续时间或专注要求。');
  if (a.cost && (!pool || a.cost !== 1 || a.uses)) return fail('需要一个完整的共用池，每次仅消耗 1 发且不能同时有独立次数。');
  if (a.uses && (a.ownCost ?? 1) !== 1) return fail('生物每次必须消耗 1 次独立次数。');
  const resource = a.cost ? pool : a.uses;
  let uses;
  if (resource) {
    if (!resource.period || resource.period === 'dusk' || resource.formula) {
      return fail('只能在每日、黎明、短休或长休恢复全部次数。');
    }
    uses = { max: resource.max, period: toCreaturePeriod[resource.period] };
  }
  const common = {
    name: a.name.trim(), activation: a.activation,
    ...(a.activation === 'reaction' && { trigger: a.condition }),
    ...(uses && { uses }),
  };
  const links = a.effectIds ?? [];
  if (links.length && a.type !== 'save') return fail('仅豁免可携带关联的失败状态。');
  if (a.type === 'utility') {
    if (a.range !== undefined || a.target || a.count) return fail('文字型通用动作无法保留指定的射程、目标或数量。');
    if (!a.description?.trim()) return fail('通用动作需要规则说明。');
    return { ...common, type: 'utility', description: a.description };
  }
  if (a.description?.trim()) return fail('蓝图会自动生成攻击和豁免说明，无法保留额外的规则正文。');
  if (a.target && a.target !== 'creature') return fail('仅能保留生物目标。');
  if (a.template ? a.count !== undefined : (a.count ?? 1) !== 1) return fail('蓝图仅支持单一生物，或范围内所有生物。');
  if (a.range === undefined || a.range > 1000 || (!a.template && a.range === 0)) {
    return fail('请填写 1 至 1000 尺的明确射程或触及，范围豁免可填 0 表示从自身发出。');
  }
  if (a.damage?.length !== 1) return fail('请提供且仅提供一段伤害。');
  const part = a.damage[0]!;
  const formula = part.formula.toLowerCase().replace(/\s/gu, '');
  if (formula.includes('@')) return fail('无法保留依赖角色属性的伤害公式。');
  const roll = { ...common, range: a.range, damage: { formula, type: part.type } };
  if (a.type === 'attack') {
    if (a.attackBonus === undefined) return fail('蓝图需要固定命中加值，无法沿用物品持有者的属性。');
    return { ...roll, type: 'attack', mode: a.attackType, hitBonus: a.attackBonus };
  }
  const effect = links.length ? effects.get(links[0]!) : undefined;
  if (links.length && (!effect || links.length !== 1 || effect.kind !== 'status' || effect.duration)) {
    return fail('仅能保留一个无时限的豁免失败状态，不能拆分共享效果。');
  }
  // A blueprint creates a separate embedded effect for each saving throw.
  if (effect) effects.delete(effect.id);
  return { ...roll, type: 'save', ability: a.ability, dc: a.dc, success: a.onSave,
    ...(a.template && { template: { type: a.template.type, size: a.template.size } }),
    ...(effect && { failureStatus: effect.value }) };
}

export function creatureToGear(components: CreatureBlueprintComponent[]): GearDraft {
  const draft: GearDraft = { activities: [], effects: [] };
  for (const component of decodeAbilityGroup(components, label, '')) {
    const { name, type } = component;
    if (type === 'trait') throw new Error('“' + name + '”是生物被动特性，无法等价转换为物品活动。');
    if (component.recharge) throw new Error('“' + name + '”依赖掷骰充能，物品活动无法保留这种恢复方式。');
    const activity: GearActivity = { id: gearId(), type, name, activation: component.activation ?? 'action' };
    if (component.trigger) activity.condition = component.trigger;
    if (component.uses) {
      activity.uses = { max: component.uses.max, period: toItemPeriod[component.uses.period] };
      activity.ownCost = 1;
    }
    if (type === 'utility') activity.description = component.description;
    else {
      activity.range = component.range;
      activity.target = 'creature';
      if (type === 'save' && component.template) activity.template = { ...component.template };
      else activity.count = 1;
      activity.damage = [{ ...component.damage }];
      if (type === 'attack') {
        activity.attackType = component.mode;
        activity.attackBonus = component.hitBonus;
      } else {
        activity.ability = component.ability;
        activity.dc = component.dc;
        activity.onSave = component.success;
        if (component.failureStatus) {
          const value = component.failureStatus;
          const id = gearId();
          draft.effects.push({ id, name: CREATURE_BLUEPRINT_FAILURE_LABELS[value], kind: 'status', value, transfer: false });
          activity.effectIds = [id];
        }
      }
    }
    draft.activities.push(activity);
  }
  checkTemplate({ id: gearId(), name: label, draft });
  return draft;
}
