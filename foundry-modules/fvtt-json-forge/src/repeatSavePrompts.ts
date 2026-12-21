import { completedRoll } from './combatRollEvents';
import { extractCombatRuleAssist, isForgeCombatItem } from './combatRuleHelpers';

const scope = 'fvtt-json-forge';
const labels: Record<string, string> = { str:'力量', dex:'敏捷', con:'体质', int:'智力', wis:'感知', cha:'魅力' };
const values = (c: any): any[] => Array.from(c?.values?.() ?? c ?? []);
const enabled = (env: any, key: string) => env.game.settings?.get?.(scope, key) !== false;
const prompt = (m: any) => m?.author?.isGM && m.flags?.[scope]?.repeatPrompt;
export const repeatBinding = (effect: any) => effect?.flags?.[scope]?.repeatSave ?? effect?.flags?.[scope]?.combatEffect;
const binding = repeatBinding;
const version = (effect:any) => JSON.stringify([effect?._source?.start, effect?.system?.origin?.message, binding(effect)?.revision]);
const inactive = (effect:any) => effect?.disabled || effect?.isSuppressed || effect?.duration?.expired || effect?.isExpired;
const pending = new Set<string>();

export function registerRepeatSaveSettings(env: any) {
  for (const [key, name, hint] of [
    ['repeatSavePrompts', 'Forge · 重复豁免提醒', '回合开始或结束时发送可点击的私密豁免卡。关闭后保留状态，不再发送提醒。'],
    ['repeatSaveNotifyGM', 'Forge · GM 也接收玩家角色的重复豁免', '按角色的明确所有者权限判断。关闭后仅通知这些玩家。没有玩家所有者时仍通知 GM。'],
  ] as const) env.game.settings.register(scope, key, {name, hint, scope:'world', config:true, type:Boolean, default:true});
}

export function recipients(actor: any, env: any) {
  const users = values(env.game.users);
  const owners = users.filter(u => !u.isGM && actor.ownership?.[u.id] === (env.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3));
  const gm = !owners.length || enabled(env, 'repeatSaveNotifyGM');
  return [...owners, ...(gm ? users.filter(u=>u.isGM) : [])].map(u=>u.id);
}

function live(effect: any) {
  return effect && !inactive(effect) && binding(effect)?.kind === 'repeat-save';
}

function lookup(env: any, uuid: string) {
  return env.fromUuidSync?.(uuid);
}

function openCards(env: any, uuid: string) {
  return values(env.game.messages).filter(m => {
    const p = prompt(m);
    return p && p.effect === uuid && !p.result;
  });
}

export async function closeRepeatCards(env: any, uuid: string) {
  for (const m of openCards(env, uuid)) {
    if (!pending.has(m.id)) await m.update({['flags.'+scope+'.repeatPrompt.result']:'ended'});
  }
}

export async function sendRepeatSave(env: any, actor: any, effect: any, combat: any) {
  if (!live(effect) || !enabled(env, 'repeatSavePrompts') || !env.ChatMessage?.create) return;
  await sendPrompt(env,actor,effect.uuid,version(effect),binding(effect),combat);
}

// Encounter automation can have several independent claims on a single
// native icon. Only its controller may release the matching claim.
type ClaimResolver = (p:any) => {dc:number; remove:()=>Promise<void>} | undefined;
const claimResolvers = new Set<ClaimResolver>();
export function registerClaimResolver(resolve: ClaimResolver) {
  claimResolvers.add(resolve);
  return () => claimResolvers.delete(resolve);
}

export async function sendPrompt(env:any,actor:any,effectId:string,stamp:string,data:any,combat:any,group?:string) {
  if (!enabled(env,'repeatSavePrompts')) return;
  const turn = [combat.id,combat.round,combat.turn,data.timing].join(':');
  if (values(env.game.messages).some(m=>{
    const card=prompt(m);
    return card && card.turn===turn && card.effect===effectId && card.version===stamp;
  })) return;
  const whisper = recipients(actor,env);
  if (!whisper.length) return;
  await closeRepeatCards(env,effectId);
  const name = String(data.label || '持续效果').replace(/(?:DC|难度等级)\s*[:：]?\s*\d+/giu,'').trim();
  const meta = { effect:effectId, version:stamp, ...(group ? {group} : {}), actor:actor.uuid, ability:data.ability, timing:data.timing,
    name, target:actor.name, turn, combat:combat.id };
  await env.ChatMessage.create({ whisper, content:'<div class="forge-repeat-prompt">重复豁免</div>',
    flags:{[scope]:{repeatPrompt:meta}} });
}

