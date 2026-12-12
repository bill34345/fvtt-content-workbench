import type { ActionData, ActionTarget, StructuredActionData } from '@fvtt-json-generator/models/action';
import {nativeAreaShape} from '@fvtt-json-generator/models/source-operations';
import { ActivityGenerator } from './activity';
import { extractExplicitlyInflictedStatuses, statusIconPath, simpleConditionDuration } from './actor-effects';
import {conditionActivityTargets,officialConditionStatuses,configureOfficialConditionEffect,officialCondition} from './actor-effects';
import { buildConditionTemplateFlag, conditionParamsForText, isGeneratedConditionId } from './actor-effects';
import { projectedConditionStatusId } from '@fvtt-json-generator/contracts/conditions';
import { buildBleedingFlag, extractBleedingSpec } from './bleeding';
import { createStableDocumentId } from './stableId';
import { conditionalAttackSaveTrigger, deriveExplicitSaveOutcome } from './save-outcome';
import {formatLiteralHtml} from './actor-text';

type GeneratedActionData = ActionData & {
  legendaryCost?: number;
  usesPerLongRest?: number;
  requiresConcentration?: boolean;
  targetCondition?: string;
};

/**
 * Create daily uses structure.
 */
export function createDailyUses(value: number): Record<string, unknown> {
  return {
    spent: 0,
    value,
    max: value,
    per: 'day',
    recovery: [{ period: 'day', type: 'recoverAll' }],
  };
}

/**
 * Resolve activation cost for an item.
 */
export function resolveItemActivationCost(
  activationType: 'action' | 'bonus' | 'reaction' | 'legendary' | 'lair' | '' | 'special',
  legendaryCost?: number,
): number | null {
  if (!activationType || activationType === 'special') {
    return null;
  }
  return legendaryCost ?? 1;
}

/**
 * Build item range from action data.
 */
export function buildItemRange(action: GeneratedActionData): Record<string, number | string | null> {
  if (!action.attack && action.activity?.range) return {
    value: parseNumericDistance(String(action.activity.range.value)), long: null, reach: null, units: action.activity.range.units,
  };
  if (action.attack?.type === 'mwak') {
    return {
      value: null,
      long: null,
      reach: parseNumericDistance(action.attack.reach ?? action.attack.range) ?? 5,
      units: 'ft',
    };
  }

  const [value, long] = parseAttackRange(action.attack?.range);
  return {
    value,
    long,
    reach: null,
    units: 'ft',
  };
}

/**
 * Parse numeric distance from string.
 */
function parseNumericDistance(value: string | undefined): number | null {
  const match = value?.match(/(\d+)/);
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
}

/**
 * Parse attack range.
 */
function parseAttackRange(range: string | undefined): [number | null, number | null] {
  const match = range?.match(/(\d+)(?:\s*\/\s*(\d+))?/);
  if (!match?.[1]) {
    return [null, null];
  }
  return [Number.parseInt(match[1], 10), match[2] ? Number.parseInt(match[2], 10) : null];
}

/**
 * Map trigger type string to activity trigger type.
 */
export function mapTriggerType(trigger: string): string {
  const map: Record<string, string> = {
    '命中后': 'hit',
    '失败': 'saveFailure',
    '成功': 'saveSuccess',
    '低值': 'damageThreshold',
    '降至0': 'reduceHP',
    '濒血': 'halfHP',
    'special': 'special',
  };
  return map[trigger] || 'special';
}

/**
 * Resolve display section based on activation type.
 */
export function resolveDisplaySection(
  activationType: 'action' | 'bonus' | 'reaction' | 'legendary' | 'lair' | '' | 'special',
  isPassive: boolean,
  route: 'chinese' | 'english' = 'chinese',
): string {
  const localized = route === 'chinese';
  if (isPassive || activationType === '' || activationType === 'special') {
    return localized ? '特性' : 'Traits';
  }
  if (activationType === 'bonus') {
    return localized ? '附赠动作' : 'Bonus Actions';
  }
  if (activationType === 'reaction') {
    return localized ? '反应' : 'Reactions';
  }
  if (activationType === 'lair') {
    return localized ? '巢穴效应' : 'Regional Effects';
  }
  return localized ? '动作' : 'Actions';
}

/**
 * Resolve display section for fixed activation types.
 */
