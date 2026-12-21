import { attackRolls } from './combatRollEvents';
import {
  exceedsMaxTargetSize,
  normalizeSizeCode,
  SIZE_DISPLAY_LABELS,
  type CreatureSizeCode,
} from './combatRuleHelpers';

type Result = { ok: boolean; effectId?: string; message?: string; movedFt?: number; alreadyActive?: boolean };
type Receipt = { effectId?: string; movedFt?: number; skipped?: boolean; existing?: boolean };
export interface CardAction {
  id: string;
  label: string;
  detail?: string;
  hint?: string;
  limit?: CreatureSizeCode;
  self?: boolean;
  review?: boolean;
  done: string;
  run: (token: any) => Promise<Result | undefined>;
  release?: (token: any, effect: any) => Promise<void>;
  releaseLabel?: string;
}

const scope = 'fvtt-json-forge';
const refreshers = new WeakMap<HTMLElement, () => void>();

/** Midi masks roll results, but dnd5e also renders the rules as free text.
 * Use the message snapshot so old cards and unobservable NPCs work without
 * opening the source Item. Only change this viewer's rendered HTML. */
export function hideGmAttackDetails(message: any, root: HTMLElement): void {
  if (!message?.author?.isGM || message.isAuthor) return;
  const attack = message.type === 'attack' || (message.type === 'usage' && (
    message.system?.activity?.type === 'attack' || message.system?.midi?.hasAttack
    || message.flags?.['midi-qol']?.messageType === 'attack'
  ));
  if (!attack) return;

  // chatFlavor, the expandable description and activation.condition can
  // each independently contain the full attack, damage and save formula.
  root.querySelectorAll(
    '.message-header .flavor-text, .chat-card .card-flavor, .chat-card .card-description, ' +
    '.chat-card .supplement, .chat-card .card-content, .chat-card .description.collapsible, ' +
    '.chat-card .card-header .subtitle, .chat-card .card-header .chevron',
  ).forEach(node => node.remove());
  for (const header of root.querySelectorAll<HTMLElement>('.chat-card .card-header')) {
    if (header.dataset.action === 'toggleDescription') header.removeAttribute('data-action');
    header.classList.add('no-description');
  }
}

/** Chat history may finish rendering before the canvas or in another scene. */
export function refreshCardTargets(doc?: Document) {
  for (const section of doc?.querySelectorAll<HTMLElement>('[data-forge-combat-assist]') ?? []) {
    refreshers.get(section)?.();
  }
}
const session = new WeakMap<object, Map<string, Receipt>>();
const pending = new WeakMap<object, Set<string>>();
const selections = new WeakMap<object, { key: string; uuid: string }>();
const values = (list: any): any[] => Array.from(list?.values?.() ?? []);
const valid = (message: any, env: any) =>
  env.game?.user?.isGM === true &&
  message.isContentVisible !== false &&
  !message.flags?.['midi-qol']?.undone &&
  !message.system?.midi?.progress?.attacksSplit;

export function cardTargets(message: any) {
  const midi = message.system?.midi;
  const records = Object.values<any>(midi?.records ?? {})
    .flatMap((scene) => Object.values<any>(scene ?? {}))
    .filter((r) => r?.targets && r.uuid);
  if (records.length)
    return records.map((r) => ({
      uuid: r.uuid,
      hit: r.hit || r.hitEC ? true : typeof r.hitClass === 'string' ? false : undefined,
    }));
  // Usage.evaluatedTargets resolves live map selections, not the recorded descriptors.
  const evaluated = message.type === 'attack' ? values(message.system?.evaluatedTargets) : [];
  return (evaluated.length ? evaluated : values(message.system?.targets)).map((t) => ({
    uuid: t.token,
    hit: t.ac != null && typeof t.isMiss === 'boolean' ? !t.isMiss : undefined,
  }));
}

/** A separate native attack carries its own targets. Merged Midi rolls are on
 * the usage message. Don't put a second control on damage/save follow-ups. */
export function attackCards(message: any, activity: any): any[] {
  if (message.type && !['usage', 'attack', 'item'].includes(message.type)) return [];
  if (activity?.type !== 'attack' || message.type !== 'usage' || attackRolls(message).length) return [message];
  const attacks = values(message.getAssociatedRolls?.('attack'));
  return attacks.length ? attacks : [message];
}