function activeClaim(env:any, actor:any, p:any) {
  if (env.game.user.isGM) return [...claimResolvers].some(resolve=>!!resolve(p));
  const raw=actor.flags?.[scope]?.encounterAutomation;
  const packets=raw?.packages?.length ? raw.packages : [raw];
  return packets.some((pack:any)=>{
    const map=pack?.fixedNativeClaims;
    return [...Object.values(map ?? {}),...Object.values(map?.configured ?? {})]
      .some(group=>Array.isArray(group) && group.some(claim=>claim.groupId===p.group && claim.lifecycle?.lastTurnKey===p.version));
  });
}

function allowed(env: any, m: any, user: any) {
  const p = prompt(m);
  const actor = p && lookup(env,p.actor);
  const effect = p && !p.group && lookup(env,p.effect);
  return !!(actor && user && m.whisper?.includes(user.id) && recipients(actor,env).includes(user.id)
    && enabled(env,'repeatSavePrompts') && (p.group ? activeClaim(env,actor,p) : live(effect) && version(effect)===p.version) && !p.result);
}

export function renderRepeatSave(env: any, m: any, html: any) {
  const p = prompt(m);
  const root = html?.querySelector ? html : html?.[0];
  if (!p || !root) return;
  // Foundry normally also shows a whisper to its sender.
  if (!m.whisper?.includes(env.game.user.id)) { root.hidden=true; return; }
  if (m.isContentVisible === false) return;
  const body = root.querySelector('.message-content');
  if (!body) return;
  const doc = body.ownerDocument;
  const box = doc.createElement('section');
  box.className='forge-repeat-prompt';
  const title = doc.createElement('strong');
  title.textContent = p.name + ' · ' + (p.timing==='turnStart'?'回合开始':'回合结束');
  const target = doc.createElement('div');
  target.textContent = p.target + ' · ' + labels[p.ability] + '豁免';
  const button = doc.createElement('button');
  button.type='button';
  button.disabled = !allowed(env,m,env.game.user);
  button.textContent = p.result==='success' ? '豁免成功 · 已解除' : p.result==='failure' ? '豁免失败 · 状态保留'
    : button.disabled ? '提醒已结束' : '进行'+labels[p.ability]+'豁免';
  button.addEventListener('click',async()=>{
    if (button.disabled || !allowed(env,m,env.game.user)) return;
    button.disabled=true;
    try {
      const actor = lookup(env,p.actor);
      const rolls = await actor.rollSavingThrow({ability:p.ability}, {}, {
        data:{ flags:{[scope]:{repeatAnswer:m.id}}, whisper:m.whisper },
      });
      if (!rolls?.length && allowed(env,m,env.game.user)) button.disabled=false;
    } catch (error) {
      button.disabled=false;
      env.ui.notifications.error('重复豁免掷骰失败，请重试。');
      env.console.error(error);
    }
  });
  box.append(title,target,button);
  body.replaceChildren(box);
}

export async function resolveRepeatSave(env: any, answer: any) {
  const id = answer.flags?.[scope]?.repeatAnswer;
  if (!id || pending.has(id) || answer.type!=='save') return;
  const m = env.game.messages.get(id);
  const p = prompt(m);
  if (!p || !allowed(env,m,answer.author) || answer.system?.ability!==p.ability) return;
  const actor = lookup(env,p.actor);
  const effect = !p.group && lookup(env,p.effect);
  const claim = p.group && Array.from(claimResolvers,resolve=>resolve(p)).find(Boolean);
  if (p.group ? !claim : effect?.parent?.uuid!==actor.uuid) return;
  const roll = answer.rolls?.find(completedRoll);
  const speaker = answer.speaker;
  if (!roll || !speaker || speaker.actor!==actor.id
    || (actor.isToken && (speaker.token!==actor.token.id || speaker.scene!==actor.token.parent.id))) return;
  pending.add(id);
  try {
    const passed = roll.total >= (claim ? claim.dc : binding(effect).dc);
    if (passed) await (claim ? claim.remove() : effect.delete());
    await m.update({['flags.'+scope+'.repeatPrompt.result']:passed?'success':'failure'});
  } finally { pending.delete(id); }
}

