export function isGmConditionEffect(effect: any): boolean {
  return effect?.flags?.fvttJsonGenerator?.conditionLifecycle?.mode === 'gm';
}

/** Midi's CE preference does not disable Activity effects. Keep the source
 * templates available to Core's explicit Apply UI while excluding automatic use. */
export function prepareManualConditionEffectsForMidi(item: Record<string, any>): void {
  const effects: any[] = Array.isArray(item.effects) ? item.effects : [];
  for (const activity of Object.values(item.system?.activities ?? {}) as any[]) {
    const linked = (Array.isArray(activity?.effects) ? activity.effects : [])
      .map((link: any) => effects.find((effect) => effect?._id === link?._id))
      .filter(Boolean);
    if (!linked.some(isGmConditionEffect)) continue;
    for (const effect of linked.filter(isGmConditionEffect)) {
      effect.flags.dae = { ...effect.flags.dae, dontApply: true };
    }
    if (linked.every(isGmConditionEffect)) {
      activity.effectConditionText = 'false';
      activity.midiProperties = { ...activity.midiProperties, autoCEEffects: 'none' };
    }
  }
}

function isOnlyManagedStatuses(effect: any, skipManagedStatuses?: ReadonlySet<string>): boolean {
  if (!skipManagedStatuses?.size) return false;
  const statuses = Array.from(effect?.statuses ?? []).map((s: unknown) => String(s).toLowerCase());
  return statuses.length > 0 && statuses.every((status) => skipManagedStatuses.has(status));
}

export function conditionEffectGroups(
  item: any,
  associatedActivity?: any,
  skipManagedStatuses?: ReadonlySet<string>,
): Array<{ activity: any; effects: any[] }> {
  const activities = associatedActivity ? [associatedActivity] : Array.from(item.system.activities.values());
  const groups = activities
    .map((activity: any) => ({
      activity,
      effects: (activity.effects ?? [])
        .map((link: any) => item.effects.get(link._id))
        .filter(
          (effect: any) =>
            effect?.flags?.fvttJsonGenerator?.conditionLifecycle?.version === 1 &&
            (!associatedActivity || isGmConditionEffect(effect)) &&
            !isOnlyManagedStatuses(effect, skipManagedStatuses),
        ),
    }))
    .filter((group) => group.effects.length);
  return groups;
}

/** Exhaustion's official level is owned by ActorDataModel, which creates its
 * static dnd5eexhaustion Effect. Ordinary copied Item Effects cannot increment it. */
export async function applyExhaustionTemplate(
  effect: any,
  actor: any,
  environment: any = globalThis,
): Promise<unknown> {
  if (!environment.game.user.isGM && !actor.isOwner) throw new Error('需要拥有目标角色的修改权限。');
  let levels = effect.flags?.fvttJsonGenerator?.conditionLifecycle?.exhaustionLevels;
  if (!Number.isSafeInteger(levels) || levels < 1) {
    levels = await environment.foundry.applications.api.DialogV2.prompt({
      window: { title: '应用耗竭 Exhaustion' },
      content:
        '<p>来源未给出级数，请按完整规则选择本次增加量。</p><label>增加级数 <input type="number" name="levels" value="1" min="1" max="6" step="1" required></label>',
      ok: { label: '应用', callback: (_event: unknown, button: any) => Number(button.form.elements.levels.value) },
      rejectClose: false,
    });
    if (!Number.isSafeInteger(levels) || levels < 1) return;
  }
  const current = Number(actor.system.attributes.exhaustion ?? 0);
  return actor.update({ 'system.attributes.exhaustion': Math.min(6, current + levels) });
}

/** Use the system's own preparation/application path (scaling, concentration,
 * source and duration). A detached element cannot read the map selection. */
export async function applyCardCondition(message: any, doc: Document, effect: any, actor: any, env: any) {
  if (Array.from(effect.statuses ?? []).includes('exhaustion')) {
    const updated = await applyExhaustionTemplate(effect, actor, env);
    return { ok: !!updated };
  }
  const tray = doc.createElement('effect-application') as any;
  tray.chatMessage = message;
  const applied = await tray._applyEffectToActor(effect, actor);
  return { ok: !!applied, effectId: applied?.id };
}

/** Midi's local manual buttons name one Item effect. Its built-in Apply action
 * runs a whole workflow, so leave it available for mixed or linked effects. */
export function excludeMidiConditionButtons(root: HTMLElement, activity: any, effects: any[]): void {
  const ids = new Set(effects.map(effect => effect.id).filter(Boolean));
  if (!ids.size) return;
  const content = root.querySelector<HTMLElement>('.message-content') ?? root;
  for (const button of content.querySelectorAll<HTMLButtonElement>(':scope > button[data-manual-status]')) {
    if (ids.has(button.dataset.manualStatus)) button.remove();
  }
  const bulk = content.querySelectorAll<HTMLButtonElement>('button[data-action="midiApplyEffects"]');
  if (!bulk.length || !activity?.effects?.length || activity.ammunition || activity.otherActivity?.effects?.length) return;
  if (!activity.effects.every((link: any) => ids.has(link._id))) return;
  for (const button of bulk) button.remove();
}

/** Native and Midi templates supply UUIDs. dnd5e may instead populate the
 * tray asynchronously via system.getEffects(), after both render hooks. */
export function excludeOwnedEffects(root: HTMLElement, effects: any[]) {
  if (!effects.length) return;
  const uuids = new Set(effects.map((e) => e.uuid).filter(Boolean));
  const local = new Set(effects.flatMap((e) => [e.id, '.ActiveEffect.' + e.id]));
  const matches = (uuid?: string | null) => !!uuid && (uuids.has(uuid) || local.has(uuid));
  for (const tray of root.querySelectorAll<HTMLElement & { effects?: any[] }>('effect-application')) {
    if (tray.closest('[data-bcr-bloodied-attack], [data-forge-combat-assist]')) continue;
    const filter = () => {
      let filtered = false;
      if (Array.isArray(tray.effects) && tray.effects.some((e) => matches(e.uuid ?? e.id))) {
        tray.effects = tray.effects.filter((e) => !matches(e.uuid ?? e.id));
        filtered = true;
      }
      for (const entry of tray.querySelectorAll<HTMLElement>('option, .effect[data-id]')) {
        const ref = entry.dataset.uuid ?? entry.getAttribute('value') ?? entry.dataset.id;
        if (matches(ref)) {
          entry.remove();
          filtered = true;
        }
      }
      if (filtered && !tray.effects?.length && !tray.querySelector('option, .effect[data-id]')) {
        tray.remove();
        return true;
      }
      return false;
    };
    if (filter() || tray.dataset.forgeFilter || !root.ownerDocument.defaultView) continue;
    tray.dataset.forgeFilter = 'true';
    const observer = new root.ownerDocument.defaultView.MutationObserver(() => {
      if (filter()) observer.disconnect();
    });
    observer.observe(tray, { childList: true, subtree: true });
  }
}