export function resolveDisplaySectionFixed(
  activationType: 'action' | 'bonus' | 'reaction' | 'legendary' | 'lair' | '' | 'special',
  isPassive: boolean,
  route: 'chinese' | 'english' = 'chinese',
): string {
  if (activationType === 'legendary') {
    return 'Legendary Actions';
  }
  return resolveDisplaySection(activationType, isPassive, route);
}

/**
 * Build item section flags.
 */
export function buildItemSectionFlags(
  activationType: 'action' | 'bonus' | 'reaction' | 'legendary' | 'lair' | '' | 'special',
  isPassive: boolean,
  route: 'chinese' | 'english' = 'chinese',
  sectionOverride?: string,
): Record<string, any> {
  const section = sectionOverride ?? resolveDisplaySectionFixed(activationType, isPassive, route);
  return {
    'tidy5e-sheet': {
      section,
      actionSection: section,
    },
    fvttJsonGenerator: {
      effectHints: {},
    },
  };
}

/**
 * Convert structured action to activity data.
 */
export function structuredActionToActivityData(action: StructuredActionData): any {
  const base: any = {
    name: action.name,
    englishName: action.englishName,
    type: action.type,
    desc: action.describe || '',
    ...(action.sourceDamageParts ? { sourceDamageParts: action.sourceDamageParts } : {}),
    ...(action.sourceRuleFacts ? { sourceRuleFacts: action.sourceRuleFacts } : {}),
    ...(action.weaponConfiguration ? { weaponConfiguration: action.weaponConfiguration } : {}),
    ...(action.nativeMastery ? { nativeMastery: action.nativeMastery } : {}),
  };
  if(action.type!=='attack'&&action.range&&/^\d+\s*(?:尺|ft\.?)?$/iu.test(action.range.trim()))
    base.activity={range:{value:Number(action.range.match(/\d+/u)![0]),units:'ft'}};
  if (action.type === 'save' && action.aoe && action.range === '自身') {
    base.activity = { range: { value: '', units: 'self' } };
  }
  if(action.targetSpecial)base.activity={...base.activity,targetSpecial:action.targetSpecial};

  if (action.type === 'attack' && action.attackType) {
    base.attack = { type: action.attackType };
    if (action.toHit !== undefined) base.attack.damage = [];
    if (action.damage && action.damage.length > 0) {
      base.attack.damage = action.damage.map(d => ({ formula: d.formula, type: d.type, types: d.types }));
    }
    if (action.toHit !== undefined) {
      base.attack.toHit = action.toHit;
    }
    if (action.range) base.attack.range = action.range;
  }

  // Save and damage-only actions carry their damage on the activity root.
  // Attack damage remains under base.attack for the native weapon path above.
  if (action.type !== 'attack' && action.damage && action.damage.length > 0) {
    base.damage = action.damage.map(d => ({ formula: d.formula, type: d.type, types: d.types }));
  }
  if (action.type === 'heal' && action.healing) {
    base.healing = { ...action.healing };
  }

  if ((action.type === 'save' || action.DC) && action.DC && action.ability) {
    base.save = {
      dc: action.DC,
      ability: action.ability,
      outcome: action.saveOutcome??deriveExplicitSaveOutcome(action as unknown as Record<string, any>),
    };
    if (action.dcSourceAbility) base.save.dcSourceAbility = action.dcSourceAbility;
    if (action.dcSourceKind) base.save.dcSourceKind = action.dcSourceKind;
    const saveCondition = action.saveCondition ?? conditionalAttackSaveTrigger(action);
    if (saveCondition) base.save.condition = saveCondition;
    if (action.aoe) {
      base.save.dc = action.DC;
      const shape=nativeAreaShape(action.aoe.shape,action.aoe.range,action.nativeRuleText??action.describe??'');
      base.aoe = { type: shape, template: { distance: action.aoe.range, type: shape } };
    }
  }

  if (action.target) {
    base.targetAffected = mapStructuredTarget(action.target);
  }

  if (action.failEffects && action.failEffects.length > 0) {
    const failEffect = action.failEffects[0];
    if (failEffect?.formula) {
      base.damage = base.damage || [];
      base.damage.push({ formula: failEffect.formula, type: failEffect.type || 'damage' });
    }
    if (failEffect?.state) {
      base.saveFailure = failEffect.state;
    }
  }

  return base;
}

