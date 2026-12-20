/**
 * Pure, browser-safe generic combat rule descriptor extraction & geometry/size helpers.
 * Strictly source-derived from standard bilingual D&D 2024 rules — zero monster-name hardcoding.
 */

export type CreatureSizeCode = 'tiny' | 'sm' | 'med' | 'lg' | 'huge' | 'grg';

const SIZE_RANK: Record<CreatureSizeCode, number> = {
  tiny: 0,
  sm: 1,
  med: 2,
  lg: 3,
  huge: 4,
  grg: 5,
};

const SIZE_NAME_MAP: Record<string, CreatureSizeCode> = {
  tiny: 'tiny', 微型: 'tiny',
  sm: 'sm', small: 'sm', 小型: 'sm',
  med: 'med', medium: 'med', 中型: 'med',
  lg: 'lg', large: 'lg', 大型: 'lg',
  huge: 'huge', 巨型: 'huge',
  grg: 'grg', gargantuan: 'grg', 超巨型: 'grg',
};

export const SIZE_DISPLAY_LABELS: Record<CreatureSizeCode, string> = {
  tiny: '微型',
  sm: '小型',
  med: '中型',
  lg: '大型',
  huge: '巨型',
  grg: '超巨型',
};

export interface GrappleRuleSpec {
  escapeDc?: number;
  maxTargetSize?: CreatureSizeCode;
  singleHandLimit: boolean;
  reachFt: number;
}

export interface ForcedMovementSpec {
  direction: 'push' | 'pull';
  distanceFt: number;
  maxTargetSize?: CreatureSizeCode;
}

export interface OneShotModifierSpec {
  event: 'attack' | 'save';
  formula: string;
  nonStacking: boolean;
  expiry: 'endOfTargetNextTurn' | 'startOfTargetNextTurn' | 'endOfSourceNextTurn' | 'nextTurn';
  label: string;
}

export interface ReactionAcBonusSpec {
  bonus: number;
  scope: 'triggeringAttack' | 'untilStartOfNextTurn';
  nonStacking: boolean;
  allyTarget: boolean;
  rangeFt?: number;
}

export interface RepeatSaveSpec {
  dc: number;
  ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  timing: 'turnEnd' | 'turnStart';
}

export interface CombatRuleAssistSpec {
  grapple?: GrappleRuleSpec;
  forcedMovement?: ForcedMovementSpec;
  oneShotModifier?: OneShotModifierSpec;
  reactionAcBonus?: ReactionAcBonusSpec;
  repeatSave?: RepeatSaveSpec;
}

const ABILITY_NAME_TO_CODE: Record<string, RepeatSaveSpec['ability']> = {
  str: 'str', strength: 'str', 力量: 'str',
  dex: 'dex', dexterity: 'dex', 敏捷: 'dex',
  con: 'con', constitution: 'con', 体质: 'con',
  int: 'int', intelligence: 'int', 智力: 'int',
  wis: 'wis', wisdom: 'wis', 感知: 'wis',
  cha: 'cha', charisma: 'cha', 魅力: 'cha',
};

const asRecord = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};

function toValues(value: unknown): any[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof (value as any).values === 'function') return [...(value as any).values()];
  if (typeof value === 'object') return Object.values(value as Record<string, any>);
  return [];
}

function plainRuleText(item: Record<string, any>): string {
  const manual = item.flags?.fvttJsonGenerator?.manualRule;
  const raw = String((manual?.version === 1 && manual.sourceText) || asRecord(asRecord(item.system).description).value || '');
  return raw
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/p>\s*<p[^>]*>/giu, '\n')
    .replace(/<[^>]*>/gu, '')
    .replace(/&nbsp;/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<!\bft\.)(?<=[。！？.!?])\s+/iu)
    .flatMap(part => part.split(/[。！？]/u))
    .map(part => part.trim())
    .filter(Boolean);
}

export function normalizeSizeCode(value: unknown): CreatureSizeCode | undefined {
  if (typeof value !== 'string') return undefined;
  return SIZE_NAME_MAP[value.trim().toLowerCase()];
}

