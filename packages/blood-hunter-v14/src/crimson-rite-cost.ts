import { BLOOD_HUNTER_MODULE_ID as MODULE } from './constants';
import type { JsonObject, NativeItemSource } from './types';

export const RITE_COST = 'crimsonRiteCost';
export const HEMOCRAFT_DIE = '@scale.blood-hunter.hemocraft';

export interface CrimsonRiteCost {
  enchantId: string;
  lossId: string;
}

function record(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {};
}

export function crimsonRiteCostUpdate(item: Pick<NativeItemSource, 'type' | 'system' | 'effects' | 'flags'>) {
  const itemFlags = record(item.flags);
  if (item.type !== 'feat' || record(itemFlags[MODULE])[RITE_COST]) return;
  const effects = Array.isArray(item.effects) ? item.effects.map(record) : [];
  const riteEffects = new Set(effects.filter(effect => effect.type === 'enchantment'
    && record(record(effect.flags).fvttJsonGenerator).bloodHunterRite === true).map(effect => effect._id));
  if (!riteEffects.size) return;
  const activities = record(record(item.system).activities);
  const enchantments = Object.values(activities).map(record).filter(activity => activity.type === 'enchant'
    && Array.isArray(activity.effects) && activity.effects.some(effect => riteEffects.has(record(effect)._id)));
  if (enchantments.length !== 1) return;
  const enchant = enchantments[0]!;
  const enchantMidi = record(enchant.midiProperties);
  const lossId = enchantMidi.triggeredActivityId;
  if (typeof enchant._id !== 'string' || typeof lossId !== 'string') return;
  const loss = record(activities[lossId]);
  const parts = record(loss.damage).parts;
  if (loss.type !== 'damage' || !Array.isArray(parts) || parts.length !== 1
      || record(record(parts[0]).custom).formula !== HEMOCRAFT_DIE) return;
  const cost: CrimsonRiteCost = { enchantId: enchant._id, lossId };
  const { damage: _damage, ...lossBase } = loss;
  const legacyMacros = record(itemFlags['midi-qol']).onUseMacroName;
  const onUseMacroName = typeof legacyMacros === 'string' ? legacyMacros.split(',').filter(entry =>
    ![cost.lossId, cost.enchantId].some(id => entry.trim().endsWith(`]ActivityMacro-${id}`))).join(',') : undefined;
  return {
    cost,
    enchant: { ...enchant, midiProperties: { ...enchantMidi, triggeredActivityId: '' } },
    loss: { ...lossBase, type: 'utility', roll: { formula: '' },
      macroData: { ...record(loss.macroData), command: '' },
      midiProperties: { ...record(loss.midiProperties), automationOnly: true },
      description: { ...record(loss.description), chatFlavor: '激活血仪时已结算失血。此活动保留用于旧卡识别。' } },
    onUseMacroName,
  };
}