export function mountCombatCard(
  container: HTMLElement,
  message: any,
  activity: any,
  actions: CardAction[],
  source: any,
  env: any,
) {
  if (!valid(message, env) || !actions.length) return;
  const targets = cardTargets(message);
  const attack = activity?.type === 'attack' || message.type === 'attack';
  const choices = targets.filter((t) => !attack || t.hit !== false);
  if (targets.length && !choices.length) return;
  const doc = container.ownerDocument;
  const ordinal = message.system?.midi?.attackRollCount ?? 1;
  const key = [activity?.id ?? 'item', ordinal].join('-');
  const lookup = (uuid: string) => values(env.canvas?.scene?.tokens).find((t) => t.uuid === uuid && t.actor);
  const needsTarget = actions.some((action) => !action.self);
  const own = source?.uuid ?? source?.actor?.uuid;
  let selected = needsTarget ? (choices.length === 1 ? choices[0]?.uuid : '') : own;
  // Only recover targets from settlement keys for this activity, strike and scene.
  // A map selection alone is never a target override.
  const receiptId = (token: any, action: CardAction) =>
    [key, token?.parent?.id ?? env.canvas?.scene?.id, token?.id ?? token?.actor?.id, action.id].join('-');
  const saved = message.flags?.[scope]?.settlements;
  const extra = new Set<string>();
  if (needsTarget && saved) {
    for (const token of values(env.canvas?.scene?.tokens)) {
      if (targets.some((t) => t.uuid === token.uuid)) continue;
      if (actions.some((action) => !action.self && saved[receiptId(token, action)]) && token.actor)
        extra.add(token.uuid);
    }
    if (extra.size === 1) selected = [...extra][0];
    else if (extra.size > 1) selected = '';
  }
  const prior = selections.get(message);
  if (needsTarget && prior?.key === key && !targets.some((t) => t.uuid === prior.uuid && t.hit === false))
    selected = prior.uuid;
  let open = needsTarget && (!selected || !lookup(selected));
  if (needsTarget && selected && !choices.some((t) => t.uuid === selected)) extra.add(selected);
  const section = doc.createElement('section');
  section.className = 'fvtt-json-forge-combat-assist';
  section.dataset.forgeCombatAssist = message.id ?? 'true';
  container.append(section);
  refreshers.set(section, () => {
    const holder = doc.createElement('div');
    mountCombatCard(holder, message, activity, actions, source, env);
    section.replaceWith(...holder.childNodes);
  });
  const state = session.get(message) ?? new Map<string, Receipt>();
  session.set(message, state);
  const locks = pending.get(message) ?? new Set<string>();
  pending.set(message, locks);
  const button = (label: string, click: () => void, className = '') => {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.onclick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      click();
    };
    return btn;
  };
  function warn(text: string) {
    env.ui?.notifications?.warn?.(text);
  }
  function useMapTarget() {
    const map = values(env.game.user.targets);
    if (map.length !== 1) return warn('请在地图上只指定一个目标，再确认更换。');
    const uuid = (map[0].document ?? map[0]).uuid;
    if (!lookup(uuid)) return warn('目标已不在当前场景。');
    if (attack && targets.some((t) => t.uuid === uuid && t.hit === false)) return warn('这次攻击未命中该目标。');
    selected = uuid;
    selections.set(message, { key, uuid });
    if (!choices.some((t) => t.uuid === uuid)) extra.add(uuid);
    open = false;
    draw();
  }
  const status = doc.createElement('output');
  function draw() {
    section.replaceChildren();
    const current = needsTarget ? lookup(selected) : source;
    const knownHit = attack && choices.some((t) => t.uuid === selected && t.hit);
    const title =
      extra.has(selected) && targets.length ? '已改目标' : knownHit ? '命中后' : attack ? '确认命中' : '确认条件';
    const header = doc.createElement('div');
    header.className = 'forge-assist-header';
    const name = current?.name ?? current?.actor?.name ?? (selected ? '目标已失效' : '选择目标');
    const label = doc.createElement('strong');
    label.textContent = 'GM · ' + title;
    header.append(label);
    const toggle = button(
      name,
      () => {
        if (!current && needsTarget && values(env.game.user.targets).length > 1) warn('请只指定一个目标。');
        open = !open;
        draw();
      },
      'forge-target',
    );
    toggle.setAttribute('aria-expanded', String(open));
    const caret = doc.createElement('i');
    caret.className = 'fa-solid ' + (open ? 'fa-chevron-up' : 'fa-chevron-down');
    caret.setAttribute('aria-hidden', 'true');
    toggle.append(caret);
    toggle.title = name + ' · 目标与裁定';
    header.append(toggle);
    const details = doc.createElement('div');
    details.className = 'forge-adjudication';
    if (open && needsTarget) {
      if (choices.length + extra.size > 1) {
        const select = doc.createElement('select');
        select.setAttribute('aria-label', '本次攻击的目标');
        select.add(optionForDocument(doc, '选择本次目标', ''));
        for (const t of choices) {
          const token = lookup(t.uuid);
          if (token) select.add(optionForDocument(doc, token.name ?? token.actor.name, t.uuid));
        }
        for (const uuid of extra) {
          const token = lookup(uuid);
          if (token) select.add(optionForDocument(doc, '手选 · ' + (token.name ?? token.actor.name), uuid));
        }
        select.value = current ? selected : '';
        select.onchange = () => {
          selected = select.value;
          selections.set(message, { key, uuid: selected });
          open = !selected;
          draw();
        };
        details.append(select);
      }
      details.append(button('改用地图标记的目标', useMapTarget));
    }
    if (open) {
      const hint = doc.createElement('small');
      hint.textContent = [
        ...new Set(
          [
            !current && needsTarget ? '先确认一个目标' : '',
            extra.has(selected) && targets.length ? '只更改附加效果的目标，原攻击和伤害目标不变。' : '',
            ...actions.map((a) => a.hint),
            '确认触发条件后执行，伤害单独结算。',
          ].filter(Boolean),
        ),
      ].join(' · ');
      details.append(hint);
    }
    // Keep an explicit target selection first when no token can be inferred.
    section.append(header);
    if (open) section.append(details);
    const rows = doc.createElement('div');
    rows.className = 'forge-combat-assist-actions';
    section.append(rows);
    for (const action of actions) {
      const token = action.self ? source : current;
      const id = receiptId(token, action);
      const receipt: Receipt | undefined = state.get(id) ?? message.flags?.[scope]?.settlements?.[id];
      const effect = receipt?.effectId && values(token?.actor?.effects).find((e) => e.id === receipt.effectId);
      const locked = locks.size > 0;
      async function execute(mode: 'apply' | 'skip' | 'release') {
        if (
          !valid(message, env) ||
          message.getOriginatingMessage?.()?.flags?.['midi-qol']?.undone ||
          locks.size ||
          (message.system?.midi?.attackRollCount ?? 1) !== ordinal
        )
          return;
        if (!action.self && (!token || lookup(token.uuid)?.actor !== token.actor)) {
          open = true;
          draw();
          return warn('请只指定一个有效目标，并在卡上确认。');
        }
        if (!token?.actor) return warn('无法确定来源角色。');
        if (mode === 'apply' && exceedsMaxTargetSize(token.actor.system?.traits?.size, action.limit)) {
          draw();
          return warn('目标体型已超出限制。');
        }
        if (attack && cardTargets(message).some((t) => t.uuid === token.uuid && t.hit === false))
          return warn('攻击未命中该目标。');
        if (mode !== 'release' && (state.has(id) || message.flags?.[scope]?.settlements?.[id])) return draw();
        locks.add(id);
        draw();
        try {
          if (mode === 'release') {
            await action.release?.(token, effect);
            return;
          }
          const result = mode === 'skip' ? { ok: true } : await action.run(token);
          if (!result?.ok) return;
          if (action.review && mode !== 'skip') {
            status.textContent = result.message ?? '';
            return;
          }
          const saved: Receipt =
            mode === 'skip'
              ? { skipped: true }
              : {
                  ...(result.effectId ? { effectId: result.effectId } : {}),
                  ...(result.alreadyActive ? { existing: true } : {}),
                  ...(result.movedFt !== undefined ? { movedFt: result.movedFt } : {}),
                };
          state.set(id, saved);
          // setFlag can synchronously replace the whole card, which must not inherit a disabled button.
          locks.delete(id);
          // Keep names, DCs and adjudication text out of shared message flags.
          await message.setFlag?.(scope, 'settlements.' + id, saved);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          status.textContent =
            (state.has(id) && mode !== 'release' ? '操作已执行，记录未保存。' : '操作失败。') + reason;
          env.ui?.notifications?.error?.(status.textContent);
        } finally {
          locks.delete(id);
          draw();
        }
      }
      const row = doc.createElement('div');
      row.className = 'forge-action-row';
      rows.append(row);
      if (receipt) {
        const text = doc.createElement('span');
        const ended = receipt.effectId && (!effect || effect.disabled || effect.isSuppressed || effect.duration?.expired);
        text.textContent = receipt.skipped
          ? '已跳过 · ' + action.label
          : ended
            ? (effect?.disabled ? '已停用 · ' : '已结束 · ') + action.label
            : '✓ ' + action.done + (receipt.movedFt !== undefined ? ' ' + receipt.movedFt + ' 尺' : '');
        if (effect?.uuid) {
          row.dataset.forgeActiveEffect = effect.uuid;
          row.dataset.forgeActionLabel = action.label;
        }
        row.append(text);
        if (effect && !ended && action.release && !receipt.existing) {
          const release = button(action.releaseLabel!, () => void execute('release'));
          release.dataset.forgeCombatAction = action.id.replace(
            'apply-',
            action.id === 'apply-grapple' ? 'release-' : 'remove-',
          );
          release.disabled = locked;
          row.append(release);
        }
        continue;
      }
      const size = token?.actor?.system?.traits?.size;
      const exceeds = exceedsMaxTargetSize(size, action.limit);
      const apply = button(action.label, () => void execute('apply'), 'forge-apply');
      if (action.detail) {
        const detail = doc.createElement('small');
        detail.textContent = action.detail;
        apply.append(detail);
      }
      const icon = doc.createElement('i');
      icon.className =
        'fa-solid ' +
        (action.id === 'apply-grapple'
          ? 'fa-hand-fist'
          : action.id === 'forced-move'
            ? 'fa-arrows-left-right'
            : 'fa-bolt');
      icon.setAttribute('aria-hidden', 'true');
      apply.prepend(icon);
      apply.dataset.forgeCombatAction = action.id;
      apply.disabled = locked || exceeds || !token;
      row.append(apply);
      if (open && token) {
        const skip = button('跳过', () => void execute('skip'));
        skip.disabled = locked;
        row.append(skip);
      }
      if (action.limit) {
        const note = doc.createElement('small');
        note.textContent =
          (exceeds ? '体型超限' : normalizeSizeCode(size) ? '体型符合' : '请核对体型') +
          ' · ' +
          SIZE_DISPLAY_LABELS[action.limit] +
          '或更小';
        rows.append(note);
      }
    }
    if (status.textContent) section.append(status);
  }
  draw();
}

/** Keep visible receipts current after consumption, movement or expiry without
 * rebuilding the rest of the chat card or replaying other modules' hooks. */
export function endCardEffect(doc: Document | undefined, effect: any, updated = false) {
  if (!doc || !effect?.uuid) return;
  for (const row of doc.querySelectorAll<HTMLElement>('[data-forge-combat-assist] [data-forge-active-effect]')) {
    if (row.dataset.forgeActiveEffect !== effect.uuid) continue;
    if (updated) {
      const section=row.closest<HTMLElement>('[data-forge-combat-assist]');
      if (section) refreshers.get(section)?.();
      continue;
    }
    row.textContent = '已结束 · ' + row.dataset.forgeActionLabel;
    delete row.dataset.forgeActiveEffect;
  }
}

function optionForDocument(doc: Document, text: string, value: string) {
  const option = doc.createElement('option');
  option.textContent = text;
  option.value = value;
  return option;
}
