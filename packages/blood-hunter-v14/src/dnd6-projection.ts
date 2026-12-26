import { asArray, asRecord, stringValue } from './internals';
import { refreshNativeBloodHunterItemLogicalHash } from './item-hash';
import type { NativeBloodHunterPackage } from './types';

// Exact dnd5e 6.x ActiveEffect key migrations matching ActiveEffect5e.SHIM_FIELDS
// and BONUS_SHIM_REGEX (6.0.2 / 6.1.2).
const DND6_STATIC_EFFECT_KEY_MAP: Readonly<Record<string, string>> = {
  'system.attributes.concentration.bonuses.save': 'system.attributes.concentration.roll.bonus',
  'system.attributes.death.bonuses.save': 'system.attributes.death.roll.bonus',
  'system.attributes.init.bonus': 'system.attributes.init.roll.bonus',
  'system.attributes.movement.speed': 'system.attributes.movement.speeds.walk',
  'system.attributes.movement.burrow': 'system.attributes.movement.speeds.burrow',
  'system.attributes.movement.climb': 'system.attributes.movement.speeds.climb',
  'system.attributes.movement.fly': 'system.attributes.movement.speeds.fly',
  'system.attributes.movement.jump': 'system.attributes.movement.speeds.jump',
  'system.attributes.movement.swim': 'system.attributes.movement.speeds.swim',
  'system.attributes.movement.walk': 'system.attributes.movement.speeds.walk',
  'system.attributes.senses.darkvision': 'system.attributes.senses.ranges.darkvision',
  'system.attributes.senses.blindsight': 'system.attributes.senses.ranges.blindsight',
  'system.attributes.senses.tremorsense': 'system.attributes.senses.ranges.tremorsense',
  'system.attributes.senses.truesight': 'system.attributes.senses.ranges.truesight',
  'system.bonuses.mwak.attack': 'system.rolls.attack.mwak.bonus',
  'system.bonuses.msak.attack': 'system.rolls.attack.msak.bonus',
  'system.bonuses.rwak.attack': 'system.rolls.attack.rwak.bonus',
  'system.bonuses.rsak.attack': 'system.rolls.attack.rsak.bonus',
  'system.bonuses.mwak.damage': 'system.rolls.damage.mwak.bonus',
  'system.bonuses.msak.damage': 'system.rolls.damage.msak.bonus',
  'system.bonuses.rwak.damage': 'system.rolls.damage.rwak.bonus',
  'system.bonuses.rsak.damage': 'system.rolls.damage.rsak.bonus',
  'system.bonuses.abilities.check': 'system.rolls.ability.check.bonus',
  'system.bonuses.abilities.save': 'system.rolls.ability.save.bonus',
  'system.bonuses.abilities.skill': 'system.rolls.ability.skill.bonus',
};
const DND6_BONUS_SHIM_REGEX = /^system\.(abilities|skills|tools)\.(\w+)\.bonuses\.(check|save)$/;

export function findDeprecatedDnd6EffectKey(key: string): string | undefined {
  const mapped = DND6_STATIC_EFFECT_KEY_MAP[key];
  if (mapped) return mapped;
  const match = DND6_BONUS_SHIM_REGEX.exec(key);
  if (!match) return undefined;
  const [, category, name, kind] = match;
  return `system.${category}.${name}.${category === 'abilities' ? `${kind}.` : ''}roll.bonus`;
}

export function projectDnd6EffectKey(key: string): string {
  return findDeprecatedDnd6EffectKey(key) ?? key;
}

/** Project the locked 5.3.3 Advancement content to the 6.0.2 stored shape without rekeying grants. */
export function projectDnd6Advancements(pkg: Omit<NativeBloodHunterPackage, 'logicalHash'>): void {
  for (const item of [...pkg.classes, ...pkg.subclasses, ...pkg.features]) {
    const advancements = Object.values(asRecord(item.system.advancement)).map(asRecord);
    for (const advancement of advancements) {
      advancement.name = advancement.title;
      delete advancement.title;
      if (advancement.icon !== undefined) {
        advancement.img = advancement.icon;
        delete advancement.icon;
      }
      if (advancement.type === 'ItemChoice') {
        const configuration = asRecord(advancement.configuration);
        configuration.pool = asArray<string>(configuration.pool).map((uuid) => ({ uuid }));
      }
    }
    if (advancements.length > 0) refreshNativeBloodHunterItemLogicalHash(item);
  }
}

/** Migrate deprecated v12/5.x ActiveEffect change keys to canonical dnd5e 6.x paths without changing IDs. */
export function projectDnd6EffectKeys(pkg: Omit<NativeBloodHunterPackage, 'logicalHash'>): void {
  const updatedByDocumentId = new Map<string, Map<string, string[]>>();
  for (const item of [...pkg.classes, ...pkg.subclasses, ...pkg.features]) {
    let itemChanged = false;
    const effectKeys = new Map<string, string[]>();
    for (const effect of item.effects) {
      let effectChanged = false;
      const changes = asArray<Record<string, unknown>>(effect.changes);
      for (const change of changes) {
        const key = stringValue(change.key);
        if (!key) continue;
        const replacement = findDeprecatedDnd6EffectKey(key);
        if (replacement) {
          change.key = replacement;
          effectChanged = true;
          itemChanged = true;
        }
      }
      if (effectChanged && typeof effect._id === 'string') {
        effectKeys.set(effect._id, changes.map((change) => stringValue(change.key) ?? '(missing key)'));
      }
    }
    if (itemChanged) {
      refreshNativeBloodHunterItemLogicalHash(item);
      updatedByDocumentId.set(item._id, effectKeys);
    }
  }
  if (updatedByDocumentId.size === 0) return;
  for (const entry of pkg.coverageLedger) {
    const effectKeys = entry.canonicalDocumentId ? updatedByDocumentId.get(entry.canonicalDocumentId) : undefined;
    if (!effectKeys) continue;
    for (const semantic of entry.effects.semantics) {
      const nextKeys = effectKeys.get(semantic.id);
      if (!nextKeys) continue;
      for (const [index, change] of semantic.changes.entries()) {
        if (nextKeys[index] !== undefined) change.key = nextKeys[index]!;
      }
      const statusesIndex = semantic.boundary.indexOf('；statuses ');
      if (semantic.boundary.startsWith('应用 change keys ') && statusesIndex !== -1) {
        semantic.boundary = `应用 change keys ${nextKeys.join(', ') || '无'}${semantic.boundary.slice(statusesIndex)}`;
      }
    }
  }
}
