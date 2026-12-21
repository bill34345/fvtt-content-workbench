import { installRepeatSaveHooks, sendRepeatSave, repeatBinding, repeatSaveTemplate } from './repeatSavePrompts';
import { attackCards, endCardEffect, hideGmAttackDetails, mountCombatCard, type CardAction } from './combatCard';
import { applyCardCondition, conditionEffectGroups, excludeMidiConditionButtons, excludeOwnedEffects } from './manualConditionEffects';
import { resolveSingleAttack, selectDefenseAttack, type DefenseAttack } from './singleAttackDefense';
import { attackRolls, observeCombatRolls } from './combatRollEvents';
import {
  SIZE_DISPLAY_LABELS,
  computeForcedMovePath,
  exceedsMaxTargetSize,
  extractCombatRuleAssist,
  conditionSizeLimit,
  isOutOfGrappleReach,
  isForgeCombatItem,
  type ForcedMovementSpec,
  type GrappleRuleSpec,
  type OneShotModifierSpec,
  type ReactionAcBonusSpec,
  type RectBounds,
  type RepeatSaveSpec,
  type TokenBounds,
} from './combatRuleHelpers';

const ABILITY_ZH_LABELS: Record<RepeatSaveSpec['ability'], string> = {
  str: '力量',
  dex: '敏捷',
  con: '体质',
  int: '智力',
  wis: '感知',
  cha: '魅力',
};

export const COMBAT_EFFECT_SCOPE = 'fvtt-json-forge';
export const COMBAT_EFFECT_FLAG = 'combatEffect';

const INCAPACITATING_STATUSES = new Set([
  'incapacitated',
  'unconscious',
  'paralyzed',
  'stunned',
  'petrified',
]);

const NATIVE_ATTACK_BONUS_KEYS = [
  'system.rolls.attack.mwak.bonus',
  'system.rolls.attack.rwak.bonus',
  'system.rolls.attack.msak.bonus',
  'system.rolls.attack.rsak.bonus',
] as const;

const installedEnvironments = new WeakSet<object>();
const inFlightDeletions = new WeakMap<object, Set<string>>();

const toArray = (collection: any): any[] =>
  Array.isArray(collection) ? collection
    : typeof collection?.values === 'function' ? [...collection.values()]
    : collection?.contents ? [...collection.contents] : [];

function effectName(item: any, detail: string): string {
  const name = String(item?.name ?? '').trim().replace(/(?<=[\u3400-\u9fff])\s+[A-Za-z].*$/u, '');
  return name ? name + ' · ' + detail : detail;
}

function tokenIcon(env: any, icon: string) {
  return { img: 'modules/fvtt-json-forge/icons/' + icon + '.svg', showIcon: env.CONST?.ACTIVE_EFFECT_SHOW_ICON?.ALWAYS ?? 2 };
}

function isGmUser(environment: any): boolean {
  return environment?.game?.user?.isGM === true;
}

/** Single-executor guard for world-mutation hooks so multiple online GMs never double-delete. */
function isPrimaryGm(environment: any): boolean {
  if (!isGmUser(environment)) return false;
  const activeGM = environment?.game?.users?.activeGM;
  if (activeGM !== undefined) return activeGM?.isSelf === true;
  return true;
}

function runSafely(environment: any, label: string, task: () => Promise<unknown>): void {
  void Promise.resolve().then(task).catch(error => {
    environment?.console?.error?.(`[fvtt-json-forge] ${label} failed:`, error);
    const detail = error instanceof Error ? error.message : String(error);
    environment?.ui?.notifications?.warn?.(`${label}执行失败：${detail}`);
  });
}

function sameActor(a: any, b: any): boolean {
  if (!a || !b) return false;
  const aUuid = typeof a.uuid === 'string' && a.uuid ? a.uuid : undefined;
  const bUuid = typeof b.uuid === 'string' && b.uuid ? b.uuid : undefined;
  if (aUuid && bUuid) return aUuid === bUuid;
  const aId = typeof a.id === 'string' && a.id ? a.id : undefined;
  const bId = typeof b.id === 'string' && b.id ? b.id : undefined;
  return Boolean(aId && bId && aId === bId);
}

function actorIdentity(actor: any): string {
  return String(actor?.uuid || actor?.id || '');
}

function readCombatEffect(effect: any): Record<string, any> | undefined {
  const data = effect?.flags?.[COMBAT_EFFECT_SCOPE]?.[COMBAT_EFFECT_FLAG];
  return data && data.version === 1 ? data : undefined;
}

function buildV14AddChanges(entries: Array<{ key: string; value: string }>): Array<{ key: string; type: 'add'; phase: 'initial'; value: string }> {
  return entries.map(({ key, value }) => ({ key, type: 'add', phase: 'initial', value }));
}

async function safeDeleteEffects(actor: any, effectIds: string[], environment: any): Promise<string[]> {
  if (!actor || !effectIds.length) return [];
  const keyObj = environment && typeof environment === 'object' ? environment : globalThis;
  let pending = inFlightDeletions.get(keyObj);
  if (!pending) {
    pending = new Set<string>();
    inFlightDeletions.set(keyObj, pending);
  }
  const existingIds = new Set(toArray(actor.effects).map(eff => String(eff?.id ?? '')));
  const actorKey = actorIdentity(actor);
  const toDelete: string[] = [];
  const lockKeys: string[] = [];
  for (const id of effectIds) {
    const strId = String(id ?? '');
    if (!strId || !existingIds.has(strId)) continue;
    const lock = `${actorKey}:${strId}`;
    if (pending.has(lock)) continue;
    pending.add(lock);
    lockKeys.push(lock);
    toDelete.push(strId);
  }
  if (!toDelete.length) return [];
  try {
    await actor.deleteEmbeddedDocuments('ActiveEffect', toDelete);
    return toDelete;
  } finally {
    for (const lock of lockKeys) pending.delete(lock);
  }
}

function collectWorldAndSceneActors(environment: any): any[] {
  const seen = new Set<string>();
  const actors: any[] = [];
  const push = (actor: any) => {
    if (!actor) return;
    const key = actorIdentity(actor);
    if (key && seen.has(key)) return;
    if (key) seen.add(key);
    actors.push(actor);
  };
  for (const token of toArray(environment?.canvas?.scene?.tokens)) push(token?.actor);
  for (const actor of toArray(environment?.game?.actors)) push(actor);
  return actors;
}

function resolveSpeakerToken(message: any, environment: any): any {
  const speaker = message?.speaker;
  if (!speaker?.token) return undefined;
  const activeScene = environment?.canvas?.scene;
  if (speaker.scene && activeScene?.id && speaker.scene !== activeScene.id) {
    const matchedScene = environment?.game?.scenes?.get?.(speaker.scene);
    return matchedScene?.tokens?.get?.(speaker.token)
      ?? toArray(matchedScene?.tokens).find(tok => tok?.id === speaker.token);
  }
  return activeScene?.tokens?.get?.(speaker.token)
    ?? toArray(activeScene?.tokens).find(tok => tok?.id === speaker.token);
}