export function exceedsMaxTargetSize(targetSize: unknown, maxSize: CreatureSizeCode | undefined): boolean {
  if (!maxSize) return false;
  const actual = normalizeSizeCode(targetSize);
  if (!actual) return false;
  return SIZE_RANK[actual] > SIZE_RANK[maxSize];
}

function parseMaxTargetSize(scopeText: string): CreatureSizeCode | undefined {
  const zh = scopeText.match(/(微型|小型|中型|大型|巨型|超巨型)或更小/u);
  if (zh?.[1]) return normalizeSizeCode(zh[1]);
  const en = scopeText.match(/\b(tiny|small|medium|large|huge|gargantuan)\s+or\s+smaller\b/iu);
  if (en?.[1]) return normalizeSizeCode(en[1]);
  return undefined;
}

export function conditionSizeLimit(text:string, effect:any): CreatureSizeCode | undefined {
  const sentences = splitSentences(text);
  const label = String(effect.name ?? '').split(/\s+/u)[0];
  const clause = sentences.find(sentence => label && sentence.includes(label));
  return parseMaxTargetSize(clause ?? (sentences.length === 1 ? text : ''));
}

function parseReachFt(item: Record<string, any>, text: string): number {
  const activities = toValues(asRecord(item.system).activities).map(asRecord);
  const meleeActivities = activities.filter(act =>
    act.type === 'attack'
    && (asRecord(asRecord(act.attack).type).value === 'melee'
      || act.actionType === 'mwak'
      || act.actionType === 'msak'),
  );
  for (const act of meleeActivities) {
    const val = Number(asRecord(act.range).value);
    if (Number.isFinite(val) && val > 0) return val;
  }
  const zh = text.match(/触及\s*(\d+)\s*尺/u);
  if (zh?.[1]) return Number(zh[1]);
  const en = text.match(/\breach\s+(\d+)\s*(?:ft\.?|feet)\b/iu);
  if (en?.[1]) return Number(en[1]);
  const nonRangedAttack = activities.find(act =>
    act.type === 'attack'
    && asRecord(asRecord(act.attack).type).value !== 'ranged'
    && act.actionType !== 'rwak'
    && act.actionType !== 'rsak'
    && Number(asRecord(act.range).value) > 0,
  );
  if (nonRangedAttack) return Number(asRecord(nonRangedAttack.range).value);
  return 5;
}

