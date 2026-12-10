import { HEMOCRAFT_DIE } from '@fvtt-json-generator/blood-hunter-v14/crimson-rite-cost';

import { EXORCIST_DAMAGE_ID, exorcistDamageActivity } from '@fvtt-json-generator/blood-hunter-v14/exorcist-activity';

const MODULE = 'fvtt-blood-hunter-2024';
const FLAG = 'exorcist';
const DAMAGE = 'exorcistFollowup';
const IDS = {
  '3f7b3bbbfefce5b0': 'normal', 'f206f5410553f91d': 'normal',
  'c56153370be72a57': 'amplified', '444ee08a1bb1830f': 'amplified',
  '820cb5c65fcdcab6': 'loss', 'c3cc23ea806501f9': 'loss',
  [EXORCIST_DAMAGE_ID]: 'damage',
} as const;
const RELEASE = new Set(['charmed', 'frightened', 'possessed', 'possession']);
type Doc = Record<string, any>;

export function exorcistMode(activity?: Doc) {
  if (activity?.item?.type !== 'feat' || activity.item.system.identifier !== 'blood-curse-of-the-exorcist') return;
  return IDS[activity.id as keyof typeof IDS];
}

function releaseStatuses(effect: Doc): string[] {
  if (effect.active === false || effect.disabled || effect.isSuppressed || effect.duration?.expired || effect.transfer) return [];
  const statuses = Array.from<string>(effect.statuses ?? []).filter(status => RELEASE.has(status));
  if (!statuses.length && /^(?:附身|被附身|possessed|possession)$/iu.test(effect.name?.trim())) return ['possessed'];
  return statuses;
}

function pendingEffects(actor: Doc) {
  return Array.from<Doc>(actor.effects).filter(effect => releaseStatuses(effect).length);
}

export function controllerChoices(victim: Doc, candidates: Doc[], sourceActors: string[]) {
  const admitted = new Set(sourceActors);
  return candidates.filter(candidate => candidate.uuid !== victim.uuid && candidate.actor?.uuid !== victim.actor?.uuid
    && (!admitted.size || admitted.has(candidate.actor?.uuid)));
}

export function exorcistEncounter(encounters: Iterable<Doc>, caster: Doc) {
  return Array.from(encounters).find(combat => combat.active && combat.started
    && (!combat.scene || combat.scene.id === caster.parent.id)
    && combat.getCombatantsByToken(caster.id).some((combatant: Doc) => combatant.actor?.uuid === caster.actor.uuid));
}

async function migrate(activity: Doc, usage: Doc, dialog: Doc, message: Doc, root: Doc) {
  const item = activity.actor.items.get(activity.item.id);
  const canonicalId = item.flags?.fvttJsonGenerator?.bloodHunter2024?.canonicalId;
  const source = canonicalId && await root.game.packs.get(`${MODULE}.features`).getDocument(canonicalId);
  if (!source || exorcistMode(source.system.activities.get(activity.id)) !== 'amplified') {
    throw new Error('旧驱魔卡缺少可追溯的正式来源。请从血猎手特性库更新这张卡。');
  }
  const updates: Doc = {
    'flags.midi-qol.onUseMacroName': source.flags['midi-qol'].onUseMacroName,
    [`system.activities.${EXORCIST_DAMAGE_ID}`]: exorcistDamageActivity(),
  };
  for (const entry of source.system.activities) {
    const mode = exorcistMode(entry);
    if (mode !== 'amplified' && mode !== 'loss') continue;
    updates[`system.activities.${entry.id}`] =
      { ...entry.toObject(), '-=save':null, '-=damage':null, '-=macroData':null, midiProperties:entry.midiProperties?.toObject?.() ?? { automationOnly:mode === 'loss', triggeredActivityId:'' } };
  }
  await item.update(updates);
  const next = item.system.activities.get(activity.id);
  if (next?.type !== 'utility' || (next.midiProperties?.triggeredActivityId && next.midiProperties.triggeredActivityId !== 'none')) {
    throw new Error('驱魔血咒规则卡更新回读失败。');
  }
  const retry = { ...usage };
  delete retry.workflow;
  delete retry.activity;
  return next.use(retry, dialog, message);
}