function resolveSourceToken(actor: any, environment: any): any {
  if (actor?.token) return actor.token;
  const tokens = toArray(environment?.canvas?.scene?.tokens);
  const byUuid = tokens.filter(tok => tok?.actor?.uuid && actor?.uuid && tok.actor.uuid === actor.uuid);
  if (byUuid.length) return byUuid.length === 1 ? byUuid[0] : undefined;
  const active = typeof actor?.getActiveTokens === 'function' ? actor.getActiveTokens() : [];
  if (active.length === 1) return asTokenDoc(active[0]);
  return undefined;
}

function gridMetrics(environment: any): { gridSizePx: number; gridDistanceFt: number; sceneBounds?: RectBounds } {
  const scene = environment?.canvas?.scene;
  const grid = scene?.grid ?? environment?.canvas?.grid;
  const gridSizePx = Number(grid?.size) > 0 ? Number(grid.size) : 100;
  const gridDistanceFt = Number(grid?.distance) > 0 ? Number(grid.distance) : 5;
  const rect = scene?.dimensions?.sceneRect;
  let sceneBounds: RectBounds | undefined;
  if (rect && Number.isFinite(Number(rect.x)) && Number.isFinite(Number(rect.y)) && Number(rect.width) > 0 && Number(rect.height) > 0) {
    sceneBounds = { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) };
  } else if (Number(scene?.width) > 0 && Number(scene?.height) > 0) {
    sceneBounds = { x: 0, y: 0, width: Number(scene.width), height: Number(scene.height) };
  }
  return { gridSizePx, gridDistanceFt, sceneBounds };
}

const asTokenDoc = (token: any): any =>
  token && typeof token.x === 'number' && typeof token.update === 'function' ? token : token?.document ?? token;

function tokenBounds(token: any, gridSizePx: number): TokenBounds | undefined {
  const doc = asTokenDoc(token);
  // Core 14 animates document.x/y from the old position during updateToken.
  // The committed position already includes any wall or region constraint.
  const x = Number(doc?._source?.x ?? doc?.x);
  const y = Number(doc?._source?.y ?? doc?.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;
  const widthSquares = Number(doc?.width) > 0 ? Number(doc.width) : 1;
  const heightSquares = Number(doc?.height) > 0 ? Number(doc.height) : 1;
  return {
    x,
    y,
    widthPx: widthSquares * gridSizePx,
    heightPx: heightSquares * gridSizePx,
  };
}

function testMoveCollision(
  token: any,
  origin: { x: number; y: number },
  destination: { x: number; y: number },
  environment: any,
): boolean {
  const tokenObj = asTokenDoc(token)?.object ?? token;
  if (typeof tokenObj?.checkCollision === 'function') {
    return Boolean(tokenObj.checkCollision(destination, { origin, type: 'move', mode: 'any' }));
  }
  const backend = environment?.CONFIG?.Canvas?.polygonBackends?.move;
  if (!backend?.testCollision) throw new Error('场景没有可用的移动碰撞检测。');
  return Boolean(backend.testCollision(origin, destination, { type: 'move', mode: 'any' }));
}

/** Both ends may move, including via another module. Prefer the precise scene
 * token, and disambiguate old effects only when a single token matches. */
async function checkGrappleDistance(moved: any, env: any): Promise<string[]> {
  const scene = moved?.parent?.tokens ? moved.parent : env.canvas?.scene;
  const tokens = toArray(scene?.tokens);
  const size = Number(scene?.grid?.size);
  const distance = Number(scene?.grid?.distance);
  const released: string[] = [];
  if (!moved?.uuid || !size || !distance || (scene.grid.type != null && scene.grid.type !== 1)) return released;
  const resolve = (uuid: string, actorUuid: string) => {
    if (uuid) return tokens.find(t => t.uuid === uuid);
    const candidates = tokens.filter(t => actorIdentity(t.actor) === actorUuid);
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  const actors = new Set(tokens.map(t => t.actor).filter(Boolean));
  for (const actor of actors) {
    for (const effect of toArray(actor.effects)) {
      const data = readCombatEffect(effect);
      if (data?.kind !== 'grapple') continue;
      const from = resolve(data.sourceTokenUuid, data.sourceActorUuid);
      const to = resolve(data.targetTokenUuid, actorIdentity(actor));
      if (from?.uuid !== moved.uuid && to?.uuid !== moved.uuid) continue;
      const source = tokenBounds(from, size);
      const target = tokenBounds(to, size);
      if (!source || !target) continue;
      if (isOutOfGrappleReach({source, target, reachFt: Number(data.reachFt) || 5, gridSizePx: size, gridDistanceFt: distance})) {
        const deleted = await safeDeleteEffects(actor, [effect.id], env);
        if (deleted.length) released.push(data.sourceItemName || effect.name || '受擒');
      }
    }
  }
  return released;
}

export function findActiveGrapplesBySource(
  sourceActorUuid: string,
  environment: any,
  sourceItemId?: string,
  sourceTokenUuid?: string | null,
): Array<{ actor: any; effect: any; data: Record<string, any> }> {
  const matches: Array<{ actor: any; effect: any; data: Record<string, any> }> = [];
  for (const actor of collectWorldAndSceneActors(environment)) {
    for (const effect of toArray(actor.effects)) {
      const data = readCombatEffect(effect);
      if (!data || data.kind !== 'grapple' || effect.disabled || effect.isSuppressed || effect.duration?.expired) continue;
      const sameSource = sourceTokenUuid && data.sourceTokenUuid
        ? data.sourceTokenUuid === sourceTokenUuid
        : data.sourceActorUuid === sourceActorUuid;
      if (!sameSource) continue;
      if (sourceItemId && data.sourceItemId !== sourceItemId) continue;
      matches.push({ actor, effect, data });
    }
  }
  return matches;
}

export async function releaseGrapplesBySource(
  sourceActorUuid: string,
  environment: any,
  options?: { sourceItemId?: string; sourceTokenUuid?: string | null; reason?: string },
): Promise<string[]> {
  if (!isGmUser(environment)) {
    environment?.ui?.notifications?.warn?.('需要 GM 权限才能解除擒抱状态。');
    return [];
  }
  const active = findActiveGrapplesBySource(sourceActorUuid, environment, options?.sourceItemId, options?.sourceTokenUuid);
  const releasedTargets: string[] = [];
  for (const { actor, effect } of active) {
    const deleted = await safeDeleteEffects(actor, [effect.id], environment);
    if (deleted.length) releasedTargets.push(String(actor.name ?? actor.id));
  }
  if (releasedTargets.length && options?.reason) {
    environment?.ui?.notifications?.info?.(`${options.reason}：已解除 ${releasedTargets.join('、')} 的受擒状态。`);
  }
  return releasedTargets;
}

export async function applyGrappleAssist(params: {
  sourceActor: any;
  sourceToken?: any;
  sourceItem: any;
  targetActor: any;
  targetToken?: any;
  spec: GrappleRuleSpec;
  sourceMessageId?: string;
  environment?: any;
  force?: boolean;
}): Promise<{ ok: boolean; reason?: string; message: string; effectId?: string; alreadyActive?: boolean }> {
  const { sourceActor, sourceItem, targetActor, spec, force } = params;
  const env = params.environment ?? globalThis;
  if (!isGmUser(env)) {
    const msg = '需要 GM 权限才能执行擒抱辅助。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'gm_required', message: msg };
  }
  const sourceToken = params.sourceToken ?? resolveSourceToken(sourceActor, env);

  if (!force && exceedsMaxTargetSize(targetActor?.system?.traits?.size, spec.maxTargetSize)) {
    const cap = spec.maxTargetSize ? SIZE_DISPLAY_LABELS[spec.maxTargetSize] : '';
    const msg = `${targetActor.name} 体型超过该能力的限制（仅限${cap}或更小），未自动施加受擒。`;
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'size_exceeded', message: msg };
  }

  const sourceTokenUuid = asTokenDoc(sourceToken)?.uuid ?? null;
  const existingBySource = findActiveGrapplesBySource(
    actorIdentity(sourceActor),
    env,
    String(sourceItem?.id ?? sourceItem?._id ?? ''),
    sourceTokenUuid,
  );
  const targetTokenUuid = asTokenDoc(params.targetToken ?? resolveSourceToken(targetActor, env))?.uuid ?? null;
  const alreadySame = existingBySource.find(entry => entry.data.targetTokenUuid && targetTokenUuid
    ? entry.data.targetTokenUuid === targetTokenUuid : sameActor(entry.actor, targetActor));
  if (alreadySame) {
    return { ok: true, alreadyActive: true, effectId: alreadySame.effect.id, message: `${targetActor.name} 已被该来源擒抱。` };
  }
  if (!force && spec.singleHandLimit && existingBySource.length > 0) {
    const occupied = existingBySource.map(entry => entry.actor?.name ?? '其他生物').join('、');
    const msg = `${sourceItem.name} 当前已擒抱 ${occupied}（规则限定一次只能擒抱一个生物），请先解除原擒抱后再施加。`;
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'hand_occupied', message: msg };
  }

  const dcLabel = spec.escapeDc ? `（逃脱 DC ${spec.escapeDc}）` : '';
  const [created] = await targetActor.createEmbeddedDocuments('ActiveEffect', [{
    name: effectName(sourceItem, '受擒' + dcLabel),
    type: 'base',
    img: 'systems/dnd5e/icons/svg/statuses/grappled.svg',
    statuses: ['grappled'],
    disabled: false,
    origin: sourceItem?.uuid ?? sourceActor?.uuid ?? null,
    system: { changes: [] },
    flags: {
      [COMBAT_EFFECT_SCOPE]: {
        [COMBAT_EFFECT_FLAG]: {
          version: 1,
          kind: 'grapple',
          sourceMessageId: params.sourceMessageId ?? null,
          sourceActorUuid: actorIdentity(sourceActor),
          sourceTokenUuid,
          targetTokenUuid,
          sourceItemId: String(sourceItem?.id ?? sourceItem?._id ?? ''),
          sourceItemName: String(sourceItem?.name ?? ''),
          escapeDc: spec.escapeDc ?? null,
          singleHandLimit: spec.singleHandLimit,
          reachFt: spec.reachFt,
        },
      },
    },
  }]);
  if (!created?.id) throw new Error('受擒效果未创建，请核对免疫和模块拦截。');
  const msg = `已对 ${targetActor.name} 施加受擒状态${dcLabel}（来源：${sourceActor.name}）。`;
  env?.ui?.notifications?.info?.(msg);
  return { ok: true, effectId: created?.id, message: msg };
}