function mapStructuredTarget(target: ActionTarget): NonNullable<ActionData['targetAffected']> {
  const rawCount = typeof target.count === 'string' ? target.count.trim() : '';
  const isNumericString = /^\d+$/u.test(rawCount);
  const count = target.count === 'all'
    ? ''
    : typeof target.count === 'number'
      ? target.count
      : isNumericString
        ? Number(rawCount)
        : '';
  const restriction = rawCount && rawCount !== 'all' && !isNumericString ? rawCount : '';
  const special = [restriction, target.special?.trim()].filter(Boolean).join('；');
  return {
    count,
    type: target.type,
    ...(special ? { special } : {}),
  };
}

/**
 * Attach sub-activities to item.
 */
export function attachSubActivities(
  item: any,
  subActions: StructuredActionData['subActions'],
  activityGenerator: ActivityGenerator,
): void {
  if (!subActions || !subActions.length) return;
  const activities = item?.system?.activities;
  if (!activities) return;

  const mainActivityKey = Object.keys(activities)[0];
  if (!mainActivityKey) return;

  const mainActivity = activities[mainActivityKey];
  if (!mainActivity) return;

  for (const [index, sub] of subActions.entries()) {
    const subData = {
      ...structuredActionToActivityData(sub as StructuredActionData),
      logicalPath: `subActions/${index}/${sub.name}`,
    };
    const subActivity = activityGenerator.generate(subData);
    const subKey = Object.keys(subActivity)[0];
    if (subKey && subActivity[subKey]) {
      ActivityGenerator.mergeUnique(activities, subActivity);
      for(const activity of Object.values(subActivity) as any[]){
        activity.name=sub.name;
        activity.description={chatFlavor:formatLiteralHtml(sub.describe??'')};
        activity.activation={type:'special',value:null,override:true,condition:[sub.trigger,sub.describe].filter(Boolean).join('\n')};
        activity.consumption={targets:[],spellSlot:false,scaling:{allowed:false,max:''}};
        activity.flags??={};activity.flags.fvttJsonGenerator??={};
        activity.flags.fvttJsonGenerator.sourceResourceRole='follow-up';
      }
      if (sub.trigger) {
        activities[subKey].trigger = { type: mapTriggerType(sub.trigger) };
      }
      if (sub.threshold !== undefined) {
        activities[subKey].damageThreshold = sub.threshold;
      }
      if(sub.embeddedEffects?.length)attachEmbeddedEffects(item,sub.embeddedEffects,Object.values(subActivity),subData.logicalPath);
    }
  }
}

/**
 * Attach embedded effects to item.
 */
