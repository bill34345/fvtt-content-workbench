import { attackRolls } from './combatRollEvents';

export interface DefenseAttack {
  messageId: string;
  ordinal: number;
  total: number;
  critical: boolean;
  fumble: boolean;
  baseAc: number;
}

export function resolveSingleAttack(attack: DefenseAttack, bonus: number) {
  const ac = attack.baseAc + bonus;
  const hit = attack.critical || (!attack.fumble && attack.total >= ac);
  return { ac, hit };
}

/** A completed roll may already have been adjudicated by Midi. Show a GM
 * recalculation for this specific roll, never an Actor-wide AC effect. */
export async function selectDefenseAttack(env: any, target: any, bonus: number, targetTokenUuid?: string): Promise<DefenseAttack | undefined> {
  const choices: Array<{ attack: DefenseAttack; label: string }> = [];
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const baseAc = target.system?.attributes?.ac?.value;
  for (const msg of Array.from<any>(env.game.messages?.values?.() ?? []).reverse()) {
    if (!msg.id || msg.isContentVisible === false || msg.flags?.['midi-qol']?.undone) continue;
    const targets = Array.from<any>(msg.system?.targets ?? []).filter(t => t.token || t.actor);
    const match = targets.find(t => t.token && targetTokenUuid ? t.token === targetTokenUuid : t.actor === target.uuid);
    if (targets.length && !match) continue;
    for (const roll of attackRolls(msg)) {
      const ordinal = Number(msg.system?.midi?.attackRollCount ?? 1);
      const attack = { messageId: msg.id, ordinal, total: roll.total,
        critical: !!roll.isCritical, fumble: !!roll.isFumble, baseAc };
      const time = new Date(msg.timestamp).toLocaleTimeString();
      const label = [time, match ? match.name : '目标待确认', msg.speaker?.alias, msg.getAssociatedItem?.()?.name, '攻击 ' + roll.total,
        roll.isCritical ? '重击' : roll.isFumble ? '大失败' : ''].filter(Boolean).join(' · ');
      choices.push({ attack, label });
    }
    if (choices.length >= 12) break;
  }
  if (!choices.length) {
    env.ui?.notifications?.warn?.('没有可核对的攻击骰。请按本次攻击手动判定。');
    return;
  }
  const options = choices.map(({label}, i) => '<option value="' + i + '">' + escape(label) + '</option>').join('');
  const result = await env.foundry.applications.api.DialogV2.prompt({
    window: { title: '仅复核一次攻击 · AC +' + bonus },
    content: '<p>确认本次攻击确实命中 ' + escape(String(target.name)) + '，并核对距离、视线与反应消耗。已结算的伤害须手动调整。</p>'
      + '<label>本次攻击<select name="attack" required><option value="">请选择攻击骰</option>' + options + '</select></label>'
      + '<label>原有效 AC（含掩护等修正）<input type="number" name="base" required value="' + (Number.isFinite(baseAc) ? baseAc : '') + '"></label>',
    ok: { label: '复核命中', callback: (_: unknown, button: any) => {
      const form = button.form.elements;
      const selected = choices[Number(form.attack.value)];
      if (!form.attack.value || !selected || !Number.isFinite(form.base.valueAsNumber)) return;
      return { ...selected.attack, baseAc: form.base.valueAsNumber };
    } },
    rejectClose: false,
  });
  return result || undefined;
}