export async function applyForcedMovementAssist(params: {
  sourceToken: any;
  targetToken: any;
  spec: ForcedMovementSpec;
  environment?: any;
  force?: boolean;
}): Promise<{ ok: boolean; reason?: string; message: string; destination?: { x: number; y: number }; blocked?: boolean; movedFt?: number; brokenGrapples: string[] }> {
  const { sourceToken, targetToken, spec, force } = params;
  const env = params.environment ?? globalThis;
  if (!isGmUser(env)) {
    const msg = '需要 GM 权限才能执行强制移动辅助。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'gm_required', message: msg, brokenGrapples: [] };
  }
  const targetActor = targetToken?.actor;

  if (!force && exceedsMaxTargetSize(targetActor?.system?.traits?.size, spec.maxTargetSize)) {
    const cap = spec.maxTargetSize ? SIZE_DISPLAY_LABELS[spec.maxTargetSize] : '';
    const msg = `${targetActor?.name ?? '目标'} 体型超过限制（仅限${cap}或更小），未执行强制移动。`;
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'size_exceeded', message: msg, brokenGrapples: [] };
  }

  const { gridSizePx, gridDistanceFt, sceneBounds } = gridMetrics(env);
  const srcBounds = tokenBounds(sourceToken, gridSizePx);
  const tgtBounds = tokenBounds(targetToken, gridSizePx);
  if (!srcBounds || !tgtBounds) {
    const msg = '缺少场上棋子坐标，请先在地图上放置出手者与目标棋子。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'missing_tokens', message: msg, brokenGrapples: [] };
  }

  const scene = env.canvas?.scene;
  if ((scene?.grid?.type != null && scene.grid.type !== 1)
    || [sourceToken, targetToken].some(t => asTokenDoc(t)?.parent?.id && asTokenDoc(t).parent.id !== scene?.id)
    || spec.distanceFt <= 0 || !Number.isInteger(spec.distanceFt / gridDistanceFt)) {
    const message = '仅支持同一场景内的方格整格移动。请由 GM 按实际距离处理。';
    env.ui?.notifications?.warn?.(message);
    return { ok: false, reason: 'unsupported_grid', message, brokenGrapples: [] };
  }
  if (srcBounds.x + (srcBounds.widthPx ?? gridSizePx) / 2 === tgtBounds.x + (tgtBounds.widthPx ?? gridSizePx) / 2
    && srcBounds.y + (srcBounds.heightPx ?? gridSizePx) / 2 === tgtBounds.y + (tgtBounds.heightPx ?? gridSizePx) / 2) {
    const message = '双方棋子中心重叠，无法确定移动方向。';
    env.ui?.notifications?.warn?.(message);
    return { ok: false, reason: 'overlapping_centers', message, brokenGrapples: [] };
  }
  const requestedSquares = Math.max(1, Math.round(spec.distanceFt / gridDistanceFt));
  const path = computeForcedMovePath({
    source: srcBounds,
    target: tgtBounds,
    direction: spec.direction,
    distanceFt: spec.distanceFt,
    gridSizePx,
    gridDistanceFt,
    sceneBounds,
  });

  const halfW = (tgtBounds.widthPx ?? gridSizePx) / 2;
  const halfH = (tgtBounds.heightPx ?? gridSizePx) / 2;
  let destination = { x: tgtBounds.x, y: tgtBounds.y };
  let blocked = path.length < requestedSquares && spec.direction === 'push';

  for (const stepPos of path) {
    const prevCenter = { x: destination.x + halfW, y: destination.y + halfH };
    const nextCenter = { x: stepPos.x + halfW, y: stepPos.y + halfH };
    try {
      if (testMoveCollision(targetToken, prevCenter, nextCenter, env)) {
        blocked = true;
        break;
      }
    } catch (error) {
      const message = '碰撞检测失败，棋子未移动。' + String(error);
      env.ui?.notifications?.warn?.(message);
      return { ok: false, reason: 'collision_unavailable', message, brokenGrapples: [] };
    }
    destination = stepPos;
  }

  const doc = asTokenDoc(targetToken);
  if (destination.x !== tgtBounds.x || destination.y !== tgtBounds.y) {
    await doc.update({ x: destination.x, y: destination.y });
    const actual = tokenBounds(doc, gridSizePx);
    if (!actual) throw new Error('移动后无法读取棋子实际位置。');
    if (actual.x !== destination.x || actual.y !== destination.y) {
      blocked = true;
      destination = { x: actual.x, y: actual.y };
    }
  }

  const brokenGrapples = await checkGrappleDistance(doc, env);

  const movedSquares = Math.max(Math.abs(destination.x - tgtBounds.x), Math.abs(destination.y - tgtBounds.y)) / gridSizePx;
  const movedFt = Number((movedSquares * gridDistanceFt).toFixed(2));
  const verb = spec.direction === 'push' ? '推开' : '拉近';
  const blockNote = blocked ? `（遇墙体或边界阻挡，实际移动 ${movedFt} 尺）` : '';
  const extra = brokenGrapples.length ? `，并自动解除超出触及范围的擒抱（${brokenGrapples.join('、')}）` : '';
  const msg = `已将 ${targetActor?.name ?? '目标'} ${verb} ${movedFt} 尺${blockNote}${extra}。`;
  env?.ui?.notifications?.info?.(msg);
  return { ok: true, destination, blocked, movedFt, brokenGrapples, message: msg };
}