export function attachEmbeddedEffects(item: any, embeddedEffects: StructuredActionData['embeddedEffects'],selectedActivities?:any[],logicalPath?:string): void {
  if (!embeddedEffects || !embeddedEffects.length) return;
  const effects = Array.isArray(item.effects) ? item.effects : (item.effects = []);
  const activities = item?.system?.activities;
  const inferredByStatus = new Map<string, any>();
  for (const effect of effects) {
    if(selectedActivities)continue;
    if (effect?.flags?.fvttJsonGenerator?.sourceDerivedEmbeddedEffect) continue;
    for (const status of effect?.statuses ?? []) {
      inferredByStatus.set(String(status), effect);
    }
  }

  const templates=embeddedEffects.flatMap(embedded=>embedded.statuses?.includes('exhaustion')&&embedded.statuses.length>1
    ?[{...embedded,statuses:embedded.statuses.filter(status=>status!=='exhaustion'),exhaustionLevels:undefined},{...embedded,type:'exhaustion',statuses:['exhaustion']}]:[embedded]);
  for (const [index, embedded] of templates.entries()) {
    const status = normalizeEmbeddedEffectStatus(embedded.type);
    const bleedingSpec = status === 'bleeding'
      ? extractBleedingSpec(embedded.describe ?? '', {
        ...(embedded.damageFormula ? { formula: embedded.damageFormula } : {}),
        ...(embedded.damageType !== undefined ? { damageType: embedded.damageType } : {}),
      })
      : undefined;
    const customParams = status && isGeneratedConditionId(status)
      ? conditionParamsForText(status, embedded.describe ?? '', {
        ...(embedded.damageFormula ? { formula: embedded.damageFormula } : {}),
        ...(embedded.damageType !== undefined ? { damageType: embedded.damageType } : {}),
      })
      : undefined;
    const inferredStatuses = [...new Set(embedded.statuses??(status
      ? [status]
      : extractExplicitlyInflictedStatuses(embedded.describe ?? '')))]
      .map((inferredStatus) => isGeneratedConditionId(inferredStatus)
        ? projectedConditionStatusId(inferredStatus)
        : inferredStatus);
    let effect = inferredStatuses.length === 1
      ? inferredByStatus.get(inferredStatuses[0]!)
      : undefined;
    if (effect && (!Array.isArray(effect.statuses) || JSON.stringify([...effect.statuses].sort()) !== JSON.stringify((inferredStatuses.every(officialCondition)?officialConditionStatuses(inferredStatuses):inferredStatuses).slice().sort()))) {
      effect = undefined;
    }
    if (effect) {
      // A source-authored embedded effect is more precise than the generic
      // condition inferred from prose. Preserve its explicit lifecycle too.
      if (embedded.duration) effect.duration = embeddedEffectDuration(embedded.duration);
      if (embedded.describe) effect.description = embedded.describe;
      effect.flags ??= {};
      effect.flags.fvttJsonGenerator = {
        ...(effect.flags.fvttJsonGenerator ?? {}),
        sourceDerivedEmbeddedEffect: true,
        sourceDuration: embedded.duration ?? effect.flags.fvttJsonGenerator?.sourceDuration ?? null,
      };
      if (bleedingSpec) {
        effect.description = bleedingSpec.endCondition || effect.description || '';
        effect.showIcon = 2;
        effect.flags = {
          ...effect.flags,
          ...buildBleedingFlag(bleedingSpec),
        };
      } else if (customParams !== undefined && status && isGeneratedConditionId(status)) {
        effect.flags = { ...effect.flags, ...buildConditionTemplateFlag(status, customParams) };
      }
      for (const [candidate, inferred] of inferredByStatus.entries()) {
        if (inferred === effect) inferredByStatus.delete(candidate);
      }
    }
    if (!effect) {
      const id = createStableDocumentId({
        item: item.name,
        path: logicalPath?`${logicalPath}/embeddedEffects/${index}`:`embeddedEffects/${index}`,
        embedded,
      });
      if (effects.some((entry: any) => entry?._id === id)) {
        throw new Error(`Embedded Effect ID collision at "${id}".`);
      }
      effect = {
        _id: id,
        name: status ? `${embedded.type} ${status}` : embedded.type,
        type: 'base',
        system: {},
        changes: [],
        disabled: false,
        duration: embeddedEffectDuration(embedded.duration),
        description: embedded.describe,
        origin: null,
        tint: '#ffffff',
        transfer: false,
        img: status ? statusIconPath(status) : 'icons/svg/aura.svg',
        statuses: inferredStatuses,
        flags: {
          fvttJsonGenerator: {
            sourceDerivedEmbeddedEffect: true,
            sourceDuration: embedded.duration ?? null,
          },
        },
      };
      if (bleedingSpec) {
        effect.description = bleedingSpec.endCondition;
        effect.showIcon = 2;
        effect.flags = {
          ...effect.flags,
          ...buildBleedingFlag(bleedingSpec),
        };
      } else if (customParams !== undefined && status && isGeneratedConditionId(status)) {
        effect.flags = { ...effect.flags, ...buildConditionTemplateFlag(status, customParams) };
      }
      effects.push(effect);
    }

    const official=inferredStatuses.length>0&&inferredStatuses.every(officialCondition);
    if(official)configureOfficialConditionEffect(effect,{statuses:inferredStatuses,...(embedded.condition?{condition:embedded.condition}:{}),...(embedded.duration?{duration:embedded.duration}:{}),...(embedded.escapeDc!==undefined?{escapeDc:embedded.escapeDc}:{}),...(embedded.staged!==undefined?{staged:embedded.staged}:{}),...(embedded.exhaustionLevels!==undefined?{exhaustionLevels:embedded.exhaustionLevels}:{})},embedded.describe??'');
    for (const activity of selectedActivities??(official?conditionActivityTargets(activities,embedded.describe??'',inferredStatuses):Object.values(activities??{})) as any[]) {
      if (!Array.isArray(activity.effects)) activity.effects = [];
      const existing = activity.effects.find((entry: any) => entry?._id === effect._id);
      if (existing) {
        // schema-derived: dnd5e 4.3.9 / 5.3.3 add onSave only to the Save
        // Activity's AppliedEffectField. Other Activity models clean it away.
        if (activity.type === 'save') existing.onSave = false;
        else delete existing.onSave;
      } else {
        activity.effects.push({ _id: effect._id, ...(activity.type === 'save' ? { onSave: false } : {}) });
      }
    }
  }
}