export function registerExorcist(root: Doc, report: (error: unknown) => void) {
  const pending = new Set<string>();
  const preparing = new Set<string>();
  const warn = (message: string) => root.ui.notifications.warn(message);
  const resolve = (uuid: string) => root.fromUuidSync(uuid, { strict:false });
  const moved = (message: Doc) => message.getFlag(MODULE, FLAG);
  const isGM = () => root.game.user.isActiveGM;
  const mayCast = (card: Doc, state: Doc, user: Doc) => card.author?.id === user?.id
    && resolve(state.caster)?.actor?.testUserPermission(user, 'OWNER');
  const damageLink = (card?: Doc) => card?.getFlag?.(MODULE, DAMAGE);
  const damageCard = (options: Doc) => options.origin ?? options.originatingMessage
    ?? (options.midi?.itemCardUuid && resolve(options.midi.itemCardUuid));

  function linkedDamage(card?: Doc) {
    const link = damageLink(card);
    const original = link && root.game.messages.get(link.original);
    const state = original && moved(original);
    if (!state || state.mode !== 'amplified' || state.controller !== link.target || state.damageCard !== card?.id
        || card?.author?.id !== original.author?.id) return;
    return { original, state, target: resolve(link.target) };
  }

  async function release(message: Doc, state: Doc) {
    const target = resolve(state.victim);
    if (!target?.actor || target.parent?.id !== state.scene) throw new Error('驱魔找不到原解救对象。');
    const effects = pendingEffects(target.actor).filter(effect => state.effects.includes(effect.id));
    const ended = [...new Set(effects.flatMap(releaseStatuses))];
    for (const listed of effects) {
      // Removing a source effect can also remove its generated status entry.
      const effect = target.actor.effects.get(listed.id);
      if (!effect) continue;
      const statuses = releaseStatuses(effect);
      if (!statuses.length) continue;
      const rest = Array.from<string>(effect.statuses).filter(status => !RELEASE.has(status));
      if (rest.length && !statuses.includes('possessed') && !statuses.includes('possession')) await effect.update({ statuses: rest });
      else await effect.delete();
    }
    if (pendingEffects(target.actor).some(effect => state.effects.includes(effect.id))) {
      throw new Error('驱魔结束状态未能读回。');
    }
    await message.setFlag(MODULE, FLAG, { ...state, ended, releaseAt: Date.now() + 225, phase: 'released' });
  }

  root.Hooks.on('updateChatMessage', (message: Doc, changed: Doc, _options: Doc, userId: string) => {
    if (!isGM() || changed.flags?.[MODULE]?.[FLAG]?.phase !== 'releasing' || pending.has(message.id)) return;
    const state = moved(message);
    if (!state) return;
    const caster = resolve(state.caster);
    const author = root.game.users.get(userId);
    if (state.phase !== 'releasing' || caster?.parent?.id !== state.scene
        || exorcistMode(message.getAssociatedActivity()) !== state.mode || !mayCast(message, state, author)) return;
    pending.add(message.id);
    void release(message, state).catch(report).finally(() => pending.delete(message.id));
  });

  root.Hooks.on('dnd5e.preUseActivity', (activity: Doc, usage: Doc, dialog: Doc, message: Doc) => {
    const mode = exorcistMode(activity);
    if (!mode) return;
    if (mode === 'damage') {
      const link = message.data?.flags?.[MODULE]?.[DAMAGE];
      const original = link && root.game.messages.get(link.original);
      const state = original && moved(original);
      if (state?.phase === 'preparingDamage' && state.controller === link.target && mayCast(original, state, root.game.user)
          && original.getAssociatedActivity()?.item.uuid === activity.item.uuid) return;
      warn('请从驱魔血咒原卡选择原控制者。');
      return false;
    }
    if (mode === 'loss') {
      warn('驱魔的增幅失血由原施放卡结算。');
      return false;
    }
    const targets = Array.from<Doc>(usage.workflow?.targets?.documents ?? root.game.user.targets);
    if (!root.game.users.activeGM || targets.length !== 1 || !targets[0]?.actor
        || !pendingEffects(targets[0].actor).length) {
      warn('需要在线 GM，并先指定一名实际受到魅惑、恐慌或附身的解救对象。');
      return false;
    }
    if (mode === 'amplified' && (activity.type !== 'utility' || !activity.item.system.activities.has(EXORCIST_DAMAGE_ID))) {
      void migrate(activity, usage, dialog, message, root).catch(report);
      return false;
    }
  });
  function appliedTarget(card: Doc, actor: Doc, options: Doc) {
    const linked = linkedDamage(card);
    if (linked?.state.phase !== 'awaitingApplication' || linked.target?.actor?.uuid !== actor.uuid
        || (options.midi?.targetUuid ?? options.midi?.token) !== linked.target.uuid) return;
    return linked;
  }

  root.Hooks.on('midi-qol.preDamageRoll', (workflow: Doc, activity: Doc) => {
    if (exorcistMode(activity) !== 'damage') return;
    const linked = linkedDamage(workflow.chatCard);
    if (linked?.state.phase !== 'awaitingRoll' || !mayCast(linked.original, linked.state, root.game.user)) return false;
  });

  root.Hooks.on('midi-qol.RollComplete', async (workflow: Doc) => {
    if (exorcistMode(workflow.activity) !== 'damage') return;
    const linked = linkedDamage(workflow.chatCard);
    if (linked?.state.phase !== 'awaitingRoll' || !mayCast(linked.original, linked.state, root.game.user)) return;
    if (!workflow.damageRolls?.length) return;
    // Midi's automatic application has already been offered and blocked when this hook runs.
    await linked.original.setFlag(MODULE, FLAG, { ...linked.state, phase: 'awaitingApplication' }).catch(report);
  });

  function recordDamage({ original, state }: { original: Doc; state: Doc }, amount: number) {
    pending.add(original.id);
    void original.setFlag(MODULE, FLAG, { ...state, phase: 'damaged', damage: { applied: amount } })
      .catch(report).finally(() => pending.delete(original.id));
  }

  root.Hooks.on('dnd5e.preApplyDamage', (actor: Doc, _amount: number, update: Doc, options: Doc) => {
    const card = damageCard(options);
    if (options.midiUndo) return;
    if (card?.getFlag?.(MODULE, 'exorcistDamageSummary')) return false;
    const mode = exorcistMode(card?.getAssociatedActivity?.());
    if (mode === 'damage' || damageLink(card)) {
      const linked = appliedTarget(card, actor, options);
      if (!linked || !root.game.user.isGM || pending.has(linked.original.id)) return false;
      // Midi's tray does not emit applyDamage if an unchanged HP update returns no Actor.
      const hp = actor.system?.attributes?.hp;
      if (hp && Object.entries(update).every(([path, value]) =>
        path.startsWith('system.attributes.hp.') && hp[path.split('.').at(-1)!] === value)) recordDamage(linked, 0);
    } else if (mode) return false;
  });

  root.Hooks.on('dnd5e.applyDamage', (actor: Doc, amount: number, options: Doc) => {
    if (options.midiUndo || !root.game.user.isGM) return;
    const card = damageCard(options);
    if (!damageLink(card)) return;
    const linked = appliedTarget(card, actor, options);
    if (!linked || pending.has(linked.original.id)) return;
    recordDamage(linked, amount);
  });

  root.Hooks.on('dnd5e.postUseActivity', (activity: Doc, _usage: Doc, { message }: Doc) => {
    const mode = exorcistMode(activity);
    const speaker = message?.speaker;
    const scene = root.game.scenes.get(speaker?.scene);
    const caster = scene?.tokens.get(speaker?.token);
    if (!mode || mode === 'loss' || mode === 'damage' || activity.type !== 'utility' || !message?.author?.isSelf || !caster
        || caster.actor?.uuid !== activity.actor?.uuid || message.type !== 'usage' || moved(message) || preparing.has(message.id)) return;
    const descriptor = message.system.targets?.[0]?.token;
    const selected = Array.from<Doc>(root.game.user.targets);
    const target = descriptor ? resolve(descriptor) : selected.length === 1 && selected[0]?.document;
    if (!target || target.parent !== scene || !target.actor) return;
    const effects = pendingEffects(target.actor);
    if (!effects.length) return;
    const combat = exorcistEncounter(root.game.combats, caster);
    const state: Doc = { scene:scene.id, caster:caster.uuid, victim:target.uuid, mode, phase:'releasing',
      ...(mode === 'amplified' ? {start:root.CONFIG.ActiveEffect.documentClass.getEffectStart(combat ?? null)} : {}),
      effects:effects.map(effect => effect.id),
      sources:[...new Set(effects.map(effect => effect.getSourceActor?.()?.uuid)
        .filter(uuid => uuid && uuid !== target.actor.uuid))] };
    preparing.add(message.id);
    void (async () => {
      if (mode === 'amplified') {
        const actor = activity.actor;
        const roll = await new root.Roll(HEMOCRAFT_DIE, actor.getRollData()).evaluate();
        const hp = actor.system.attributes.hp;
        const before = hp.value;
        const existing = Array.from<Doc>(actor.effects).some(effect =>
          !effect.disabled && !effect.duration?.expired && effect.flags?.fvttJsonGenerator?.bloodMaledictAmplifiedSinceRest);
        if (!(Number.isInteger(roll.total) && roll.total > 0 && Number.isFinite(before))) throw new Error('无法结算驱魔增幅失血。');
        const after = Math.max(0,before-roll.total);
        await actor.update({ 'system.attributes.hp.value':after, ...(!existing ? { 'system.attributes.hp.temp':Math.max(hp.temp ?? 0,roll.total) } : {}) });
        if (!existing) await actor.createEmbeddedDocuments('ActiveEffect',[{
          name:'血咒增幅：首次增幅', type:'base', transfer:false, duration:{expiry:'shortRest'},
          flags:{fvttJsonGenerator:{bloodMaledictAmplifiedSinceRest:true}},
        }]);
        state.cost = { dice:roll.total, before, after };
      }
      await message.setFlag(MODULE, FLAG, { ...state, castAt:Date.now()+225 });
    })().catch(report).finally(() => preparing.delete(message.id));
  });

  function drawButton(body: HTMLElement, action: string, label: string, run: () => Promise<void>) {
    const button = root.document.createElement('button') as HTMLButtonElement;
    button.type = 'button';
    button.dataset.exorcist = action;
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await run(); }
      catch (error) { report(error); }
      finally { button.disabled = false; }
    });
    body.append(button);
  }

  root.Hooks.on('renderChatMessageHTML', (message: Doc, html: HTMLElement) => {
    const source = message.type === 'midi-qol.damage' ? root.game.messages.get(message.system.origin) : message;
    if (!damageLink(source)) return;
    if (!root.game.user.isGM) html.dataset.exorcistNoApply = '';
    if (source.author?.id !== root.game.user.id) html.dataset.exorcistNoRoll = '';
  });

  root.Hooks.on('dnd5e.renderChatMessage', (message: Doc, html: HTMLElement) => {
    const state = moved(message);
    if (!state || !message.isContentVisible || exorcistMode(message.getAssociatedActivity()) !== state.mode) return;
    const body = html.querySelector('.message-content');
    if (!body || body.querySelector('[data-exorcist-controls]')) return;
    const target = resolve(state.victim);
    const controls = root.document.createElement('div') as HTMLElement;
    controls.dataset.exorcistControls = '';
    controls.classList.add('card-buttons');
    const info = root.document.createElement('p') as HTMLElement;
    const cost = state.cost ? ` · 增幅失血 ${state.cost.dice}，HP ${state.cost.before} → ${state.cost.after}` : '';
    const result = state.save ? (state.save.total >= state.save.dc ? ' · 豁免成功' :
      state.stun ? ' · 豁免失败，已震慑' : ' · 豁免失败，震慑未生效') : '';
    const controller = state.controller && resolve(state.controller);
    const stages: Record<string, string> = {
      releasing: '正在解除状态', released: '已解救', preparingDamage: '正在准备伤害卡',
      awaitingRoll: '等待施咒者掷伤害', awaitingApplication: '等待 GM 应用伤害', damaged: '等待 GM 掷感知豁免',
    };
    const selected = controller ? ` · 原控制者：${controller.name}` : '';
    const stage = stages[state.phase] ? ` · ${stages[state.phase]}` : '';
    info.textContent = `解救对象：${target?.name ?? '已离开'}${cost}${selected}${stage}${result}`;
    controls.append(info);
    body.append(controls);
    if (root.canvas.scene?.id !== state.scene || !target?.actor) return;
    const isCaster = () => mayCast(message, state, root.game.user);

    async function run(expected: string, mayRun: () => boolean, apply: (latest: Doc) => Promise<void>) {
      const latest = moved(message);
      if (!mayRun() || root.canvas.scene?.id !== latest?.scene || latest.phase !== expected || pending.has(message.id)) return;
      pending.add(message.id);
      try {
        await apply(latest);
      } finally { pending.delete(message.id); }
    }

    if (state.phase === 'ready' && isCaster()) {
      // Cards posted before the automatic A release may still be waiting here.
      drawButton(controls, 'release', '解除被解救者的状态', async () => {
        if (moved(message)?.phase === 'ready' && isCaster()) {
          await message.update({ [`flags.${MODULE}.${FLAG}.phase`]: 'releasing' });
        }
      });
    } else if (state.phase === 'released' && state.mode === 'amplified' && isCaster()) {
      const select = root.document.createElement('select') as HTMLSelectElement;
      const placeholder = root.document.createElement('option') as HTMLOptionElement;
      placeholder.value = '';
      placeholder.textContent = '使用地图上选中的原控制者';
      select.append(placeholder);
      const scene = root.game.scenes.get(state.scene);
      const options = controllerChoices(target,
        Array.from<Doc>(scene.tokens).filter(token => token.actor && (root.game.user.isGM || !token.hidden)), state.sources);
      for (const token of options) {
        const option = root.document.createElement('option') as HTMLOptionElement;
        option.value = token.uuid;
        option.textContent = token.name;
        select.append(option);
      }
      if (options.length === 1 && state.sources.length) select.value = options[0]!.uuid;
      controls.append(select);
      drawButton(controls, 'damage', '确认原控制者，打开 3d6 心灵伤害卡', async () => {
        const targeted = Array.from<Doc>(root.game.user.targets);
        const chosenUuid = select.value || (targeted.length === 1 ? targeted[0]?.document?.uuid : undefined);
        const chosen = options.find(token => token.uuid === chosenUuid);
        if (!chosen?.actor || chosen.parent?.id !== state.scene) return warn('请在地图上或列表中指定一名原控制者。');
        await run('released', isCaster, async latest => {
          const activity = message.getAssociatedActivity().item.system.activities.get(EXORCIST_DAMAGE_ID);
          if (!activity || !root.game.modules.get('midi-qol')?.active) throw new Error('驱魔需要可用的 Midi-QOL 伤害活动。');
          const controller = chosen.uuid;
          await message.setFlag(MODULE, FLAG, { ...latest, controller, phase: 'preparingDamage' });
          const result = await activity.use({
            midiOptions: {
              targetsToUse: new Set([chosen]),
              workflowOptions: { autoRollDamage: 'none', targetConfirmation: 'none', ignoreUserTargets: true },
            },
          }, { configure: false }, {
            data: { speaker: message.speaker, whisper: message.whisper, flags: { [MODULE]: {
              [DAMAGE]: { original: message.id, target: controller },
            } } },
          });
          if (!result?.message) {
            await message.setFlag(MODULE, FLAG, { ...latest, controller: null, phase: 'released' });
            return;
          }
          if (damageLink(result.message)?.target !== controller) throw new Error('驱魔伤害卡未能绑定原控制者。');
          await message.setFlag(MODULE, FLAG, { ...latest, controller, damageCard: result.message.id, phase: 'awaitingRoll' });
        });
      });
    } else if (state.phase === 'damaged' && isGM()) {
      const caster = resolve(state.caster);
      if (!controller?.actor || !caster?.actor) return;
      drawButton(controls,'save','掷原控制者的感知豁免',() => run('damaged', isGM, async latest => {
        const actor = controller.actor;
        const dc = 8 + caster.actor.system.attributes.prof + caster.actor.system.abilities.int.mod;
        const rolls = await actor.rollSavingThrow({ ability:'wis',target:dc }, {}, { data:{
          speaker:{ scene:controller.parent.id,token:controller.id,actor:actor.id },system:{ origin:message.id },
        } });
        const total = rolls?.[0]?.total;
        if (!Number.isFinite(total)) return;
        await message.setFlag(MODULE, FLAG, { ...latest, phase:'saving', save:{ total,dc } });
        let stun: string | undefined;
        if (total < dc && !actor.system.traits.ci.value.has('stunned')) {
          const status = root.CONFIG.statusEffects.stunned;
          const activity = message.getAssociatedActivity();
          const [effect] = await actor.createEmbeddedDocuments('ActiveEffect',[{
            name:'驱魔血咒：震慑 Blood Curse of the Exorcist', img:status?.img,
            type:'base', statuses:['stunned', ...(status?.statuses ?? [])], disabled:false, transfer:false,
            duration:{expiry:'sourceEnd'}, origin:activity.uuid,
            start:latest.start ?? root.CONFIG.ActiveEffect.documentClass.getEffectStart(exorcistEncounter(root.game.combats,caster) ?? null),
            system:{origin:{actor:caster.actor.uuid,activity:activity.uuid}},
          }]);
          if (effect?.active && actor.statuses.has('stunned')) stun = effect.uuid;
        }
        await message.setFlag(MODULE, FLAG, { ...latest, phase:'saved', save:{ total,dc }, ...(stun ? { stun } : {}) });
      }));
    }
  });
}