export async function applyOneShotModifierAssist(params: {
  sourceActor?: any;
  sourceItem?: any;
  targetActor: any;
  spec: OneShotModifierSpec;
  environment?: any;
}): Promise<{ ok: boolean; reason?: string; refreshed?: boolean; effectId?: string; message: string }> {
  const { sourceActor, sourceItem, targetActor, spec } = params;
  const env = params.environment ?? globalThis;
  if (!isGmUser(env)) {
    const msg = '需要 GM 权限才能施加一次性修正效果。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'gm_required', message: msg };
  }
  if (!spec.formula) {
    const msg = '该能力缺少可执行的一次性公式修正，请由 GM 手动裁定。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'unsupported_modifier', message: msg };
  }

  const itemKey = String(sourceItem?.system?.identifier || sourceItem?.name || 'one-shot');
  const dedupeKey = `one-shot:${spec.event}:${spec.formula}:${itemKey}`;
  const combat = env?.game?.combat;

  const existing = toArray(targetActor.effects).find(eff => {
    const data = readCombatEffect(eff);
    return data?.kind === 'one-shot' && data.dedupeKey === dedupeKey;
  });

  const display = {
    name: effectName(sourceItem, spec.label.replace('-', '−')),
    ...tokenIcon(env, spec.event + (spec.formula.startsWith('-') ? '-d4' : '-modifier')),
  };
  if (existing && spec.nonStacking) {
    const prev = readCombatEffect(existing)!;
    await existing.update({
      ...display,
      [`flags.${COMBAT_EFFECT_SCOPE}.${COMBAT_EFFECT_FLAG}`]: {
        ...prev,
        remainingUses: 1,
        appliedAt: env.game?.time?.serverTime ?? Date.now(),
        combatId: combat?.id ?? null,
        appliedRound: typeof combat?.round === 'number' ? combat.round : null,
        appliedTurn: typeof combat?.turn === 'number' ? combat.turn : null,
      },
    });
    const msg = `${targetActor.name} 已存在「${spec.label}」（按规则不叠加，已刷新剩余期限）。`;
    env?.ui?.notifications?.info?.(msg);
    return { ok: true, refreshed: true, effectId: existing.id, message: msg };
  }

  const changeEntries: Array<{ key: string; value: string }> = [];
  if (spec.event === 'attack') {
    for (const key of NATIVE_ATTACK_BONUS_KEYS) {
      changeEntries.push({ key, value: spec.formula });
    }
  } else if (spec.event === 'save') {
    changeEntries.push({ key: 'system.rolls.ability.save.bonus', value: spec.formula });
  }

  const [created] = await targetActor.createEmbeddedDocuments('ActiveEffect', [{
    ...display,
    type: 'base',
    disabled: false,
    origin: sourceItem?.uuid ?? sourceActor?.uuid ?? null,
    system: {
      changes: buildV14AddChanges(changeEntries),
    },
    flags: {
      [COMBAT_EFFECT_SCOPE]: {
        [COMBAT_EFFECT_FLAG]: {
          version: 1,
          kind: 'one-shot',
          event: spec.event,
          formula: spec.formula,
          nonStacking: spec.nonStacking,
          dedupeKey,
          remainingUses: 1,
          appliedAt: env.game?.time?.serverTime ?? Date.now(),
          expiry: spec.expiry,
          targetActorUuid: actorIdentity(targetActor),
          sourceActorUuid: sourceActor ? actorIdentity(sourceActor) : null,
          combatId: combat?.id ?? null,
          appliedRound: typeof combat?.round === 'number' ? combat.round : null,
          appliedTurn: typeof combat?.turn === 'number' ? combat.turn : null,
        },
      },
    },
  }]);
  if (!created?.id) throw new Error('一次性修正未创建。');
  const msg = `已对 ${targetActor.name} 施加「${spec.label}」（一次性，掷骰后或到期自动移除）。`;
  env?.ui?.notifications?.info?.(msg);
  return { ok: true, effectId: created?.id, message: msg };
}