// Keep a reminder on the original application itself. Never attach to the
// static status projection created by DAE or to an unrelated same-name effect.
export function repeatSaveTemplate(item:any) {
  const activities=values(item?.system?.activities);
  const saves=activities.filter(a=>a.type==='save');
  if (saves.length>1) return;
  const all=activities.flatMap(a=>values(a.effects).map(link=>link._id));
  const linked=saves.length ? values(saves[0].effects).map(link=>link._id) : [];
  const related = saves.length && !linked.length
    ? activities.filter(a=>a.otherActivityId && [saves[0].id,saves[0].identifier].includes(a.otherActivityId))
        .flatMap(a=>values(a.effects).map(l=>l._id))
    : all;
  const candidates=values(item?.effects).filter(e=>!e.transfer && values(e.statuses).length
    && (linked.length ? linked : related).includes(e.id));
  return candidates.length===1 ? candidates[0] : undefined;
}

export function bindRepeatOnCreate(env: any, effect: any) {
  if (!env.game.user?.isGM || effect.parent?.documentName==='Item' || !effect.parent?.effects
    || effect.flags?.dae?.autoCreated || binding(effect)) return;
  const origin = effect.system?.origin;
  const ref = origin?.activity || origin?.item || effect.origin;
  if (!ref || !values(effect.statuses).length) return;
  const source = lookup(env,ref);
  const item = source?.item ?? source;
  if (!item?.system?.activities || !isForgeCombatItem(item)) return;
  const save = extractCombatRuleAssist(item).repeatSave;
  if (!save) return;
  const profile = origin?.profile ?? effect._stats?.duplicateSource?.split('.ActiveEffect.')[1];
  const template = repeatSaveTemplate(item);
  if (!template || (profile && template.id!==profile)
    || !values(template.statuses).some(s=>values(effect.statuses).includes(s))) return;
  effect.updateSource({['flags.'+scope+'.combatEffect']:{version:1,kind:'repeat-save',...save,
    label:item.name,sourceItemUuid:item.uuid,sourceActorUuid:item.actor?.uuid, bound:true}});
}

export function installRepeatSaveHooks(env: any, primary: ()=>boolean) {
  env.Hooks.on('preCreateActiveEffect',(effect:any)=>bindRepeatOnCreate(env,effect));
  env.Hooks.on('createChatMessage',(m:any)=>{
    if (primary()) void resolveRepeatSave(env,m).catch(error=>env.console.error('Forge 重复豁免结算失败',error));
  });
  env.Hooks.on('updateActor',(actor:any, changes:any)=>{
    if (!primary() || !changes.flags?.[scope]?.encounterAutomation) return;
    for (const m of values(env.game.messages)) {
      const p=prompt(m);
      if (p?.group && !p.result && p.actor===actor.uuid && !pending.has(m.id) && !activeClaim(env,actor,p)) {
        void m.update({['flags.'+scope+'.repeatPrompt.result']:'ended'});
      }
    }
  });
  env.Hooks.on('deleteCombat',(combat:any)=>{
    if (!primary()) return;
    for (const m of values(env.game.messages)) {
      const p=prompt(m);
      if (p && p.combat===combat.id && !p.result) void m.update({['flags.'+scope+'.repeatPrompt.result']:'ended'});
    }
  });
  env.Hooks.on('updateActiveEffect',(effect:any, changes:any)=>{
    if (!primary() || binding(effect)?.kind!=='repeat-save') return;
    if (inactive(effect) || changes.start || changes.disabled!==undefined || changes.duration?.expired!==undefined
      || changes.system?.origin?.message) void closeRepeatCards(env,effect.uuid)
      .catch(error=>env.console.error('Forge 重复豁免卡失效失败',error));
  });
  env.Hooks.on('deleteActiveEffect',(effect:any)=>{
    if (primary() && binding(effect)?.kind==='repeat-save') void closeRepeatCards(env,effect.uuid)
      .catch(error=>env.console.error('Forge 重复豁免卡更新失败',error));
  });
}