function findGrappleInflictionSentence(sentences: string[]): string | undefined {
  const conditionalPremise = /(?:若|如果|当|只要)[^，,。！？]*?(?:(?:处于|陷入)(?:受擒|擒抱)状态|被[^，,。！？]{0,16}擒抱)|(?:目标|生物)已被[^，,。！？]{0,16}擒抱|\bif\s+(?:the\s+|a\s+)?target\s+is\s+(?:already\s+)?grappled\b|\bagainst\s+a\s+grappled\s+(?:target|creature)\b/iu;
  const infliction = /(?:目标|其|生物|对方)[^。！？]*?(?:陷入(?:受擒|擒抱)状态|被(?:该生物|其)?擒抱)|\b(?:target|creature|it)\s+(?:has\s+the\s+grappled\s+condition|is\s+grappled\s*\(\s*escape\b)/iu;
  return sentences.find(sentence => !conditionalPremise.test(sentence)
    && !/(?:不会|未|没有|不能|免疫|不再|无法)(?:被|陷入|受擒|擒抱)|(?:不会|不能|无法)再被/u.test(sentence)
    && infliction.test(sentence));
}

function extractGrapple(item: Record<string, any>, text: string, itemText: string): GrappleRuleSpec | undefined {
  const effects = toValues(item.effects).map(asRecord);
  const grappleEffect = effects.find(eff =>
    toValues(eff.statuses).some((s: unknown) => String(s).toLowerCase() === 'grappled'),
  );
  const ledger = asRecord(asRecord(asRecord(item.flags).fvttJsonGenerator).conditionLifecycle);
  const ledgerHasGrapple = toValues(ledger.statuses).includes('grappled');
  const sentences = splitSentences(text);
  const grappleSentence = findGrappleInflictionSentence(sentences);
  if (!grappleEffect && !ledgerHasGrapple && !grappleSentence) return undefined;

  const effectLifecycle = asRecord(asRecord(asRecord(grappleEffect?.flags).fvttJsonGenerator).conditionLifecycle);
  let escapeDc = Number(effectLifecycle.escapeDc);
  if (!Number.isFinite(escapeDc) || escapeDc <= 0) {
    const dcMatch = (grappleSentence ?? text).match(/(?:逃脱|挣脱|escape)\s*DC\s*(\d+)/iu)
      ?? text.match(/(?:逃脱|挣脱|escape)\s*DC\s*(\d+)/iu);
    escapeDc = dcMatch?.[1] ? Number(dcMatch[1]) : NaN;
  }
  const maxTargetSize = parseMaxTargetSize(grappleSentence ?? (sentences.length <= 1 ? text : ''));
  const singleHandLimit = /(?:一次只能擒抱一个|尚未用这只手擒抱|擒抱期间不能用这只手|can grapple only one|while grappling.*cannot use|until this grapple ends.*can't)/iu.test(text + '\n' + itemText);
  return {
    ...(Number.isFinite(escapeDc) && escapeDc > 0 ? { escapeDc } : {}),
    ...(maxTargetSize ? { maxTargetSize } : {}),
    singleHandLimit,
    reachFt: parseReachFt(item, text),
  };
}

function extractForcedMovement(text: string): ForcedMovementSpec | undefined {
  const sentences = splitSentences(text);
  for (const sentence of sentences.length ? sentences : [text]) {
    if (/(?:无法|不能|不可|免疫|不被|不能被|无法被)(?:被)?(?:推开|击退|推离|推走|拉近|拖拽)|\b(?:can't|cannot|not)\s+(?:be\s+)?(?:pushed|pulled)\b/iu.test(sentence)) continue;
    const zhPush = sentence.match(/(?:沿远离(?:自身|自己)的方向)?(?:推开|击退|推离|推走)\s*(?:至多\s*)?(\d+)\s*尺/u);
    if (zhPush?.[1]) {
      const distanceFt = Number(zhPush[1]);
      if (distanceFt > 0) {
        const maxTargetSize = parseMaxTargetSize(sentence);
        return { direction: 'push', distanceFt, ...(maxTargetSize ? { maxTargetSize } : {}) };
      }
    }
    const enPush = sentence.match(/\b(?:pushed|pushes?(?:\s+it|\s+the\s+target)?)\s+(?:up\s+to\s+)?(\d+)\s*(?:ft\.?|feet)\s+(?:straight\s+)?away\b/iu);
    if (enPush?.[1]) {
      const distanceFt = Number(enPush[1]);
      if (distanceFt > 0) {
        const maxTargetSize = parseMaxTargetSize(sentence);
        return { direction: 'push', distanceFt, ...(maxTargetSize ? { maxTargetSize } : {}) };
      }
    }
    const zhPull = sentence.match(/(?:沿朝向(?:自身|自己)的方向)?(?:拉近|拉向(?:自身|自己)|拖拽)\s*(?:至多\s*)?(\d+)\s*尺/u);
    if (zhPull?.[1]) {
      const distanceFt = Number(zhPull[1]);
      if (distanceFt > 0) {
        const maxTargetSize = parseMaxTargetSize(sentence);
        return { direction: 'pull', distanceFt, ...(maxTargetSize ? { maxTargetSize } : {}) };
      }
    }
    const enPull = sentence.match(/\b(?:pulled|pulls?(?:\s+it|\s+the\s+target)?)\s+(?:up\s+to\s+)?(\d+)\s*(?:ft\.?|feet)\s+(?:straight\s+)?(?:closer|toward)\b/iu);
    if (enPull?.[1]) {
      const distanceFt = Number(enPull[1]);
      if (distanceFt > 0) {
        const maxTargetSize = parseMaxTargetSize(sentence);
        return { direction: 'pull', distanceFt, ...(maxTargetSize ? { maxTargetSize } : {}) };
      }
    }
  }
  return undefined;
}

function parseExpiry(text: string): OneShotModifierSpec['expiry'] {
  if (/(?:在其下个回合结束前|直至其下回合结束|until the end of its next turn|before the end of its next turn)/iu.test(text)) {
    return 'endOfTargetNextTurn';
  }
  if (/(?:在其下个回合开始前|直至其下回合开始|until the start of its next turn|before the start of its next turn)/iu.test(text)) {
    return 'startOfTargetNextTurn';
  }
  if (/(?:直至(?:该生物|自身|自己|出手者|攻击者|施法者)的下回合结束|until the end of the [a-z][a-z\s'-]{1,24}?'s next turn)/iu.test(text)) {
    return 'endOfSourceNextTurn';
  }
  return 'nextTurn';
}

function extractOneShotModifier(text: string): OneShotModifierSpec | undefined {
  if (/(?:下一次(?:攻击|豁免)[^。！？]*?(?:针对|对抗|攻击该|以.+为目标)|(?:针对|对抗|对[^，。！？]{1,16}(?:进行|发起|发动|作出)|对(?:该|此|这个|那个)[^，。！？]{1,12}的)[^。！？]*?下一次(?:攻击|豁免)|\bnext\s+(?:attack roll|saving throw)[^.]*?\b(?:against|targeting|from|with|if|when|versus)\b)/iu.test(text)) return undefined;
  const nonStacking = /(?:此效果不叠加|不可叠加|不能叠加|does not stack|doesn't stack|cannot stack)/iu.test(text);
  const expiry = parseExpiry(text);

  // Match the operand of the roll, not a later hit, damage, or healing clause.
  const zh = text.match(/下一次(攻击|豁免)(?:检定|掷骰|骰|结果)?(?:中|时)?[，,]?\s*(?:须|必须|需要|可以|可)?(?:从(?:该次|该|此次|这次)?(?:攻击|豁免)?的?(?:命中|检定|掷骰|豁免)(?:结果)?中)?\s*(减去|减少|扣除|加上|增加|获得)\s*\+?(\d+d\d+|\d+)(?:\s*(?:点)?(?:的)?(加值|减值))?(?=\s*(?:[。，,；;！？.!?]|$))/u);
  if (zh) {
    const event = zh[1] === '攻击' ? 'attack' : 'save';
    const negative = /^(?:减去|减少|扣除)$/u.test(zh[2]!);
    if ((negative && zh[4] === '加值') || (!negative && zh[2] !== '获得' && zh[4] === '减值')) return undefined;
    const formula = (negative || zh[4] === '减值' ? '-' : '+') + zh[3];
    return { event, formula, nonStacking, expiry, label: '下次' + zh[1] + ' ' + formula };
  }
  const enAtkSub = text.match(/\bsubtract\s+(\d+d\d+|\d+)\s+from\s+(?:the\s+|its\s+)?next\s+attack\s+roll\b/iu);
  if (enAtkSub?.[1] && !/\bdamage\b/iu.test(enAtkSub[0])) {
    const formula = `-${enAtkSub[1]}`;
    return { event: 'attack', formula, nonStacking, expiry, label: `下次攻击 ${formula}` };
  }
  const enSaveSub = text.match(/\bsubtract\s+(\d+d\d+|\d+)\s+from\s+(?:the\s+|its\s+)?next\s+saving\s+throw\b/iu);
  if (enSaveSub?.[1]) {
    const formula = `-${enSaveSub[1]}`;
    return { event: 'save', formula, nonStacking, expiry, label: `下次豁免 ${formula}` };
  }

  return undefined;
}

function extractReactionAcBonus(item: Record<string, any>, text: string): ReactionAcBonusSpec | undefined {
  const activities = toValues(asRecord(item.system).activities).map(asRecord);
  const isReaction = asRecord(asRecord(item.system).activation).type === 'reaction'
    || activities.some(act => asRecord(act.activation).type === 'reaction');
  if (!isReaction) return undefined;

  // Require an explicit gain verb or explicit "+N" sign so predicates like "AC 15 以下" never false-positive.
  const zh = text.match(/(?:AC|护甲等级)\s*(?:(?:获得|增加|提高|加上)\s*\+?\s*(\d+)|\+\s*(\d+))(?:\s*加值)?/iu)
    ?? text.match(/(?:获得|增加|提高)\s*\+?\s*(\d+)\s*(?:点)?\s*(?:AC|护甲等级)/iu);
  const en = text.match(/\badds?\s+(\d+)\s+to\s+(?:its|the\s+target's|that\s+creature's)\s+AC\b/iu)
    ?? text.match(/\+(\d+)\s+bonus\s+to\s+(?:its\s+|the\s+)?AC\b/iu);
  const clause = splitSentences(text).find(part => part.includes((zh ?? en)?.[0] ?? '')) ?? '';
  const rawBonus = zh?.[1] ?? zh?.[2] ?? en?.[1];
  const bonus = Number(rawBonus);
  if (!Number.isFinite(bonus) || bonus <= 0) return undefined;

  // An unrelated condition can have its own duration, including in the
  // same sentence. Explicit per-attack wording always wins.
  const thisAttack = /(?:这次攻击|本次攻击|该次攻击|此次攻击|触发.{0,4}攻击|(?:this|that|the triggering) attack)/iu.test(clause);
  const untilTurn = /(?:直至(?:其|自己)?下回合开始|until the start of (?:its|the [a-z][a-z\s'-]{1,24}?'s) next turn)(?=\s*(?:$|[，,；;。.]|为止))/iu.test(clause);
  if (!thisAttack && !untilTurn) return undefined;
  const scope: ReactionAcBonusSpec['scope'] = thisAttack ? 'triggeringAttack' : 'untilStartOfNextTurn';
  const nonStacking = /(?:不能叠加|不可叠加|不叠加|cannot stack|doesn't stack|does not stack)/iu.test(text);
  const beneficiary = clause.split(/[，,；;：:]/u).find(part => part.includes((zh ?? en)![0])) ?? clause;
  const allyTarget = /(?:该生物|该目标|该盟友|另一(?:个|名)|一名盟友|那名|友方|目标的|the target's|that creature's|an ally)/iu.test(beneficiary)
    && !/(?:自身|自己|它)对(?:这次|本次|该次|此次)攻击的?(?:AC|护甲等级)|\bto its AC\b/iu.test(beneficiary);
  const rangeAct = activities.find(act => Number(asRecord(act.range).value) > 0);
  const rangeFt = rangeAct ? Number(asRecord(rangeAct.range).value) : undefined;
  return { bonus, scope, nonStacking, allyTarget, ...(rangeFt ? { rangeFt } : {}) };
}

function extractRepeatSave(item: Record<string, any>, text: string): RepeatSaveSpec | undefined {
  const isEnd = /(?:(?:每个|每)回合结束时[^。！？]*?(?:重复|再次)(?:进行)?(?:该|此)?豁免|repeat(?:s|ing)?\s+the\s+saving\s+throw\s+at\s+the\s+end\s+of\s+each\s+of\s+its\s+turns)/iu.test(text);
  const isStart = /(?:(?:每个|每)回合开始时[^。！？]*?(?:重复|再次)(?:进行)?(?:该|此)?豁免|repeat(?:s|ing)?\s+the\s+saving\s+throw\s+at\s+the\s+start\s+of\s+each\s+of\s+its\s+turns)/iu.test(text);
  if (!isEnd && !isStart) return undefined;

  const activities = toValues(asRecord(item.system).activities).map(asRecord);
  const saveAct = activities.find(act => act.type === 'save');
  let dc = Number(asRecord(asRecord(saveAct?.save).dc).formula);
  const abilityList = toValues(asRecord(saveAct?.save).ability);
  let abilityRaw = abilityList.length ? String(abilityList[0] ?? '') : '';

  if (!Number.isFinite(dc) || dc <= 0) {
    const dcMatch = text.match(/DC\s*(\d+)\s*(?:的)?\s*(?:力量|敏捷|体质|智力|感知|魅力|strength|dexterity|constitution|intelligence|wisdom|charisma)\s*(?:豁免|saving\s+throw|save)/iu)
      ?? text.match(/DC\s*(\d+)/iu);
    dc = dcMatch?.[1] ? Number(dcMatch[1]) : NaN;
  }
  if (!abilityRaw) {
    const abMatch = text.match(/(力量|敏捷|体质|智力|感知|魅力|strength|dexterity|constitution|intelligence|wisdom|charisma)\s*(?:豁免|saving\s+throw|save)/iu);
    abilityRaw = abMatch?.[1] ?? '';
  }
  const ability = ABILITY_NAME_TO_CODE[abilityRaw.trim().toLowerCase()];
  if (!Number.isFinite(dc) || dc <= 0 || !ability) return undefined;
  return { dc, ability, timing: isStart ? 'turnStart' : 'turnEnd' };
}

export function extractCombatRuleAssist(item: unknown, activity?: any): CombatRuleAssistSpec {
  const rec = asRecord(item);
  const text = plainRuleText(rec);
  // One Item can have several alternate attacks with different reach and escape DCs.
  const linked = activity ? toValues(activity.effects).map(link=>rec.effects?.get?.(link._id)).filter(Boolean) : [];
  const localGrapple = linked.find(effect=>toValues(effect.statuses).includes('grappled'));
  const localRule = localGrapple?.flags?.fvttJsonGenerator?.conditionLifecycle;
  const grapple = extractGrapple(activity ? {
    effects:linked, flags:rec.flags, system:{activities:[activity]},
  } : rec, localRule?.sourceText || text, text);
  const forcedMovement = extractForcedMovement(text);
  const oneShotModifier = extractOneShotModifier(text);
  const reactionAcBonus = extractReactionAcBonus(rec, text);
  const repeatSave = extractRepeatSave(rec, text);
  return {
    ...(grapple ? { grapple } : {}),
    ...(forcedMovement ? { forcedMovement } : {}),
    ...(oneShotModifier ? { oneShotModifier } : {}),
    ...(reactionAcBonus ? { reactionAcBonus } : {}),
    ...(repeatSave ? { repeatSave } : {}),
  };
}

export function isForgeCombatItem(item: any): boolean {
  return Boolean(item?.flags?.fvttJsonGenerator?.manualRule?.version === 1
    || item?.flags?.fvttJsonGenerator?.sourceLogicalPath
    || toValues(item?.system?.activities).some(a => a?.flags?.fvttJsonGenerator?.sourceLogicalPath)
    || toValues(item?.effects).some(e => e?.flags?.fvttJsonGenerator?.conditionLifecycle?.version === 1));
}

export function hasCombatRuleAssist(spec: CombatRuleAssistSpec): boolean {
  return Boolean(spec.grapple || spec.forcedMovement || spec.oneShotModifier || spec.reactionAcBonus || spec.repeatSave);
}

export interface Point2D {
  x: number;
  y: number;
}

export interface TokenBounds extends Point2D {
  widthPx?: number;
  heightPx?: number;
}

export interface RectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function normalizedRect(bounds: TokenBounds, gridSizePx: number): RectBounds {
  return {
    x: bounds.x,
    y: bounds.y,
    width: Number(bounds.widthPx) > 0 ? Number(bounds.widthPx) : gridSizePx,
    height: Number(bounds.heightPx) > 0 ? Number(bounds.heightPx) : gridSizePx,
  };
}

function rectsOverlap(a: RectBounds, b: RectBounds): boolean {
  return a.x < b.x + b.width - 0.5
    && a.x + a.width > b.x + 0.5
    && a.y < b.y + b.height - 0.5
    && a.y + a.height > b.y + 0.5;
}

/**
 * Compute grid-aligned forced movement steps (1..N) along the center-to-center axis using
 * D&D 5e Chebyshev grid distance (so diagonal push of 10 ft moves 2 full diagonal squares).
 * Pull stops at the last grid square that does not overlap the source token's footprint.
 */
export function computeForcedMovePath(params: {
  source: TokenBounds;
  target: TokenBounds;
  direction: 'push' | 'pull';
  distanceFt: number;
  gridSizePx: number;
  gridDistanceFt: number;
  sceneBounds?: RectBounds;
}): Point2D[] {
  const { source, target, direction, distanceFt, gridSizePx, gridDistanceFt, sceneBounds } = params;
  if (gridDistanceFt <= 0 || gridSizePx <= 0 || distanceFt <= 0) return [];
  const srcRect = normalizedRect(source, gridSizePx);
  const tgtRect = normalizedRect(target, gridSizePx);
  const srcCx = srcRect.x + srcRect.width / 2;
  const srcCy = srcRect.y + srcRect.height / 2;
  const tgtCx = tgtRect.x + tgtRect.width / 2;
  const tgtCy = tgtRect.y + tgtRect.height / 2;

  const dx = tgtCx - srcCx;
  const dy = tgtCy - srcCy;
  const cheb = Math.max(Math.abs(dx), Math.abs(dy));
  if (cheb < 1) return [];

  const squares = Math.max(1, Math.round(distanceFt / gridDistanceFt));
  const sign = direction === 'push' ? 1 : -1;
  const stepX = (dx / cheb) * sign;
  const stepY = (dy / cheb) * sign;

  const path: Point2D[] = [];
  let prevX = tgtRect.x;
  let prevY = tgtRect.y;
  for (let step = 1; step <= squares; step++) {
    // Movement can start between grid lines after a Core wall stop.
    // Quantize the displacement, preserving the Token's starting offset.
    const nextX = tgtRect.x + Math.round(stepX * step) * gridSizePx;
    const nextY = tgtRect.y + Math.round(stepY * step) * gridSizePx;
    if (sceneBounds) {
      if (nextX < sceneBounds.x || nextX + tgtRect.width > sceneBounds.x + sceneBounds.width
        || nextY < sceneBounds.y || nextY + tgtRect.height > sceneBounds.y + sceneBounds.height) break;
    }
    const candidateRect: RectBounds = { x: nextX, y: nextY, width: tgtRect.width, height: tgtRect.height };
    if (direction === 'pull' && rectsOverlap(srcRect, candidateRect)) break;
    if (nextX === prevX && nextY === prevY) break;
    path.push({ x: nextX, y: nextY });
    prevX = nextX;
    prevY = nextY;
  }
  return path;
}

export function computeForcedMoveDestination(params: {
  source: TokenBounds;
  target: TokenBounds;
  direction: 'push' | 'pull';
  distanceFt: number;
  gridSizePx: number;
  gridDistanceFt: number;
  sceneBounds?: RectBounds;
}): Point2D {
  const path = computeForcedMovePath(params);
  return path.at(-1) ?? { x: params.target.x, y: params.target.y };
}

/** Edge-to-edge Chebyshev grid distance in feet (respecting Large/Huge/Gargantuan footprints) vs reach. */
export function isOutOfGrappleReach(params: {
  source: TokenBounds;
  target: TokenBounds;
  reachFt: number;
  gridSizePx: number;
  gridDistanceFt: number;
}): boolean {
  const { source, target, reachFt, gridSizePx, gridDistanceFt } = params;
  if (gridSizePx <= 0 || gridDistanceFt <= 0) return false;
  const srcRect = normalizedRect(source, gridSizePx);
  const tgtRect = normalizedRect(target, gridSizePx);
  if (rectsOverlap(srcRect, tgtRect)) return false;

  const gapX = Math.max(0, srcRect.x - (tgtRect.x + tgtRect.width), tgtRect.x - (srcRect.x + srcRect.width));
  const gapY = Math.max(0, srcRect.y - (tgtRect.y + tgtRect.height), tgtRect.y - (srcRect.y + srcRect.height));
  const squaresApart = Math.max(gapX, gapY) / gridSizePx + 1;
  const distFt = squaresApart * gridDistanceFt;
  return distFt > reachFt + 0.01;
}