export async function applyReactionAcAssist(params: {
  sourceActor?: any;
  sourceItem?: any;
  targetActor: any;
  spec: ReactionAcBonusSpec;
  sourceMessageId?: string;
  attack?: DefenseAttack;
  environment?: any;
}): Promise<{ ok: boolean; reason?: string; effectId?: string; dedupeKey: string; message: string; hit?: boolean; ac?: number }> {
  const { sourceActor, sourceItem, targetActor, spec } = params;
  const env = params.environment ?? globalThis;
  const itemKey = String(sourceItem?.system?.identifier || sourceItem?.name || 'reaction-ac');
  const dedupeKey = `reaction-ac:${itemKey}`;
  if (!isGmUser(env)) {
    const msg = '需要 GM 权限才能施加临时反应 AC 加值。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'gm_required', dedupeKey, message: msg };
  }

  if (spec.scope === 'triggeringAttack') {
    const attack = params.attack;
    if (!attack?.messageId || !Number.isFinite(attack.total) || !Number.isFinite(attack.baseAc)) {
      const message = '需要指定具体的攻击骰和原有效 AC，未修改角色。';
      env.ui?.notifications?.warn?.(message);
      return { ok: false, reason: 'missing_attack', message, dedupeKey };
    }
    // Repeating a review is idempotent: always start from the original AC.
    const { ac, hit } = resolveSingleAttack(attack, spec.bonus);
    const key = [dedupeKey, attack.messageId, attack.ordinal, actorIdentity(targetActor)].join(':');
    const message = targetActor.name + ' · 攻击 ' + attack.total + ' 对本次 AC ' + attack.baseAc + ' + ' + spec.bonus
      + ' = ' + ac + '，' + (attack.critical ? '重击仍命中' : hit ? '仍命中' : '未命中') + '。仅复核此击，请由 GM 结算。';
    env.ui?.notifications?.info?.(message);
    return { ok: true, ac, hit, dedupeKey: key, message };
  }

  const combat = env?.game?.combat;
  const existing = toArray(targetActor.effects).find(eff => {
    const data = readCombatEffect(eff);
    return data?.kind === 'reaction-ac' && data.dedupeKey === dedupeKey;
  });
  if (existing && spec.nonStacking) {
    const msg = `${targetActor.name} 已有同类反应 AC 加值（+${spec.bonus}），按规则同一次攻击不可叠加。`;
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'non_stacking', dedupeKey, message: msg };
  }

  const [created] = await targetActor.createEmbeddedDocuments('ActiveEffect', [{
    name: effectName(sourceItem, 'AC +' + spec.bonus),
    type: 'base',
    ...tokenIcon(env, 'shield'),
    disabled: false,
    origin: sourceItem?.uuid ?? sourceActor?.uuid ?? null,
    system: {
      changes: buildV14AddChanges([{ key: 'system.attributes.ac.bonus', value: `+${spec.bonus}` }]),
    },
    flags: {
      [COMBAT_EFFECT_SCOPE]: {
        [COMBAT_EFFECT_FLAG]: {
          version: 1,
          kind: 'reaction-ac',
          sourceMessageId: params.sourceMessageId ?? null,
          sourceItemId: sourceItem?.id ?? null,
          bonus: spec.bonus,
          scope: spec.scope,
          nonStacking: spec.nonStacking,
          dedupeKey,
          sourceActorUuid: sourceActor ? actorIdentity(sourceActor) : null,
          combatId: combat?.id ?? null,
          appliedRound: typeof combat?.round === 'number' ? combat.round : null,
          appliedTurn: typeof combat?.turn === 'number' ? combat.turn : null,
        },
      },
    },
  }]);
  if (!created?.id) throw new Error('临时 AC 效果未创建。');
  const msg = `已为 ${targetActor.name} 临时增加 AC +${spec.bonus}（来源下回合开始清理，亦可手动移除）。`;
  env?.ui?.notifications?.info?.(msg);
  return { ok: true, effectId: created?.id, dedupeKey, message: msg };
}

export async function removeReactionAcAssist(targetActor: any, dedupeKey?: string, environment?: any): Promise<number> {
  const env = environment ?? globalThis;
  if (!isGmUser(env)) {
    env?.ui?.notifications?.warn?.('需要 GM 权限才能移除临时反应 AC 加值。');
    return 0;
  }
  const ids = toArray(targetActor?.effects)
    .filter(eff => {
      const data = readCombatEffect(eff);
      return data?.kind === 'reaction-ac' && (!dedupeKey || data.dedupeKey === dedupeKey);
    })
    .map(eff => eff.id);
  const deleted = await safeDeleteEffects(targetActor, ids, env);
  if (deleted.length) {
    env?.ui?.notifications?.info?.(`已移除 ${targetActor.name} 的临时反应 AC 加值。`);
  }
  return deleted.length;
}

export async function applyRepeatSaveAssist(params: {
  sourceActor?: any;
  sourceItem?: any;
  targetActor: any;
  spec: RepeatSaveSpec;
  effectId?: string;
  environment?: any;
}): Promise<{ ok: boolean; reason?: string; alreadyActive?: boolean; effectId?: string; message: string }> {
  const { sourceActor, sourceItem, targetActor, spec } = params;
  const env = params.environment ?? globalThis;
  if (!isGmUser(env)) {
    const msg = '需要 GM 权限才能添加重复豁免提醒。';
    env?.ui?.notifications?.warn?.(msg);
    return { ok: false, reason: 'gm_required', message: msg };
  }
  const itemKey = String(sourceItem?.uuid || sourceItem?.system?.identifier || sourceItem?.name || 'repeat-save');
  const candidates = toArray(targetActor.effects).filter(e => {
    if (e.flags?.dae?.autoCreated || !toArray(e.statuses).length) return false;
    if (params.effectId) return e.id === params.effectId;
    const origin = e.system?.origin?.activity || e.system?.origin?.item || e.origin;
    return sourceItem?.uuid && (origin === sourceItem.uuid || origin?.startsWith(sourceItem.uuid+'.Activity.'));
  });
  if (candidates.length === 1) {
    const main = candidates[0];
    const prior = repeatBinding(main);
    const secondary = readCombatEffect(main)?.kind==='grapple';
    if (prior && prior.kind !== 'repeat-save' && !secondary) throw new Error('该状态已有其他自动处理规则。');
    if (prior?.sourceItemUuid && sourceItem?.uuid && prior.sourceItemUuid!==sourceItem.uuid) throw new Error('状态来源不匹配。');
    const same = prior?.kind==='repeat-save' && prior.ability===spec.ability && prior.dc===spec.dc && prior.timing===spec.timing;
    if (!same) await main.update({['flags.'+COMBAT_EFFECT_SCOPE+(secondary?'.repeatSave':'.combatEffect')]:{
      version:1,kind:'repeat-save',...spec,label:sourceItem?.name ?? '持续效果',bound:true,
      revision:Date.now(),sourceItemUuid:sourceItem?.uuid,sourceActorUuid:sourceActor?.uuid
    }});
    return {ok:true,effectId:main.id,alreadyActive:!!prior,message:'已关联主状态'};
  }
  if (params.effectId || candidates.length || toArray(sourceItem?.effects).some(e=>toArray(e.statuses).length)) {
    throw new Error('请先施加对应状态，并确认唯一的效果来源。');
  }
  const dedupeKey = `repeat-save:${spec.ability}:${spec.dc}:${spec.timing}:${itemKey}`;
  const combat = env?.game?.combat;

  const existing = toArray(targetActor?.effects).find(eff => {
    const data = readCombatEffect(eff);
    return data?.kind === 'repeat-save' && data.dedupeKey === dedupeKey;
  });
  if (existing) {
    return { ok: true, alreadyActive: true, effectId: existing.id, message: `${targetActor.name} 已存在该重复豁免提醒。` };
  }

  const timingLabel = spec.timing === 'turnStart' ? '回合开始' : '回合结束';
  const abilityZh = ABILITY_ZH_LABELS[spec.ability] ?? spec.ability.toUpperCase();
  const label = effectName(sourceItem, `${timingLabel} ${abilityZh}豁免`);
  const [created] = await targetActor.createEmbeddedDocuments('ActiveEffect', [{
    name: label,
    type: 'base',
    ...tokenIcon(env, 'hourglass'),
    disabled: false,
    origin: sourceItem?.uuid ?? sourceActor?.uuid ?? null,
    system: { changes: [] },
    flags: {
      [COMBAT_EFFECT_SCOPE]: {
        [COMBAT_EFFECT_FLAG]: {
          version: 1,
          kind: 'repeat-save',
          dc: spec.dc,
          ability: spec.ability,
          timing: spec.timing,
          dedupeKey,
          label: String(sourceItem?.name ?? '持续效果'),
          sourceActorUuid: sourceActor ? actorIdentity(sourceActor) : null,
          combatId: combat?.id ?? null,
          appliedRound: typeof combat?.round === 'number' ? combat.round : null,
          appliedTurn: typeof combat?.turn === 'number' ? combat.turn : null,
        },
      },
    },
  }]);
  if (!created?.id) throw new Error('重复豁免提醒未创建。');
  const msg = `已为 ${targetActor.name} 添加${timingLabel}重复豁免提醒（${abilityZh}）。`;
  env?.ui?.notifications?.info?.(msg);
  return { ok: true, effectId: created?.id, message: msg };
}

