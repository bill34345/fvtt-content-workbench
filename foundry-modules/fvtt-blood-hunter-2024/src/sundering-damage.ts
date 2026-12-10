import { markedAmount, NATIVE_MARKED_TARGET, SUNDERING_DAMAGE, sunderingDamageRecords } from './marked-damage-controls.ts';
import { MODULE_ID } from './runtime.ts';

type Doc = Record<string, any>;
const CUE = 'sunderingCue';
const values = (collection: any): Doc[] => Array.from(collection?.contents ?? collection ?? []);
const active = (effect: Doc): boolean => !effect.disabled && effect.active !== false && !effect.duration?.expired;

function riteType(effect: Doc): string | undefined {
  if (effect.type !== 'enchantment' || !effect.isAppliedEnchantment || !active(effect)) return;
  if (effect.flags?.[MODULE_ID]?.rite === 'dawn') return 'radiant';
  if (effect.flags?.fvttJsonGenerator?.bloodHunterRite !== true) return;
  const change = values(effect.system?.changes ?? effect.changes).find(part => part.key === 'system.damage.parts');
  const parts = typeof change?.value === 'string' ? JSON.parse(change.value) : change?.value;
  return parts?.find((part: unknown[]) => typeof part[1] === 'string')?.[1];
}

function hasSundering(actor: Doc): boolean {
  return values(actor.items).some(item => item.type === 'feat' && (
    item.flags?.fvttJsonGenerator?.bloodHunter2024?.canonicalId === 'f4ee52bba3cc2df5'
    || item.system?.identifier === 'brand-of-sundering'
    || ['分离烙印', 'Brand of Sundering', '分离烙印 Brand of Sundering'].includes(item.name)
  ));
}

export function sunderingHits(workflow: Doc): Doc[] {
  if (workflow.aborted || !workflow.attackRoll || !workflow.activity?.hasAttack) return [];
  const weapon = workflow.actor?.items?.get?.(workflow.item?.id) ?? workflow.item;
  if (weapon?.type !== 'weapon' || !weapon.system?.equipped || !hasSundering(workflow.actor)) return [];
  const types = values(weapon.effects).map(riteType).filter(Boolean);
  if (types.length !== 1) return [];
  const targets = new Map([...values(workflow.hitTargets), ...values(workflow.hitTargetsEC)]
    .map(hit => hit.document ?? hit).map(token => [token.uuid, token]));
  return Array.from(targets.values()).flatMap(target => {
    const mark = values(target.actor?.effects).find(effect => {
      const brand = effect.flags?.[MODULE_ID];
      return brand?.castigationBrand && brand.brandCasterUuid === workflow.actor.uuid && active(effect);
    });
    return mark ? [{ target, effectUuid: mark.uuid, type: types[0] }] : [];
  });
}

export async function stageSunderingDamage(workflow: Doc, root: Doc): Promise<void> {
  if (!workflow.itemCardUuid || !workflow.damageRolls?.length) return;
  const card = root.fromUuidSync(workflow.itemCardUuid, { strict: false });
  if (!card?.isOwner || card.getAssociatedActivity()?.uuid !== workflow.activity?.uuid || sunderingDamageRecords(card).length) return;
  const records = [];
  for (const { target, effectUuid, type } of sunderingHits(workflow)) {
    if (target.parent?.id !== card.speaker.scene) continue;
    const roll = await root.cat.utils.rollUtils.damageRoll('@scale.blood-hunter.hemocraft', workflow.actor, {
      type, isCritical: Boolean(workflow.damageRolls[0]?.options?.isCritical ?? workflow.isCritical),
      flavor: '分离烙印 Brand of Sundering',
    });
    records.push({
      kind: 'sundering', attackUuid: card.uuid, targetUuid: target.uuid, targetName: target.name,
      effectUuid, type, total: roll.total, formula: roll.formula, gmOnly: workflow.whisperAttackCard === true,
    });
  }
  if (records.length) await card.setFlag(MODULE_ID, SUNDERING_DAMAGE, records);
}

export function registerSunderingDamage(root: Doc, report: (error: unknown) => void): void {
  const applying = new Set<string>();
  root.Hooks.on('midi-qol.DamageRollComplete', (workflow: Doc) => stageSunderingDamage(workflow, root).catch(report));
  root.Hooks.on('dnd5e.applyDamage', (actor: Doc, amount: number, options: Doc) => {
    async function publish(): Promise<void> {
      if (!root.game.user.isActiveGM || !(amount > 0) || options.midiUndo || !options.bloodHunterSunderingIncluded) return;
      const cardUuid = options.midi?.itemCardUuid;
      const card = options.originatingMessage ?? options.origin ?? (cardUuid && root.fromUuidSync(cardUuid, { strict: false }));
      const targetUuid = options[NATIVE_MARKED_TARGET] ?? options.midi?.targetUuid;
      const record = sunderingDamageRecords(card).find(entry => entry.targetUuid === targetUuid);
      if (!record || !markedAmount(card, record)) return;
      const target = root.fromUuidSync(targetUuid, { strict: false });
      if (!target || target.actor?.uuid !== actor.uuid || target.parent?.id !== card.speaker.scene) return;
      const path = 'flags.' + MODULE_ID + '.' + CUE + '.' + target.id;
      const key = card.uuid + '.' + target.id;
      if (applying.has(key) || card.getFlag(MODULE_ID, CUE)?.[target.id]) return;
      applying.add(key);
      try {
        await card.update({ [path]: { targetUuid, startAt: Date.now() + 225, gmOnly: record.gmOnly } });
      } finally {
        applying.delete(key);
      }
    }
    publish().catch(report);
  });
}