function embeddedEffectDuration(source: string | undefined): Record<string, number | null> {
  const duration: Record<string, number | null> = {
    startTime: null,
    seconds: null,
    combat: null,
    rounds: null,
    turns: null,
    startRound: null,
    startTurn: null,
  };
  if (!source) return duration;
  return { ...duration, ...simpleConditionDuration(source) };
}

export function normalizeEmbeddedEffectStatus(type: string): string | undefined {
  const normalized = type.trim().toLowerCase();
  const aliases: Record<string, string> = {
    grappled: 'grappled',
    restrained: 'restrained',
    blinded: 'blinded',
    deafened: 'deafened',
    charmed: 'charmed',
    frightened: 'frightened',
    paralyzed: 'paralyzed',
    petrified: 'petrified',
    poisoned: 'poisoned',
    prone: 'prone',
    stunned: 'stunned',
    dazed: 'dazed',
    unconscious: 'unconscious',
    bleeding: 'bleeding',
    bleed: 'bleeding',
    addled: 'addled',
    bewildered: 'bewildered',
    burning: 'burning',
    clumsy: 'clumsy',
    defenseless: 'defenseless',
    distracted: 'distracted',
    enfeebled: 'enfeebled',
    frozen: 'frozen',
    helpless: 'helpless',
    immobilized: 'immobilized',
    jinxed: 'jinxed',
    shocked: 'shocked',
    sickened: 'sickened',
    slowed: 'slowed',
    staggered: 'staggered',
    valor: 'valor',
    weakened: 'weakened',
    擒抱: 'grappled',
    束缚: 'restrained',
    目盲: 'blinded',
    耳聋: 'deafened',
    魅惑: 'charmed',
    恐慌: 'frightened',
    麻痹: 'paralyzed',
    石化: 'petrified',
    中毒: 'poisoned',
    倒地: 'prone',
    震慑: 'stunned',
    恍惚: 'dazed',
    昏迷: 'unconscious',
    流血: 'bleeding',
    Addled: 'addled',
    Bewildered: 'bewildered',
    燃烧: 'burning',
    燃燒: 'burning',
    Clumsy: 'clumsy',
    Defenseless: 'defenseless',
    Distracted: 'distracted',
    Enfeebled: 'enfeebled',
    Frozen: 'frozen',
    Helpless: 'helpless',
    Immobilized: 'immobilized',
    Jinxed: 'jinxed',
    Shocked: 'shocked',
    Sickened: 'sickened',
    Slowed: 'slowed',
    Staggered: 'staggered',
    Valor: 'valor',
    Weakened: 'weakened',
    心智混乱: 'addled',
    心智混亂: 'addled',
    迷乱: 'bewildered',
    迷亂: 'bewildered',
    笨拙: 'clumsy',
    无防备: 'defenseless',
    無防備: 'defenseless',
    分心: 'distracted',
    衰弱: 'enfeebled',
    冻结: 'frozen',
    凍結: 'frozen',
    无助: 'helpless',
    無助: 'helpless',
    定身: 'immobilized',
    厄运: 'jinxed',
    厄運: 'jinxed',
    电击: 'shocked',
    電擊: 'shocked',
    病弱: 'sickened',
    减速: 'slowed',
    減速: 'slowed',
    踉跄: 'staggered',
    踉蹌: 'staggered',
    英勇: 'valor',
    虚弱: 'weakened',
    虛弱: 'weakened',
  };
  const exact = aliases[normalized];
  if (exact) return exact;
  const candidates = new Set(
    Object.entries(aliases)
      .filter(([label]) => normalized.includes(label.toLowerCase()))
      .map(([, canonical]) => canonical),
  );
  return candidates.size === 1 ? [...candidates][0] : undefined;
}

/**
 * Resolve activation type from action.
 */
export function resolveActivationType(
  action: { name: string; desc?: string },
  fallback: 'action' | 'bonus' | 'reaction' | 'lair' | '',
): 'action' | 'bonus' | 'reaction' | 'lair' | '' {
  const text = `${action.name} ${action.desc ?? ''}`.toLowerCase();
  if (/\bbonus action\b/.test(text) || /as a bonus action/.test(text)) {
    return 'bonus';
  }
  if (/\breaction\b/.test(text) || /as a reaction/.test(text)) {
    return 'reaction';
  }
  return fallback;
}