export async function consumeOneShotEffectsForEvent(
  actor: any,
  event: 'attack' | 'save',
  environment?: any,
  rolledAt?: number,
): Promise<string[]> {
  const env = environment ?? globalThis;
  if (!actor || !isPrimaryGm(env)) return [];
  const consumed: string[] = [];
  const toDelete: string[] = [];
  for (const effect of toArray(actor.effects)) {
    const data = readCombatEffect(effect);
    if (!data || data.kind !== 'one-shot' || data.event !== event || effect.disabled || effect.isSuppressed) continue;
    if (rolledAt !== undefined && rolledAt < data.appliedAt) continue;
    const remaining = Number(data.remainingUses ?? 1) - 1;
    if (remaining <= 0) {
      toDelete.push(effect.id);
      consumed.push(String(effect.name ?? '一次性效果'));
    } else {
      await effect.update({ [`flags.${COMBAT_EFFECT_SCOPE}.${COMBAT_EFFECT_FLAG}.remainingUses`]: remaining });
    }
  }
  const deleted = await safeDeleteEffects(actor, toDelete, env);
  if (deleted.length) {
    env?.ui?.notifications?.info?.(`${actor.name} 已自动消耗一次性效果：${consumed.join('、')}。`);
    return consumed;
  }
  return [];
}

function compareTurnPosition(
  aRound: number | null | undefined,
  aTurn: number | null | undefined,
  bRound: number | null | undefined,
  bTurn: number | null | undefined,
): number | undefined {
  if (typeof aRound !== 'number' || typeof bRound !== 'number') return undefined;
  if (aRound !== bRound) return aRound - bRound;
  const at = typeof aTurn === 'number' ? aTurn : 0;
  const bt = typeof bTurn === 'number' ? bTurn : 0;
  return at - bt;
}

export interface CombatTurnTransition {
  previousRound?: number | null;
  previousTurn?: number | null;
  currentRound?: number | null;
  currentTurn?: number | null;
}

export async function handleCombatTurnAdvance(
  combat: any,
  previousActorUuid: string | undefined,
  currentActorUuid: string | undefined,
  environment: any,
  transition?: CombatTurnTransition,
): Promise<{ expired: string[]; repeatSaveReminders: string[] }> {
  const expired: string[] = [];
  const repeatSaveReminders: string[] = [];
  if (!isPrimaryGm(environment)) return { expired, repeatSaveReminders };

  const prevRound = transition?.previousRound ?? combat?.previous?.round ?? null;
  const prevTurn = transition?.previousTurn ?? combat?.previous?.turn ?? null;
  const currRound = transition?.currentRound ?? combat?.current?.round ?? combat?.round ?? null;
  const currTurn = transition?.currentTurn ?? combat?.current?.turn ?? combat?.turn ?? null;

  const direction = compareTurnPosition(currRound, currTurn, prevRound, prevTurn);
  if (direction !== undefined && direction <= 0) {
    // Combat rewound (e.g. "Previous Turn") or non-advancing update — never expire or remind.
    return { expired, repeatSaveReminders };
  }

  for (const actor of collectWorldAndSceneActors(environment)) {
    const actorUuid = actorIdentity(actor);
    const deleteIds: string[] = [];
    const deleteNames: string[] = [];
    for (const effect of toArray(actor.effects)) {
      const data = repeatBinding(effect);
      if (!data) continue;
      if (data.combatId && combat?.id && data.combatId !== combat.id) continue;

      const appliedRound = typeof data.appliedRound === 'number' ? data.appliedRound : null;
      const appliedTurn = typeof data.appliedTurn === 'number' ? data.appliedTurn : null;

      if (data.kind === 'reaction-ac') {
        const passedAppliedForStart = compareTurnPosition(currRound, currTurn, appliedRound, appliedTurn);
        const shouldExpire =
          data.scope === 'triggeringAttack'
          || (data.scope === 'untilStartOfNextTurn'
            && currentActorUuid
            && data.sourceActorUuid === currentActorUuid
            && (passedAppliedForStart === undefined || passedAppliedForStart > 0));
        if (shouldExpire) {
          deleteIds.push(effect.id);
          deleteNames.push(`${actor.name}: ${effect.name}`);
        }
      } else if (data.kind === 'one-shot') {
        const prevAfterApplied = compareTurnPosition(prevRound, prevTurn, appliedRound, appliedTurn);
        const currAfterApplied = compareTurnPosition(currRound, currTurn, appliedRound, appliedTurn);
        const endTurnEligible = prevAfterApplied === undefined || prevAfterApplied > 0;
        const startTurnEligible = currAfterApplied === undefined || currAfterApplied > 0;

        const shouldExpire =
          (data.expiry === 'endOfTargetNextTurn' && endTurnEligible && previousActorUuid && actorUuid === previousActorUuid)
          || (data.expiry === 'startOfTargetNextTurn' && startTurnEligible && currentActorUuid && actorUuid === currentActorUuid)
          || (data.expiry === 'endOfSourceNextTurn' && endTurnEligible && previousActorUuid && data.sourceActorUuid === previousActorUuid)
          || (data.expiry === 'nextTurn' && endTurnEligible && previousActorUuid && actorUuid === previousActorUuid);
        if (shouldExpire) {
          deleteIds.push(effect.id);
          deleteNames.push(`${actor.name}: ${effect.name}`);
        }
      } else if (data.kind === 'repeat-save') {
        const shouldRemind =
          (data.timing === 'turnEnd' && previousActorUuid && actorUuid === previousActorUuid)
          || (data.timing === 'turnStart' && currentActorUuid && actorUuid === currentActorUuid);
        if (shouldRemind && !effect.disabled && !effect.isSuppressed && !effect.isExpired && !effect.duration?.expired && environment.game.settings?.get?.(COMBAT_EFFECT_SCOPE,'repeatSavePrompts') !== false) {
          const abilityCode = String(data.ability ?? '').toLowerCase() as RepeatSaveSpec['ability'];
          const abilityLabel = ABILITY_ZH_LABELS[abilityCode] ?? String(data.ability).toUpperCase();
          repeatSaveReminders.push(`${actor.name} · ${abilityLabel}重复豁免`);
          await sendRepeatSave(environment, actor, effect, combat);
        }
      }
    }
    const deleted = await safeDeleteEffects(actor, deleteIds, environment);
    if (deleted.length) {
      const deletedSet = new Set(deleted);
      for (let i = 0; i < deleteIds.length; i++) {
        if (deletedSet.has(String(deleteIds[i]))) expired.push(deleteNames[i]!);
      }
    }
  }


  return { expired, repeatSaveReminders };
}

function resolveChatRollingActor(message: any, environment: any): any {
  const speakerToken = resolveSpeakerToken(message, environment);
  if (message?.speaker?.token) return speakerToken?.actor;
  const midiUuid = message?.flags?.['midi-qol']?.actorUuid;
  if (midiUuid) {
    const matched = collectWorldAndSceneActors(environment).find(a => a?.uuid === midiUuid);
    if (matched) return matched;
  }
  if (message?.speaker?.actor) {
    return environment?.game?.actors?.get?.(message.speaker.actor)
      ?? toArray(environment?.game?.actors).find(a => a?.id === message.speaker.actor);
  }
  return undefined;
}

/** One owner for a chat operation. Never infer ownership from translated text. */
export function renderCombatRuleAssist(message:any, html:any, environment:any=globalThis):void {
  if (message?.isContentVisible === false) return;
  const root:HTMLElement|undefined = html?.querySelector ? html : html?.[0];
  if (!root) return;
  const gm = isGmUser(environment);
  // Apply privacy before the controls-only guard, including cards without a
  // Midi button and collapsed summaries that may become visible later.
  if (!gm) hideGmAttackDetails(message, root);
  if (root.hidden) return;
  // Midi renders bulk Apply for observers too, but only the author or a GM can use it.
  if (!gm && !(message?.type === 'usage' && message.author?.isGM
    && root.querySelector('button[data-action="midiApplyEffects"]'))) return;
  const item = message?.getAssociatedItem?.();
  if (!isForgeCombatItem(item)) return;
  const activity = message.getAssociatedActivity?.();
  const spec = extractCombatRuleAssist(item,activity);
  const groups = item.effects?.get && item.system?.activities?.values
    ? conditionEffectGroups(item,activity) : [];
  const boss = 'fvtt-boss-combat-reminders';
  const bindings = environment.game.modules?.get?.(boss)?.active && !item.actor?.flags?.[boss]?.disabled
    ? item.flags?.[boss]?.bloodiedAttacks : undefined;
  const binding = bindings?.[activity?.id] ?? (activity?.id
    ? Object.values<any>(bindings ?? {}).find(entry=>entry?.variant?.id===activity.id) : undefined);
  const rider = binding?.rider;
  const owned = groups.flatMap(g=>g.effects.map(effect=>({activity:g.activity,effect})));
  const hasGrapple = (e:any) => toArray(e.statuses).includes('grappled');
  const pure = (e:any) => hasGrapple(e) && toArray(e.statuses).length===1
    // Core 14's ExtendedNumberField represents an unlimited (null) duration as Infinity.
    && !e.system?.changes?.length && !Number.isFinite(e.duration?.value);
  const grappleTemplates = toArray(item.effects).filter(hasGrapple);
  const delegated = (e:any) => !!rider?.effectId && e.id===rider.effectId;
  const managed = owned.filter(({effect})=>!delegated(effect));
  // Native automated, composite, other-activity and bloodied effects have their own lifecycle.
  const linkedGrapples = managed.filter(({effect})=>hasGrapple(effect));
  if (grappleTemplates.length && (linkedGrapples.length!==1 || !pure(linkedGrapples[0]!.effect))) delete spec.grapple;
  const nativeAvailable = managed.length > 0 && typeof (root.ownerDocument.createElement('effect-application') as any)._applyEffectToActor === 'function';
  const taken = managed.filter(({effect})=>nativeAvailable || (spec.grapple && pure(effect)));
  const cards = attackCards(message,activity);
  if (!cards.length) return;
  const handled = taken.map(e=>e.effect);
  if (message.type === 'usage') excludeMidiConditionButtons(root, activity, handled);
  if (!gm) return;
  // Don't remove a delegated native fallback on merged Midi cards. Boss Combat
  // Reminders supplies a settlement only on separate attack messages.
  const merged = message.type === 'usage' && attackRolls(message).length > 0 && !message.getAssociatedRolls?.('attack')?.length;
  if (!merged && cards.some(card=>card.type==='attack')) handled.push(...owned.filter(({effect})=>delegated(effect)).map(e=>e.effect));
  excludeOwnedEffects(root, handled);
  const container = root.querySelector<HTMLElement>('.message-content') ?? root;
  if (container.querySelector('[data-forge-combat-assist]')) return;
  if (message.flags?.['midi-qol']?.undone || message.getOriginatingMessage?.()?.flags?.['midi-qol']?.undone) return;
  if (merged && rider && !container.querySelector('[data-forge-bloodied-note], [data-bcr-bloodied-apply]')) {
    const note=root.ownerDocument.createElement('small');
    note.dataset.forgeBloodiedNote='true';
    const riderName = item.effects?.get?.(rider.effectId)?.name ?? item.system.activities?.get?.(rider.activityId)?.name;
    note.textContent='GM · 浴血附效'+(riderName?'「'+riderName+'」':'')+'需核对浴血和本次命中。合并卡无独立结算时，请按原文手动处理。';
    container.append(note);
  }
  for (const card of cards) {
    const speaker = resolveSpeakerToken(card,environment);
    const sourceActor = speaker?.actor ?? item.actor;
    const sourceToken = () => {
      const token = card.speaker?.token ? resolveSpeakerToken(card,environment) : resolveSourceToken(sourceActor,environment);
      if (!token || token.parent?.id && token.parent.id!==environment.canvas?.scene?.id
        || !sameActor(token.actor,sourceActor)) throw new Error('请从当前场景的指定来源棋子重新发起。');
      return token;
    };
    const actions:CardAction[]=[];
    const base = {sourceActor,sourceItem:item,environment};
    const release = (kind:string) => async (token:any,effect:any) => {
      const data = readCombatEffect(effect);
      if (!data || data.kind!==kind || data.sourceActorUuid!==actorIdentity(sourceActor)
        || data.sourceMessageId!==card.id || data.sourceItemId!==item.id
        || (kind==='grapple' && (data.targetTokenUuid!==token.uuid || data.sourceTokenUuid!==sourceToken().uuid))) {
        throw new Error('无法核对此次效果的来源，未解除。');
      }
      await safeDeleteEffects(token.actor,[effect.id],environment);
    };
    const ruleHint = (effect:any) => {
      const rule=effect?.flags?.fvttJsonGenerator?.conditionLifecycle;
      const description=String(effect?.description ?? '').replace(/<[^>]*>/gu,' ').trim();
      const notes=[description, rule?.sourceText, rule?.condition,rule?.duration].filter((s):s is string=>typeof s==='string' && !!s.trim());
      return notes.filter((s,i)=>!notes.slice(0,i).some(previous=>previous.includes(s))).join(' ');
    };
    const mainTemplate = spec.repeatSave && repeatSaveTemplate(item);
    const g = spec.grapple;
    if (g) actions.push({
      id:'apply-grapple',label:'施加受擒',detail:g.escapeDc ? '逃脱 DC '+g.escapeDc : undefined,
      hint:ruleHint(linkedGrapples[0]?.effect),limit:g.maxTargetSize,done:'已受擒',releaseLabel:'解除本次擒抱',release:release('grapple'),
      run:async token=>{
        const result=await applyGrappleAssist({...base,spec:g,sourceToken:sourceToken(),targetActor:token.actor,
          targetToken:token,sourceMessageId:card.id});
        if (result.ok && result.effectId && spec.repeatSave && mainTemplate && linkedGrapples[0]?.effect.id===mainTemplate.id) {
          await applyRepeatSaveAssist({...base,targetActor:token.actor,spec:spec.repeatSave,effectId:result.effectId});
        }
        return result;
      },
    });
    for (const {effect,activity:group} of taken) {
      if (g && pure(effect)) continue;
      const name = String(effect.name ?? '状态');
      const hint = ruleHint(effect);
      actions.push({id:'condition-'+group.id+'-'+effect.id,
        label:'施加'+name,done:'已施加'+name,hint,limit:conditionSizeLimit(effect.flags.fvttJsonGenerator.conditionLifecycle.sourceText || hint,effect),
        run:async token=>{
          const result=await applyCardCondition(message,root.ownerDocument,effect,token.actor,environment);
          if (result.ok && result.effectId && spec.repeatSave && mainTemplate?.id===effect.id) {
            await applyRepeatSaveAssist({...base,targetActor:token.actor,spec:spec.repeatSave,effectId:result.effectId});
          }
          return result;
        }});
    }
    const move=spec.forcedMovement;
    if (move) {
      const verb=move.direction==='push'?'推开':'拉近';
      actions.push({id:'forced-move',label:verb+' '+move.distanceFt+' 尺',limit:move.maxTargetSize,done:'已'+verb,
        run:token=>applyForcedMovementAssist({sourceToken:sourceToken(),targetToken:token,spec:move,environment})});
    }
    const once=spec.oneShotModifier;
    if (once) actions.push({id:'apply-one-shot',label:once.label,detail:once.nonStacking?'不叠加':undefined,
      done:once.label+' · 等待触发',run:token=>applyOneShotModifierAssist({...base,spec:once,targetActor:token.actor})});
    const ac=spec.reactionAcBonus;
    if (ac) {
      const review=ac.scope==='triggeringAttack';
      actions.push({id:'apply-reaction-ac',label:(review?'复核本次攻击 AC +':'临时 AC +')+ac.bonus,
        done:'临时 AC +'+ac.bonus,review,self:!ac.allyTarget,releaseLabel:'移除临时 AC',release:release('reaction-ac'),
        run:async token=>{
          const attack=review ? await selectDefenseAttack(environment,token.actor,ac.bonus,token.uuid) : undefined;
          if (review && !attack) return;
          return applyReactionAcAssist({...base,spec:ac,attack,targetActor:token.actor,sourceMessageId:card.id});
        }});
    }
    const save=spec.repeatSave;
    if (save && !toArray(item.effects).some(e=>toArray(e.statuses).length)) actions.push({id:'apply-repeat-save',label:(save.timing==='turnStart'?'回合开始':'回合结束')+'重复豁免',
      detail:ABILITY_ZH_LABELS[save.ability],done:'已添加豁免提醒',
      run:token=>applyRepeatSaveAssist({...base,spec:save,targetActor:token.actor})});
    mountCombatCard(container,card,activity,actions,speaker ?? {actor:sourceActor},environment);
  }
}

export function installCombatAutomationRuntime(environment: any = globalThis): void {
  if (!environment?.Hooks?.on || installedEnvironments.has(environment)) return;
  installedEnvironments.add(environment);
  installRepeatSaveHooks(environment,()=>isPrimaryGm(environment));

  observeCombatRolls(environment, message => resolveChatRollingActor(message, environment), (actor, event, time) => {
    if (!isPrimaryGm(environment)) return;
    runSafely(environment, '一次性效果消耗', () => consumeOneShotEffectsForEvent(actor, event, environment, time));
  });

  environment.Hooks.on('updateToken', (token: any, changes: any) => {
    if (!isPrimaryGm(environment) || (changes?.x === undefined && changes?.y === undefined)) return;
    runSafely(environment, '检查擒抱距离', () => checkGrappleDistance(token, environment));
  });

  environment.Hooks.on('updateActor', (actor: any, changes: any) => {
    if (!isPrimaryGm(environment)) return;
    const nextHp = changes?.system?.attributes?.hp?.value;
    if (nextHp !== undefined && Number(nextHp) <= 0) {
      runSafely(environment, 'HP 归零自动解除擒抱', () => releaseGrapplesBySource(actorIdentity(actor), environment, {
        sourceTokenUuid: actor?.token?.uuid ?? null,
        reason: `${actor.name} 生命值归零`,
      }));
    }
  });

  environment.Hooks.on('updateActiveEffect', (effect:any, changes:any) => {
    if (isGmUser(environment) && (changes.disabled !== undefined || changes.duration?.expired !== undefined))
      endCardEffect(environment.document, effect, true);
  });
  environment.Hooks.on('deleteActiveEffect', (effect:any) => {
    if (isGmUser(environment)) endCardEffect(environment.document, effect);
  });
  environment.Hooks.on('createActiveEffect', (effect: any) => {
    if (!isPrimaryGm(environment)) return;
    const statuses = toArray(effect?.statuses).map(s => String(s).toLowerCase());
    if (!statuses.some(s => INCAPACITATING_STATUSES.has(s))) return;
    const parent = effect?.parent;
    if (parent?.uuid || parent?.id) {
      runSafely(environment, '失能状态自动解除擒抱', () => releaseGrapplesBySource(actorIdentity(parent), environment, {
        sourceTokenUuid: parent?.token?.uuid ?? null,
        reason: `${parent.name} 陷入失能类状态`,
      }));
    }
  });

  environment.Hooks.on('updateCombat', (combat: any, changed: any) => {
    if (!isPrimaryGm(environment)) return;
    if (changed?.turn === undefined && changed?.round === undefined) return;
    const prevId = combat?.previous?.combatantId;
    const currId = combat?.current?.combatantId ?? combat?.combatant?.id;
    if (prevId && prevId === currId && combat.previous.round === (combat.current?.round ?? combat.round)) return;
    const prevCombatant = prevId ? combat?.combatants?.get?.(prevId) : undefined;
    const currCombatant = currId ? combat?.combatants?.get?.(currId) : combat?.combatant;
    runSafely(environment, '回合切换状态维护', () => handleCombatTurnAdvance(
      combat,
      prevCombatant?.actor?.uuid ?? prevCombatant?.actorId,
      currCombatant?.actor?.uuid ?? currCombatant?.actorId,
      environment,
      {
        previousRound: combat?.previous?.round ?? null,
        previousTurn: combat?.previous?.turn ?? null,
        currentRound: combat?.current?.round ?? combat?.round ?? null,
        currentTurn: combat?.current?.turn ?? combat?.turn ?? null,
      },
    ));
  });
}
