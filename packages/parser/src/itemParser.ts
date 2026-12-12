import { itemRandomSummonRules, itemSummonBinding, itemSummonRules, readItemEnchantment, readItemRandomSummon, readItemSpellStorage, readItemSummon, readItemTimedSpeed, resolveFormalItemCategory } from '@fvtt-json-generator/models/item';
import * as yaml from 'js-yaml';
import { detectItemRoute } from './itemRouter';
import { parseItemLastChargeCheck } from './item-last-charge';
import type { ItemParserStrategy } from './itemStrategy';
import type { ParsedItem, ItemRarity, AttunementType, ItemType, UsesData, ItemStage, ItemContainerData, ItemSpellScrollData, ItemSpellStorageData, ItemSummonData, ItemTimedSpeedData, ItemEnchantmentData } from '@fvtt-json-generator/models/item';
import type { ActionData, Damage } from '@fvtt-json-generator/models/action';
import { i18n } from './i18n';
import {
  isWeaponMasteryId,
  parseWeaponConfiguration,
  type WeaponConfiguration,
} from '@fvtt-json-generator/contracts/weapon-properties';

const RING_ITEM_TYPE = /^(?:戒指|ring|饰物|饰品|accessory)(?:\s*[（(]\s*(?:戒指|ring)\s*[）)])?$|^(?:戒指|ring)\s+(?:戒指|ring)$/iu;
const TRAIT_HEADING = /^\*\*([^*]+?)(?:[.。:：]\*\*|\*\*(?:[.。:：]|(?=\s|$)))\s*(.*)$/u;

function isRingItemType(type: string): boolean {
  return /(?:戒指|\bring\b)/iu.test(type) && RING_ITEM_TYPE.test(type.trim());
}

function isIntegerWithin(value: unknown, minimum: number, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

function readCapacityMeasure<T extends string>(
  field: unknown, allowedUnits: readonly T[], path: string, minimum?: number,
): { value: number; units: T } | undefined {
  if (field === undefined) return undefined;
  const measure = field as { value?: number; units?: T } | null;
  if (typeof measure?.value !== 'number' || !Number.isFinite(measure.value)
    || (minimum === undefined ? measure.value <= 0 : measure.value < minimum)
    || !measure.units || !allowedUnits.includes(measure.units)) {
    throw new Error(`${path} requires a supported unit and a valid numeric value.`);
  }
  return { value: measure.value, units: measure.units };
}

// source-derived: explicit AC gains must not disappear merely because "additional" is absent.
function unresolvedArmorClauses(body: string): string[] {
  return body.split(/[。.!?；;\n]+/).map((clause) => clause.trim()).filter((clause) =>
    /(?:护甲等级|\bAC\b|armor class)/i.test(clause)
    && /\+\s*\d+/.test(clause)
    && /(?:获得|加值|提高|提升|增加|gain|bonus|increase|improve|raise)/i.test(clause)
    && !/(?:不能|不会|无法|不提供|不提高|不提升|不增加|does not|do not|doesn't|cannot|can't|no bonus)/i.test(clause));
}

/**
 * Item parser - handles layout: item frontmatter content
 * Full implementation in T7-T10
 */
export class ItemParser implements ItemParserStrategy {
  readonly type = 'item' as const;

  canParse(content: string): boolean {
    return detectItemRoute(content);
  }

  parse(content: string, normalizedBody?: string): ParsedItem {
    const { frontmatter, body } = this.splitContent(content);
    const rawData = yaml.load(frontmatter) as Record<string, unknown>;

    const name = this.parseName(rawData);
    const englishName = this.parseEnglishName(rawData);
    const type = this.parseType(rawData);
    const img = this.parseImage(rawData);
    const nativeMastery = this.parseNativeMastery(rawData);
    const weaponConfiguration = this.parseWeaponConfiguration(
      rawData['weapon-properties'] ?? rawData.weaponProperties ?? rawData['武器特性'],
      'weapon-properties',
    );
    const rarity = this.parseRarity(rawData);
    const attunement = this.parseAttunement(rawData);

    const itemMechanics = this.parseItemMechanics(rawData['item-mechanics']);
    const preservedSource = itemMechanics && /^\s*## 原始资料（Intake 保留）[ \t]*\r?\n/u.exec(body);
    const sourceBody = preservedSource ? body.slice(preservedSource[0].length).trim() : body;
    const headerInfo = this.parseHeaderLine(sourceBody);

    const finalName = (name && name !== 'Unknown Item') ? name : (headerInfo.name ?? 'Unknown Item');
    const finalEnglishName = englishName ?? headerInfo.englishName;
    const finalRarity = rarity ?? headerInfo.rarity;
    const finalAttunement = attunement ?? headerInfo.attunement;
    const sourceType = type || headerInfo.type || 'loot';
    const category = resolveFormalItemCategory(sourceType);
    const container = itemMechanics?.container;
    if (container && ((category?.type !== 'container' && category?.subtype !== 'wondrous')
      || itemMechanics?.uses || itemMechanics?.structuredActions)) {
      throw new Error('An item-mechanics container requires a Container or Wondrous Item source without Activities or use pools.');
    }
    const finalType = container ? 'container' : category?.type ?? this.classifyItemType(sourceType);
    const equipmentSubtype = finalType === 'container' ? undefined : category?.subtype === 'wondrous' ? 'wondrous'
      : isRingItemType(sourceType) || category?.subtype === 'ring' ? 'ring'
      : finalType === 'wand' || finalType === 'rod' ? finalType : undefined;
    const consumableSubtype = category?.subtype === 'potion' || category?.subtype === 'scroll' ? category.subtype : undefined;

    // The source header can qualify who may attune, beyond the native attunement flag.
    const description = preservedSource ? sourceBody : this.extractDescription(body);
    if (itemMechanics && finalType === 'loot' && category?.type !== 'loot') {
      throw new Error(`Unsupported item-mechanics source type "${sourceType}"; use an explicit known Item category.`);
    }
    const consumesPotion = itemMechanics?.consumesPotion;
    if (consumesPotion && consumableSubtype !== 'potion') {
      throw new Error('An item-mechanics Heal consuming one bottle requires an explicitly typed Potion.');
    }
    const spellScroll = itemMechanics?.spellScroll;
    if (spellScroll && (consumableSubtype !== 'scroll' || itemMechanics?.uses || itemMechanics?.structuredActions)) {
      throw new Error('A standard spell-scroll requires an explicit Scroll source category and no separate Activities or use pool.');
    }
    const enchantment = itemMechanics?.enchantment;
    if (itemMechanics && enchantment && (category?.subtype || itemMechanics.uses || itemMechanics.structuredActions
      || itemMechanics.weaponBonus || container || spellScroll
      || nativeMastery || weaponConfiguration
      || (enchantment.kind === 'enchant-weapon-bonus' ? finalType !== 'weapon' || (finalAttunement && finalAttunement !== 'none')
        : finalType !== 'armor' || finalRarity !== 'rare' || finalAttunement !== 'required'))) {
      throw new Error('An enchantment template requires the supported generic Weapon or attuned rare Armor category, with no separate item mechanics.');
    }
    const spellStorage = itemMechanics?.spellStorage;
    if (itemMechanics && spellStorage && (equipmentSubtype !== 'ring' || finalAttunement !== 'required' || finalRarity !== 'rare'
      || itemMechanics.structuredActions || itemMechanics.uses || container || spellScroll || enchantment)) {
      throw new Error('Spell storage needs a rare, attuned Ring without another activity or shared use pool.');
    }
    const timedSpeed = itemMechanics?.timedSpeed;
    if (itemMechanics && timedSpeed && (equipmentSubtype !== 'wondrous' || finalAttunement !== 'required'
      || itemMechanics.structuredActions || itemMechanics.uses || container || spellScroll || enchantment || spellStorage)) {
      throw new Error('Timed speed requires one attuned Wondrous Item without a separate use pool or activity.');
    }
    const summon = itemMechanics?.summon;
    if (summon) {
      const binding = itemSummonBinding(body);
      const rules = itemSummonRules(body);
      if (equipmentSubtype !== 'wondrous' || itemMechanics.structuredActions || itemMechanics.uses
        || container || enchantment || spellScroll || spellStorage || timedSpeed
        || binding?.actorName !== summon.actorName || binding.actorUuid !== summon.actorUuid
        || rules?.rangeFeet !== summon.rangeFeet || rules.durationHours !== summon.durationHours || rules.cooldownDays !== summon.cooldownDays) {
        throw new Error('A figurine Summon requires one source-bound Compendium Actor, the stated range, duration and cooldown, and no separate activity or uses.');
      }
    }
    const stageSource = description ?? body;
    const sourceStages = parseItemStages(stageSource);
    const stagedBody = sourceStages.length > 1 ? stageSource.slice(0, sourceStages[1]!.sourceStart) : undefined;
    if (stagedBody) {
      for (const stage of sourceStages.slice(1)) stage.actions = this.stageManualActivities(stage);
    }
    const uses = itemMechanics ? itemMechanics.uses : this.parseUses(stagedBody ?? body);
    const lastChargeCheck = uses && !consumesPotion && !spellScroll && finalType !== 'consumable'
      ? parseItemLastChargeCheck(stagedBody ?? description ?? body) : undefined;
    const armor = this.parseArmor(stagedBody ?? body, category?.subtype === 'shield' ? 'shield' : type, headerInfo.type);
    const weaponBonus = itemMechanics?.weaponBonus;
    if (weaponBonus && ((finalType !== 'weapon' && finalType !== 'staff')
      || (category?.subtype && category.subtype !== weaponBonus.baseItem))) {
      throw new Error('An item-mechanics weapon bonus requires an explicit, matching Weapon or Staff.');
    }
    const weapon = enchantment ? undefined : this.parseWeapon(type, headerInfo.type, weaponBonus?.baseItem);
    if (itemMechanics?.structuredActions?.effects?.some(({ passiveEffect }) => passiveEffect?.type !== 'acBonus')
      && !['equipment', 'armor', 'weapon', 'staff', 'rod', 'wand'].includes(finalType)) {
      throw new Error('Item passive saves, resistance, and speed require a native equippable Item.');
    }
    const properties = armor?.magicalBonus ? ['mgc'] : weapon?.properties;
    const weight = armor?.baseItem === 'shield'
      // schema-derived: the locked dnd5e 4.3.9 and 5.3.3 shield records
      // both define the base shield as 6 lb.
      ? { value: 6, units: 'lb' as const }
      : weapon?.weight ?? container?.itemWeight;
    const parsedWeapon = weapon?.weapon
      ? { ...weapon.weapon, ...(nativeMastery ? { mastery: nativeMastery } : {}) }
      : undefined;

    let stages: ItemStage[];
    let structuredActions: ParsedItem['structuredActions'];

    if (itemMechanics) {
      stages = sourceStages;
      structuredActions = itemMechanics.structuredActions;
      if (finalType === 'armor' && armor?.baseItem === 'shield' && armor.magicalBonus !== null && structuredActions?.effects) {
        // The same source bonus already belongs on the native shield armor field.
        const duplicate = structuredActions.effects.findIndex(({ passiveEffect }) =>
          passiveEffect?.type === 'acBonus' && passiveEffect.value === armor.magicalBonus);
        if (duplicate >= 0) structuredActions.effects.splice(duplicate, 1);
      }
      if (weaponBonus && weapon) {
        structuredActions ??= {};
        const ordinary = (attackType: 'mwak' | 'rwak', range: string, name: string): ActionData => ({
          name,
          type: 'attack',
          attack: { type: attackType, range, includeBase: true, damage: [] },
          useAction: { activation: 'action', consumption: 0 },
          activity: { target: { template: { type: '', size: '', units: 'ft' }, affects: { type: 'creatureOrObject', count: 1 } } },
        });
        const attackModes = [ordinary('mwak', '5', '近战攻击 Melee Attack')];
        if (weapon.range.value && weapon.range.long) {
          attackModes.push(ordinary('rwak', `${weapon.range.value}/${weapon.range.long}`, '投掷攻击 Thrown Attack'));
        }
        structuredActions.attacks = [...attackModes, ...(structuredActions.attacks ?? [])];
      }
    } else if (normalizedBody) {
      // Parse YAML when normalizedBody is provided
      const yamlData = yaml.load(normalizedBody) as Record<string, unknown>;
      stages = this.parseYamlStages(yamlData);
      structuredActions = this.parseYamlActions(yamlData);
    } else if (stagedBody) {
      stages = sourceStages;
      structuredActions = this.parseStagedBaseActions(stagedBody);
    } else {
      // Fall back to regex-based parsing
      stages = sourceStages;
      const attacks = this.parseAttackTraits(body);
      const { saves: namedSaves } = this.parseSaveTraits(body);
      const utilities = this.parseUtilityTraits(body);
      const casts = this.parseCastTraits(body);
      const { saves: bulletSaves, ...bulletAbilities } = this.parseBulletAbilities(body);
      const saves = [...(namedSaves ?? []), ...(bulletSaves ?? [])];
      for (const action of [...(attacks.attacks ?? []), ...saves]) {
        const cost = action.useAction?.consumption;
        if (cost && (!uses || cost > Number(uses.max))) {
          throw new Error('“' + action.name + '”的充能消耗超出已声明的物品充能，请核对总数和本次消耗。');
        }
      }

      const allActions = {
        ...attacks,
        ...(saves.length ? { saves } : {}),
        ...utilities,
        ...casts,
        ...bulletAbilities,
      };
      structuredActions = Object.keys(allActions).length > 0 ? allActions as any : undefined;
    }

    const randomSummonSource = description ?? body;
    const randomSummonRules = equipmentSubtype === 'wondrous' ? itemRandomSummonRules(randomSummonSource) : undefined;
    const randomSummon = randomSummonRules && readItemRandomSummon(randomSummonSource, randomSummonRules);
    if (randomSummonRules && (!randomSummon || summon || uses || structuredActions || stagedBody || enchantment || spellStorage || timedSpeed)) {
      throw new Error('A table-based Summon requires one rollable Compendium RollTable and one numbered Compendium NPC link per die result, without a separate activity or use pool.');
    }

    return {
      name: finalName,
      englishName: finalEnglishName,
      type: finalType,
      img,
      rarity: finalRarity,
      attunement: finalAttunement,
      ...(equipmentSubtype ? { equipmentSubtype } : {}),
      ...(consumableSubtype ? { consumableSubtype } : {}),
      ...(consumesPotion ? { consumesPotion } : {}),
      ...(container ? { container } : {}),
      ...(spellScroll ? { spellScroll } : {}),
      ...(spellStorage ? { spellStorage } : {}),
      ...(timedSpeed ? { timedSpeed } : {}),
      ...(summon ? { summon } : {}),
      ...(randomSummon ? { randomSummon } : {}),
      ...(lastChargeCheck ? { lastChargeCheck } : {}),
      ...(enchantment ? { enchantment } : {}),
      ...(weaponBonus ? { weaponBonus: weaponBonus.value } : {}),
      description,
      source: typeof rawData.source === 'string' ? rawData.source
        : typeof rawData['来源'] === 'string' ? rawData['来源'] : undefined,
      unresolvedMechanics: armor && armor.magicalBonus === null
        ? unresolvedArmorClauses(body) : undefined,
      ...(parsedWeapon ? { weapon: parsedWeapon } : {}),
      ...(nativeMastery ? { nativeMastery } : {}),
      ...(weapon?.damage ? { damage: weapon.damage } : {}),
      ...(weapon?.range ? { range: weapon.range } : {}),
      ...(weaponConfiguration ? { weaponConfiguration } : {}),
      armor,
      properties,
      weight,
      uses,
      stages,
      ...(stagedBody ? { stagePreamble: stageSource.slice(0, sourceStages[0]!.sourceStart).trim() } : {}),
      structuredActions,
    };
  }

  /**
   * Parse the formal Item Intake contract.  It deliberately lives in
   * frontmatter so the original prose can remain intact below it; this makes
   * a generated Markdown file both reviewable by a GM and repeatable by the
   * deterministic Item parser.
   */
  private parseItemMechanics(value: unknown): {
    uses?: UsesData;
    consumesPotion?: true;
    container?: ItemContainerData;
    spellScroll?: ItemSpellScrollData;
    spellStorage?: ItemSpellStorageData;
    timedSpeed?: ItemTimedSpeedData;
    summon?: ItemSummonData;
    enchantment?: ItemEnchantmentData;
    weaponBonus?: { baseItem: string; value: number };
    structuredActions?: ParsedItem['structuredActions'];
  } | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('item-mechanics must be a mapping.');
    }
    const contract = value as Record<string, unknown>;
    if (contract.schemaVersion !== 1) {
      throw new Error('item-mechanics.schemaVersion must be 1.');
    }

    let uses = this.parseMechanicUses(contract.uses, 'item-mechanics.uses');
    let consumesPotion: true | undefined;
    let container: ItemContainerData | undefined;
    let spellScroll: ItemSpellScrollData | undefined;
    let spellStorage: ItemSpellStorageData | undefined;
    let timedSpeed: ItemTimedSpeedData | undefined;
    let summon: ItemSummonData | undefined;
    let enchantment: ItemEnchantmentData | undefined;
    let weaponBonus: { baseItem: string; value: number } | undefined;

    if (!Array.isArray(contract.abilities)) {
      throw new Error('item-mechanics.abilities must be an array.');
    }
    const effects: ActionData[] = [];
    const usesActions: ActionData[] = [];
    const spells: ActionData[] = [];
    const saves: ActionData[] = [];
    const attacks: ActionData[] = [];
    for (const [index, entry] of contract.abilities.entries()) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        throw new Error(`item-mechanics.abilities[${index}] must be a mapping.`);
      }
      const ability = entry as Record<string, unknown>;
      const id = typeof ability.id === 'string' && ability.id.trim()
        ? ability.id.trim()
        : `ability-${index + 1}`;
      const kind = ability.kind;
      const path = `item-mechanics.abilities[${index}]`;
      if (kind === 'summon-creature') {
        const definition = readItemSummon(ability);
        if (summon || !definition) throw new Error(path + ' requires one exact Compendium Actor and positive range, duration and cooldown.');
        summon = definition;
        continue;
      }
      if (kind === 'timed-speed') {
        const definition = readItemTimedSpeed(ability);
        if (timedSpeed || !definition) throw new Error(`${path} requires one positive cumulative duration in seconds.`);
        timedSpeed = definition;
        continue;
      }
      if (kind === 'spell-storage') {
        const definition = readItemSpellStorage(ability);
        if (spellStorage || !definition)
          throw new Error(`${path} needs one five-level store and an explicit source spell list within that capacity.`);
        spellStorage = definition;
        continue;
      }
      if (kind === 'enchant-weapon-bonus' || kind === 'enchant-armor-resistance') {
        const definition = readItemEnchantment(ability);
        if (!definition || enchantment) throw new Error(`${path} requires one enchantment template with distinct supported variants.`);
        enchantment = definition;
        continue;
      }
      if (kind === 'spell-scroll') {
        const { level, spell } = ability;
        if (spellScroll || (level === undefined && spell === undefined) || (level !== undefined && !isIntegerWithin(level, 0, 9))) {
          throw new Error(`${path} requires one bound spell or a template with a known level from 0 to 9.`);
        }
        if (spell !== undefined) {
          const identity = spell as Partial<NonNullable<ItemSpellScrollData['spell']>> | null;
          if (typeof identity?.identifier !== 'string' || !identity.identifier.trim()
            || typeof identity.name !== 'string' || !identity.name.trim()) {
            throw new Error(`${path} requires a spell identifier and canonical English name.`);
          }
          spellScroll = { level: level as number | undefined, spell: { identifier: identity.identifier, name: identity.name } };
        } else {
          spellScroll = { level: level as number };
        }
        continue;
      }
      if (kind === 'container') {
        if (container) throw new Error('Use one container definition for the Item.');
        const { count, weightlessContents } = ability;
        if ((count !== undefined && !isIntegerWithin(count, 1)) || typeof weightlessContents !== 'boolean') {
          throw new Error(`${path} requires a positive integer count when supplied and an explicit weightlessContents boolean.`);
        }
        const weight = readCapacityMeasure(ability.weight, ['lb', 'kg'] as const, `${path}.weight`);
        const volume = readCapacityMeasure(ability.volume, ['cubicFoot', 'liter'] as const, `${path}.volume`);
        const itemWeight = readCapacityMeasure(ability.itemWeight, ['lb', 'kg'] as const, `${path}.itemWeight`, 0);
        if (!count && !weight && !volume && !weightlessContents) {
          throw new Error(`${path} requires a stated capacity limit or weightless contents.`);
        }
        container = { ...(count ? { count: Number(count) } : {}), weight, volume, itemWeight, weightlessContents };
        continue;
      }
      if (kind === 'heal' || kind === 'utility') {
        const name = typeof ability.name === 'string' && ability.name.trim() ? ability.name.trim() : id;
        const englishName = typeof ability.englishName === 'string' ? ability.englishName.trim() : undefined;
        const { activation, consumption } = ability;
        if (kind === 'heal') {
          const { target, range, formula } = ability;
          if ((activation !== 'action' && activation !== 'bonus') || consumption !== 1
            || typeof formula !== 'string' || !/^(?:[1-9]\d*d[1-9]\d*(?:\s*\+\s*\d+)?|[1-9]\d*)$/iu.test(formula)
            || (target !== 'self' && target !== 'creature')
            || (target === 'creature' ? !isIntegerWithin(range, 1) : range !== undefined)) {
            throw new Error(`${path} Heal requires a one-bottle cost, explicit healing formula, action or bonus action, and self or a creature at a positive range.`);
          }
          if (uses && (uses.max !== '1' || uses.recovery.length !== 0)) {
            throw new Error(`${path} Heal potions require a one-use Item pool without recovery.`);
          }
          uses ??= { max: '1', spent: 0, recovery: [] };
          consumesPotion = true;
          usesActions.push({
            name, englishName, logicalPath: `item-mechanics/${id}`, type: 'heal',
            healing: { formula: formula.toLowerCase(), type: 'healing', target: { type: target, count: 1 } },
            useAction: { activation, consumption },
            ...(target === 'creature' ? { activity: { range: { value: String(range), units: 'ft' } } } : {}),
          });
        } else {
          const { trigger } = ability;
          if (activation !== 'reaction' || typeof trigger !== 'string' || !trigger.trim()
            || !isIntegerWithin(consumption, 0, uses ? Number(uses.max) : 0)) {
            throw new Error(`${path} Utility requires a reaction trigger and an explicit, valid Item-use cost.`);
          }
          usesActions.push({
            name, englishName, logicalPath: `item-mechanics/${id}`, type: 'use',
            useAction: { activation, consumption, condition: trigger.trim() },
            activity: this.parseItemMechanicsActivity(ability, index),
            ...(typeof ability.description === 'string' ? { desc: ability.description } : {}),
          });
        }
        continue;
      }
      if (kind === 'weapon-bonus') {
        if (weaponBonus || typeof ability.baseItem !== 'string' || !isIntegerWithin(ability.value, 1, 3)) {
          throw new Error(`${path} requires one standard base weapon and a bonus from +1 to +3.`);
        }
        weaponBonus = { baseItem: ability.baseItem, value: ability.value };
        continue;
      }
      if (kind === 'attack') {
        const attackType = ability.attackType ?? ability['攻击类型'];
        const toHit = ability.toHit ?? ability['命中'];
        const range = ability.range ?? ability['范围'];
        if (typeof attackType !== 'string' || !['mwak', 'rwak', 'msak', 'rsak'].includes(attackType.trim().toLowerCase())) {
          throw new Error(`item-mechanics.abilities[${index}].attackType must be a supported attack type.`);
        }
        if (toHit !== undefined && (typeof toHit !== 'number' || !Number.isSafeInteger(toHit))) {
          throw new Error(`${path}.toHit must be an integer when the source supplies a fixed modifier.`);
        }
        const rawActivation = ability.activation;
        const structured = rawActivation !== undefined || toHit === undefined || ability.target !== undefined;
        const consumption = ability.consumption ?? 0;
        if (structured && ((!['action', 'bonus', 'reaction', 'free'].includes(String(rawActivation ?? 'action')))
          || !isIntegerWithin(consumption, 0, uses ? Number(uses.max) : 0)
          || (ability.ability !== undefined && (toHit !== undefined || !['str', 'dex', 'con', 'int', 'wis', 'cha'].includes(String(ability.ability)))))) {
          throw new Error(`${path} Attack requires a supported action and cost. A fixed modifier cannot also name an attack ability.`);
        }
        if (typeof range !== 'string' || !range.trim()) {
          throw new Error(`item-mechanics.abilities[${index}].range must be explicit.`);
        }
        const explicitAttackAbility = structured && toHit === undefined && typeof ability.ability === 'string';
        const damage = this.parseItemMechanicsDamage(ability.damage, index, explicitAttackAbility);
        if (damage.length === 0) {
          throw new Error(`item-mechanics.abilities[${index}].damage must contain at least one damage part.`);
        }
        const name = typeof ability.name === 'string' && ability.name.trim()
          ? ability.name.trim()
          : id;
        const englishName = typeof ability.englishName === 'string' && ability.englishName.trim()
          ? ability.englishName.trim()
          : undefined;
        const normalizedAttackType = attackType.trim().toLowerCase() as NonNullable<ActionData['attack']>['type'];
        attacks.push({
          name,
          ...(englishName ? { englishName } : {}),
          logicalPath: `item-mechanics/${id}`,
          type: 'attack',
          ...(structured ? {
            useAction: { consumption: consumption as number, activation: this.mapActivation(String(rawActivation ?? 'action')) },
            activity: this.parseItemMechanicsActivity({ target: ability.target }, index),
          } : {}),
          attack: {
            type: normalizedAttackType,
            ...(typeof ability.ability === 'string' ? { ability: ability.ability.trim() as NonNullable<ActionData['attack']>['ability'] } : {}),
            ...(toHit === undefined ? {} : { toHit }),
            ...(structured ? { includeBase: false } : {}),
            range: range.trim(),
            damage,
          },
          ...(typeof ability.description === 'string' ? { desc: ability.description } : {}),
        });
        continue;
      }
      if (kind === 'passive-ac' || kind === 'passive-save' || kind === 'passive-resistance' || kind === 'passive-movement') {
        const { value, movement, damageType } = ability;
        if (kind === 'passive-resistance'
          ? !['acid', 'bludgeoning', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'piercing', 'poison', 'psychic', 'radiant', 'slashing', 'thunder'].includes(String(damageType))
          : typeof value !== 'number' || !Number.isSafeInteger(value) || value === 0
            || (kind === 'passive-movement' && !['walk', 'fly', 'swim', 'climb', 'burrow'].includes(String(movement)))) {
          throw new Error(`${path} requires an explicit bonus, speed mode, or damage type for its passive effect.`);
        }
        const passiveEffect: ActionData['passiveEffect'] = kind === 'passive-ac' ? { type: 'acBonus', value: value as number }
          : kind === 'passive-save' ? { type: 'saveBonus', value: value as number }
          : kind === 'passive-resistance' ? { type: 'resistance', value: damageType as string }
          : { type: 'movementBonus', value: value as number, movement: movement as NonNullable<ActionData['passiveEffect']>['movement'] };
        effects.push({
          name: kind === 'passive-ac' ? `AC +${value} 加值`
            : kind === 'passive-save' ? `豁免加值 Saving Throw Bonus ${value}`
            : kind === 'passive-resistance' ? `伤害抗性 Damage Resistance — ${damageType}`
            : `速度加值 Speed Bonus — ${movement} ${value}`,
          logicalPath: `item-mechanics/${id}`,
          type: 'effect',
          passiveEffect,
        });
        continue;
      }
      if (kind === 'light') {
        const activation = this.mapActivation(String(ability.activation ?? ''));
        const consumption = ability.consumption;
        const bright = ability.bright;
        const dim = ability.dim;
        if (typeof consumption !== 'number' || typeof bright !== 'number' || typeof dim !== 'number') {
          throw new Error(`item-mechanics.abilities[${index}] light requires numeric consumption, bright, and dim.`);
        }
        if (dim < bright || consumption !== 0) {
          throw new Error(`item-mechanics.abilities[${index}] light must have dim >= bright and zero consumption.`);
        }
        usesActions.push({
          name: '点亮',
          logicalPath: `item-mechanics/${id}`,
          type: 'use',
          light: {
            bright,
            dim,
            activation,
            consumption,
            ...(ability.extinguish === 'disable-effect' ? { extinguish: 'disable-effect' as const } : {}),
          },
          useAction: { consumption, activation },
        });
        continue;
      }
      if (kind === 'save') {
        const dc = ability.dc;
        const saveAbility = ability.ability;
        if (typeof dc !== 'number' || !Number.isFinite(dc) || dc < 0) {
          throw new Error(`item-mechanics.abilities[${index}].dc must be a non-negative number.`);
        }
        if (typeof saveAbility !== 'string' || !['str', 'dex', 'con', 'int', 'wis', 'cha'].includes(saveAbility.trim())) {
          throw new Error(`item-mechanics.abilities[${index}].ability must name a supported save ability.`);
        }

        const consumption = ability.consumption;
        if (typeof consumption !== 'number' || !Number.isSafeInteger(consumption) || consumption < 0 || (consumption > 0 && (!uses || consumption > Number(uses.max)))) {
          throw new Error(`item-mechanics.abilities[${index}].consumption must be an integer within the Item uses capacity.`);
        }
        const scaleConsumption = ability['scale-consumption'];
        if (scaleConsumption !== undefined && typeof scaleConsumption !== 'boolean') {
          throw new Error(`item-mechanics.abilities[${index}].scale-consumption must be boolean.`);
        }
        const scaleMax = ability['scale-max'];
        if (scaleConsumption === true && (
          consumption <= 0
          || (typeof scaleMax !== 'number' && typeof scaleMax !== 'string')
          || !/^\d+$/.test(String(scaleMax)) || !Number.isSafeInteger(Number(scaleMax))
          || Number(scaleMax) < consumption || !uses || Number(scaleMax) > Number(uses.max)
        )) {
          throw new Error(`item-mechanics.abilities[${index}] scaled save requires positive consumption and scale-max.`);
        }

        const rawOutcome = ability.outcome;
        const outcome = rawOutcome === undefined ? undefined : String(rawOutcome);
        if (outcome !== undefined && !['none', 'half', 'full', 'literal'].includes(outcome)) {
          throw new Error(`item-mechanics.abilities[${index}].outcome is unsupported.`);
        }
        const activity = this.parseItemMechanicsActivity(ability, index);
        const damage = this.parseItemMechanicsDamage(ability.damage, index);
        const name = typeof ability.name === 'string' && ability.name.trim()
          ? ability.name.trim()
          : id;
        const englishName = typeof ability.englishName === 'string' && ability.englishName.trim()
          ? ability.englishName.trim()
          : undefined;
        saves.push({
          name,
          ...(englishName ? { englishName } : {}),
          logicalPath: `item-mechanics/${id}`,
          type: 'save',
          save: {
            dc,
            ability: saveAbility.trim(),
            ...(outcome ? { outcome: outcome as NonNullable<ActionData['save']>['outcome'] } : {}),
            ...(typeof ability.onFail === 'string' ? { onFail: ability.onFail } : {}),
          },
          ...(damage.length > 0 ? { damage } : {}),
          ...(activity ? { activity } : {}),
          useAction: {
            consumption,
            activation: this.mapActivation(String(ability.activation ?? 'action')),
            ...(scaleConsumption === true ? {
              consumptionScaling: { allowed: true, max: String(scaleMax) },
            } : {}),
          },
          ...(typeof ability.description === 'string' ? { desc: ability.description } : {}),
        });
        continue;
      }
      if (kind === 'spell') {
        const spell = ability.spell;
        if (typeof spell !== 'object' || spell === null || Array.isArray(spell)) {
          throw new Error(`item-mechanics.abilities[${index}].spell must be a mapping.`);
        }
        const spellData = spell as Record<string, unknown>;
        if (typeof spellData.identifier !== 'string' || typeof spellData.name !== 'string') {
          throw new Error(`item-mechanics.abilities[${index}].spell requires identifier and name.`);
        }
        const path = `item-mechanics.abilities[${index}]`;
        const uuid = spellData.uuid;
        if (uuid !== undefined && (typeof uuid !== 'string'
          || !/^(?:Compendium\.[\w-]+\.[\w-]+\.)?Item\.[a-zA-Z0-9]{16}$/u.test(uuid))) {
          throw new Error(`${path}.spell.uuid must identify a world or compendium Item.`);
        }
        const activityUses = this.parseMechanicUses(ability.activityUses, `${path}.activityUses`);
        const pool = activityUses ?? uses;
        const { consumption, level, saveDc, maxCharges, activationOverride } = ability;
        if (!isIntegerWithin(consumption, 0)
          || (consumption === 0 && activityUses)
          || (consumption > 0 && (!pool || consumption > Number(pool.max)))) {
          throw new Error(`${path}.consumption must match a single uses pool with sufficient capacity.`);
        }
        if (level !== undefined && !isIntegerWithin(level, 0, 9)) throw new Error(`${path}.level must be between 0 and 9.`);
        if (saveDc !== undefined && !isIntegerWithin(saveDc, 1)) throw new Error(`${path}.saveDc must be a positive integer.`);
        if (maxCharges !== undefined && (consumption < 1 || !pool || !isIntegerWithin(maxCharges, consumption + 1, Number(pool.max))
          || !isIntegerWithin(level, 1, 9 - (maxCharges - consumption)))) {
          throw new Error(`${path}.maxCharges must fit the uses pool and raise the explicit level by one per additional charge, up to level 9.`);
        }
        if (activationOverride !== undefined && activationOverride !== true) throw new Error(`${path}.activationOverride must be true when provided.`);
        spells.push({
          name: `施展 ${spellData.name}`,
          logicalPath: `item-mechanics/${id}`,
          type: 'spell',
          spellName: spellData.name,
          englishName: spellData.name,
          spellIdentifier: spellData.identifier,
          ...(activityUses || level !== undefined || saveDc !== undefined || maxCharges !== undefined || activationOverride || uuid
            ? { itemSpell: { activityUses, level, saveDc, maxCharges, activationOverride, ...(typeof uuid === 'string' ? { uuid } : {}) } } : {}),
          useAction: {
            consumption,
            activation: this.mapActivation(String(ability.activation ?? 'action')),
          },
        });
        continue;
      }
      throw new Error(`item-mechanics.abilities[${index}].kind is unsupported.`);
    }

    const structuredActions: ParsedItem['structuredActions'] = {
      ...(attacks.length > 0 ? { attacks } : {}),
      ...(effects.length > 0 ? { effects } : {}),
      ...(usesActions.length > 0 ? { uses: usesActions } : {}),
      ...(saves.length > 0 ? { saves } : {}),
      ...(spells.length > 0 ? { spells } : {}),
    };
    return {
      uses, consumesPotion, container, spellScroll, spellStorage, timedSpeed, summon, enchantment, weaponBonus,
      structuredActions: Object.keys(structuredActions).length > 0 ? structuredActions : undefined,
    };
  }

  private parseMechanicUses(value: unknown, path: string): UsesData | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error(`${path} must be a mapping.`);
    }
    const rawUses = value as Record<string, unknown>;
    const max = rawUses.max;
    if ((typeof max !== 'number' && typeof max !== 'string') || !/^\d+$/.test(String(max)) || !Number.isSafeInteger(Number(max)) || Number(max) < 1) {
      throw new Error(`${path}.max must be a positive integer.`);
    }
    if (rawUses.recovery !== undefined && !Array.isArray(rawUses.recovery)) throw new Error(`${path}.recovery must be an array.`);
    const recovery = Array.isArray(rawUses.recovery) ? rawUses.recovery.map((entry, index) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        throw new Error(`${path}.recovery[${index}] must be a mapping.`);
      }
      const record = entry as Record<string, unknown>;
      // schema-derived: dnd5e 5.3.3 limitedUsePeriods and ItemSheet recoveryTypes.
      if (typeof record.period !== 'string' || !['lr', 'sr', 'day', 'dawn', 'dusk', 'initiative', 'turnStart', 'turnEnd', 'turn', 'recharge'].includes(record.period)
        || typeof record.type !== 'string' || !['recoverAll', 'loseAll', 'formula'].includes(record.type)) {
        throw new Error(`${path}.recovery[${index}] requires supported period and type.`);
      }
      if (record.type === 'formula' && (typeof record.formula !== 'string' || !/^\s*\d+(?:d[1-9]\d*)?(?:\s*[+-]\s*\d+)?\s*$/.test(record.formula))) throw new Error(`${path}.recovery[${index}] requires a supported numeric or dice formula.`);
      if (record.period === 'recharge' && (record.type !== 'recoverAll' || (record.formula !== undefined && !/^[2-6]$/.test(String(record.formula))))) throw new Error(`${path}.recovery[${index}] recharge requires recoverAll and a 2-6 threshold.`);
      return {
        period: record.period,
        type: record.type as UsesData['recovery'][number]['type'],
        ...(typeof record.formula === 'string' ? { formula: record.formula } : {}),
      };
    }) : [];
    return { spent: 0, max: String(max), recovery };
  }

  private parseItemMechanicsDamage(value: unknown, abilityIndex: number, allowAttackModifier = false): Damage[] {
    if (value === undefined) return [];
    const entries = Array.isArray(value) ? value : [value];
    return entries.map((entry, damageIndex) => {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].damage[${damageIndex}] must be a mapping.`);
      }
      const damage = entry as Record<string, unknown>;
      const formula = typeof damage.formula === 'string' ? damage.formula.replace(/\s+/g, '') : '';
      const type = typeof damage.type === 'string' ? damage.type.trim() : '';
      const diceFormula = allowAttackModifier ? formula.replace(/\+@mod$/u, '') : formula;
      if (!/^[1-9]\d*d[1-9]\d*(?:[+-]\d+)?$/i.test(diceFormula) || !type) {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].damage[${damageIndex}] requires formula and type.`);
      }

      let scaling: Damage['scaling'];
      if (damage.scaling !== undefined) {
        if (typeof damage.scaling !== 'object' || damage.scaling === null || Array.isArray(damage.scaling)) {
          throw new Error(`item-mechanics.abilities[${abilityIndex}].damage[${damageIndex}].scaling must be a mapping.`);
        }
        const rawScaling = damage.scaling as Record<string, unknown>;
        const mode = rawScaling.mode;
        const number = rawScaling.number;
        if (typeof mode !== 'string' || !['whole', 'half'].includes(mode) || typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0) {
          throw new Error(`item-mechanics.abilities[${abilityIndex}].damage[${damageIndex}].scaling requires whole/half mode and a non-negative integer number.`);
        }
        scaling = {
          mode: mode.trim(),
          number,
          ...(typeof rawScaling.formula === 'string' ? { formula: rawScaling.formula } : {}),
        };
      }

      return {
        formula,
        type,
        ...(Array.isArray(damage.types)
          ? { types: damage.types.filter((entry): entry is string => typeof entry === 'string') }
          : {}),
        ...(scaling ? { scaling } : {}),
      };
    });
  }

  private parseItemMechanicsActivity(
    ability: Record<string, unknown>,
    abilityIndex: number,
  ): ActionData['activity'] | undefined {
    const activity: NonNullable<ActionData['activity']> = {};
    const rawRange = ability.range;
    if (rawRange !== undefined) {
      if (typeof rawRange === 'number' || typeof rawRange === 'string') {
        activity.range = { value: String(rawRange), units: 'ft' };
      } else if (typeof rawRange === 'object' && rawRange !== null && !Array.isArray(rawRange)) {
        const range = rawRange as Record<string, unknown>;
        const value = range.value;
        const units = range.units;
        if ((typeof value !== 'number' && typeof value !== 'string') || typeof units !== 'string' || !units.trim()) {
          throw new Error(`item-mechanics.abilities[${abilityIndex}].range requires value and units.`);
        }
        activity.range = { value: String(value), units: units.trim() };
      } else {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].range must be a number or mapping.`);
      }
    }

    const rawDuration = ability.duration;
    if (rawDuration !== undefined) {
      if (typeof rawDuration !== 'object' || rawDuration === null || Array.isArray(rawDuration)) {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].duration must be a mapping.`);
      }
      const duration = rawDuration as Record<string, unknown>;
      const value = duration.value;
      const units = duration.units;
      const concentration = duration.concentration;
      if ((typeof value !== 'number' && typeof value !== 'string') || typeof units !== 'string' || typeof concentration !== 'boolean') {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].duration requires value, units, and concentration.`);
      }
      activity.duration = { value: String(value), units, concentration };
    }

    const rawTarget = ability.target;
    if (rawTarget !== undefined) {
      if (typeof rawTarget !== 'object' || rawTarget === null || Array.isArray(rawTarget)) {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].target must be a mapping.`);
      }
      const target = rawTarget as Record<string, unknown>;
      const type = target.type;
      const count = target.count;
      if (typeof type !== 'string' || !type.trim() || (typeof count !== 'number' && typeof count !== 'string')) {
        throw new Error(`item-mechanics.abilities[${abilityIndex}].target requires type and count.`);
      }
      let template = { type: '', size: '', units: 'ft' };
      if (target.template !== undefined) {
        const area = target.template as Record<string, unknown> | null;
        if (!area || !['radius', 'sphere'].includes(String(area.type)) || !isIntegerWithin(area.size, 1) || area.units !== 'ft') {
          throw new Error(`item-mechanics.abilities[${abilityIndex}].target.template requires a radius or sphere sized in feet.`);
        }
        template = { type: String(area.type), size: String(area.size), units: 'ft' };
      }
      activity.target = {
        template,
        affects: {
          count,
          type: type.trim(),
          ...(typeof target.special === 'string' ? { special: target.special } : {}),
        },
      };
    }

    return Object.keys(activity).length > 0 ? activity : undefined;
  }

  /**
   * Parse item stages from YAML data structure
   */
  private parseYamlStages(yamlData: Record<string, unknown>): ItemStage[] {
    const stages: ItemStage[] = [];
    const stagesData = yamlData['stages'];

    if (!Array.isArray(stagesData)) {
      return stages;
    }

    for (const stage of stagesData) {
      if (typeof stage !== 'object' || stage === null) {
        continue;
      }

      const stageObj = stage as Record<string, unknown>;
      const itemStage: ItemStage = {
        name: typeof stageObj['name'] === 'string' ? stageObj['name'] : '',
        description: typeof stageObj['description'] === 'string' ? stageObj['description'] : undefined,
        requirements: Array.isArray(stageObj['requirements'])
          ? stageObj['requirements'].filter((r): r is string => typeof r === 'string')
          : undefined,
      };

      // Parse structured actions from abilities within this stage
      const abilities = stageObj['abilities'];
      if (Array.isArray(abilities)) {
        itemStage.actions = this.parseYamlAbilities(abilities);
      }

      stages.push(itemStage);
    }

    return stages;
  }

  /**
   * Parse abilities array into structured action data
   */
  private parseYamlAbilities(abilities: unknown[]): NonNullable<ItemStage['actions']> {
    const effects: ActionData[] = [];
    const uses: ActionData[] = [];
    const spells: ActionData[] = [];
    const saves: ActionData[] = [];

    for (const ability of abilities) {
      if (typeof ability !== 'object' || ability === null) {
        continue;
      }

      const abilityObj = ability as Record<string, unknown>;
      const abilityType = typeof abilityObj['type'] === 'string' ? abilityObj['type'] : 'effect';
      const abilityName = typeof abilityObj['name'] === 'string' ? abilityObj['name'] : 'Unknown Ability';

      const actionData = this.convertYamlAbilityToAction(abilityObj, abilityName);
      if (!actionData) continue;

      switch (abilityType) {
        case 'effect':
          effects.push(actionData);
          break;
        case 'use':
          uses.push(actionData);
          break;
        case 'spell':
          spells.push(actionData);
          break;
        case 'save':
          saves.push(actionData);
          break;
        default:
          effects.push(actionData);
      }
    }

    return {
      ...(effects.length > 0 ? { effects } : {}),
      ...(uses.length > 0 ? { uses } : {}),
      ...(spells.length > 0 ? { spells } : {}),
      ...(saves.length > 0 ? { saves } : {}),
    };
  }

  /**
   * Convert a YAML ability object to ActionData
   */
  private convertYamlAbilityToAction(abilityObj: Record<string, unknown>, name: string): ActionData | null {
    const abilityType = typeof abilityObj['type'] === 'string' ? abilityObj['type'] : 'effect';

    // Handle AC bonus effect
    if (abilityObj['acBonus'] !== undefined) {
      const acBonus = typeof abilityObj['acBonus'] === 'number' ? abilityObj['acBonus'] : 0;
      return {
        name,
        type: 'effect',
        passiveEffect: {
          type: 'acBonus',
          value: acBonus,
          description: abilityObj['description'] as string | undefined,
        },
        desc: abilityObj['description'] as string | undefined,
      };
    }

    // Handle water breathing effect
    if (abilityObj['waterBreathing'] === true) {
      return {
        name,
        type: 'effect',
        passiveEffect: {
          type: 'senses',
          value: '水中呼吸',
          description: abilityObj['description'] as string | undefined,
        },
        desc: abilityObj['description'] as string | undefined,
      };
    }

    // Handle swimming speed effect
    if (abilityObj['swimmingSpeed'] !== undefined) {
      const speedValue = abilityObj['swimmingSpeed'];
      return {
        name,
        type: 'effect',
        passiveEffect: {
          type: 'speed',
          value: typeof speedValue === 'number' ? speedValue : 'equal',
          description: abilityObj['description'] as string | undefined,
        },
        desc: abilityObj['description'] as string | undefined,
      };
    }

    // Handle save ability (has DC)
    if (abilityObj['dc'] !== undefined || abilityType === 'save') {
      const dc = typeof abilityObj['dc'] === 'number' ? abilityObj['dc'] : 18;
      const ability = typeof abilityObj['ability'] === 'string' ? abilityObj['ability'] : 'con';
      const damages = typeof abilityObj.damage === 'string' ? this.parseAttackDamage(abilityObj.damage) : [];

      return {
        name,
        type: 'save',
        save: {
          dc,
          ability,
          onFail: abilityObj['onFail'] as string | undefined,
        },
        damage: damages.length > 0 ? damages : undefined,
        desc: abilityObj['description'] as string | undefined,
      };
    }

    // Handle spell ability
    if (abilityObj['spellName'] !== undefined || abilityType === 'spell') {
      const spellName = typeof abilityObj['spellName'] === 'string'
        ? abilityObj['spellName']
        : (abilityObj['spell'] as string | undefined);
      const usesPerDay = typeof abilityObj['usesPerDay'] === 'number' ? abilityObj['usesPerDay'] : 1;
      const activation = abilityObj['activation'] as string | undefined;

      return {
        name,
        type: 'spell',
        spellName,
        usesPerDay,
        useAction: activation ? {
          consumption: usesPerDay,
          activation: this.mapActivation(activation),
          description: abilityObj['description'] as string | undefined,
        } : undefined,
        desc: abilityObj['description'] as string | undefined,
      };
    }

    // Handle use ability (charge-consuming without DC)
    if (abilityObj['consumption'] !== undefined || abilityType === 'use') {
      const consumption = typeof abilityObj['consumption'] === 'number' ? abilityObj['consumption'] : 1;
      const activation = abilityObj['activation'] as string | undefined;

      return {
        name,
        type: 'use',
        useAction: {
          consumption,
          activation: this.mapActivation(activation || 'action'),
          description: abilityObj['description'] as string | undefined,
        },
        desc: abilityObj['description'] as string | undefined,
      };
    }

    // Default: utility/effect
    return {
      name,
      type: 'effect',
      passiveEffect: {
        type: 'other',
        description: abilityObj['description'] as string | undefined,
      },
      desc: abilityObj['description'] as string | undefined,
    };
  }

  /**
   * Parse structured actions from YAML data (top-level abilities)
   */
  private parseYamlActions(yamlData: Record<string, unknown>): ParsedItem['structuredActions'] {
    const abilities = yamlData['abilities'];

    if (!Array.isArray(abilities)) {
      return undefined;
    }

    const actions = this.parseYamlAbilities(abilities);

    return Object.keys(actions).length > 0 ? actions as any : undefined;
  }

  private mapActivation(activation: string): 'action' | 'bonus' | 'reaction' | 'free' {
    const lower = activation.toLowerCase();
    if (lower.includes('附赠') || lower.includes('bonus')) return 'bonus';
    if (lower.includes('反应') || lower.includes('reaction')) return 'reaction';
    if (lower.includes('免费') || lower.includes('free')) return 'free';
    return 'action';
  }

  private splitContent(content: string): { frontmatter: string; body: string } {
    const normalized = content.trim();

    // Standard Jekyll-style frontmatter: ---\n...\n---\nbody
    const match = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*([\s\S]*)$/);
    if (match) {
      return { frontmatter: match[1] ?? '', body: (match[2] ?? '').trim() };
    }

    const sepMatch = normalized.match(/^([\s\S]*?)\n---\s*([\s\S]*)$/);
    if (sepMatch) {
      return { frontmatter: sepMatch[1] ?? '', body: (sepMatch[2] ?? '').trim() };
    }

    return { frontmatter: normalized, body: '' };
  }

  private parseName(rawData: Record<string, unknown>): string {
    return this.readString(rawData, ['名称', 'name']) ?? 'Unknown Item';
  }

  private parseEnglishName(rawData: Record<string, unknown>): string | undefined {
    return this.readString(rawData, ['英文名', 'englishName', 'english_name']);
  }

  private parseType(rawData: Record<string, unknown>): string | undefined {
    return this.readString(rawData, ['类型', 'type', 'itemType', 'item_type']);
  }

  private parseImage(rawData: Record<string, unknown>): string | undefined {
    const image = rawData['img'] ?? rawData['image'];
    if (typeof image === 'string' && image.trim()) {
      return image.trim();
    }
    return undefined;
  }

  /**
   * Read native mastery only from the explicit source field.  A weapon name,
   * prose label, or inferred base item must never select a mastery.
   */
  private parseNativeMastery(rawData: Record<string, unknown>): NonNullable<ParsedItem['weapon']>['mastery'] {
    const value = rawData['native-mastery'] ?? rawData.nativeMastery ?? rawData['原生精通'];
    if (value === undefined || value === null || value === '') return undefined;
    const normalized = typeof value === 'string' ? value.trim() : '';
    if (!isWeaponMasteryId(normalized)) {
      throw new Error('InvalidNativeWeaponMastery: native-mastery must name one official dnd2024 mastery.');
    }
    return normalized;
  }

  /** Parse the shared versioned weapon configuration without guessing defaults. */
  private parseWeaponConfiguration(value: unknown, path: string): WeaponConfiguration | undefined {
    if (value === undefined) return undefined;
    const parsed = parseWeaponConfiguration(value);
    if (!parsed) {
      throw new Error(`InvalidWeaponConfiguration: ${path} must be a valid WeaponConfiguration.`);
    }
    return parsed;
  }

  /**
   * Classify raw type string into dnd5e ItemType
   */
  classifyItemType(rawType: string): ItemType {
    if (!rawType || !rawType.trim()) {
      return 'loot';
    }

    const lower = rawType.toLowerCase().trim();

    if (isRingItemType(lower)) return 'equipment';

    // source-derived: item metadata uses these accessory labels as the whole
    // type token, optionally followed by a parenthesized subtype.
    if (
      /^(?:饰品|饰物)(?:\s*[（(][^）)]*[）)])?$/.test(lower)
      || /^accessory(?:\s*\([^)]*\))?$/.test(lower)
    ) {
      return 'equipment';
    }

    // Chinese type mappings
    const chineseMap: Record<string, ItemType> = {
      '武器': 'weapon',
      '武器攻击': 'weapon',
      '护甲': 'armor',
      '盾牌': 'armor',
      '甲': 'armor',
      '装备': 'equipment',
      '奇物': 'equipment',
      '药水': 'consumable',
      '卷轴': 'consumable',
      '消耗品': 'consumable',
      '魔杖': 'wand',
      '法杖': 'staff',
      '杖': 'staff',
      '魔棒': 'rod',
      '弹药': 'ammunition',
      '箭': 'ammunition',
      '弩箭': 'ammunition',
      '工具': 'tool',
      '战利品': 'loot',
      '宝物': 'loot',
      '容器': 'container',
    };

    // English type mappings
    const englishMap: Record<string, ItemType> = {
      'weapon': 'weapon',
      'armor': 'armor',
      'shield': 'armor',
      'equipment': 'equipment',
      'wondrous': 'equipment',
      'potion': 'consumable',
      'scroll': 'consumable',
      'consumable': 'consumable',
      'wand': 'wand',
      'staff': 'staff',
      'rod': 'rod',
      'ammunition': 'ammunition',
      'arrow': 'ammunition',
      'bolt': 'ammunition',
      'tool': 'tool',
      'loot': 'loot',
      'treasure': 'loot',
      'container': 'container',
      'backpack': 'container',
    };

    // Check Chinese map first (more specific patterns)
    for (const [keyword, itemType] of Object.entries(chineseMap)) {
      if (lower.includes(keyword)) {
        return itemType;
      }
    }

    // Check English map
    for (const [keyword, itemType] of Object.entries(englishMap)) {
      if (lower.includes(keyword)) {
        return itemType;
      }
    }

    // Default to loot if unmappable
    return 'loot';
  }

  private parseRarity(rawData: Record<string, unknown>): ItemRarity | undefined {
    const rarity = this.readString(rawData, ['稀有度', 'rarity']);
    return rarity ? this.normalizeRarity(rarity) : undefined;
  }

  private parseAttunement(rawData: Record<string, unknown>): AttunementType | undefined {
    const explicitAttunement = this.readString(rawData, ['attunement']);
    if (explicitAttunement) {
      const normalized = explicitAttunement.toLowerCase();
      if (normalized === 'required' || normalized === 'optional' || normalized === 'none') {
        return normalized;
      }
    }

    // Check require-attunement field
    const requireAttunement = rawData['require-attunement'];
    if (requireAttunement === true || requireAttunement === 'true' || requireAttunement === 'yes') {
      return 'required';
    }

    // Check 需同调 field
    const requiresAttunement = rawData['需同调'];
    if (requiresAttunement === true || requiresAttunement === 'true' || requiresAttunement === 'yes') {
      return 'required';
    }

    return undefined;
  }

  private readString(rawData: Record<string, unknown>, keys: string[]): string | undefined {
    for (const key of keys) {
      const value = rawData[key];
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
    return undefined;
  }

  private parseHeaderLine(body: string): {
    name?: string;
    englishName?: string;
    type?: string;
    rarity?: ItemRarity;
    attunement?: AttunementType;
  } {
    const result: ReturnType<typeof this.parseHeaderLine> = {};

    const lines = body.split(/\r?\n/).filter(line => line.trim());

    // Parse header line: ## Name（EnglishName） or ## Name
    for (const line of lines) {
      const headerMatch = line.match(/^##\s*([^（\)]+)(?:（([^）]+)）)?/);
      if (headerMatch) {
        result.name = (headerMatch[1] ?? '').trim();
        if (headerMatch[2]) {
          result.englishName = headerMatch[2].trim();
        }
        break;
      }
    }

    // Parse italic line: *type，rarity（attunement）*
    for (const line of lines) {
      const italicMatch = line.match(/^\*([^*]+)\*$/);
      if (italicMatch) {
        const content = italicMatch[1] ?? '';
        this.parseItalicContent(content, result);
        break;
      }
    }

    return result;
  }

  private parseItalicContent(
    content: string,
    result: {
      type?: string;
      rarity?: ItemRarity;
      attunement?: AttunementType;
    }
  ): void {
    // Split by ， or , to get parts
    const parts = content.split(/[,，]/).map(p => p.trim());

    // Chinese item type keywords
    const typeKeywords = ['武器', '装备', '护甲', '奇物', '饰品', '饰物', '消耗品', '工具', '弹药', '容器', '魔杖', '权杖', 'rod', 'wand', 'staff', 'weapon', 'equipment', 'armor', 'consumable', 'tool', 'ammunition', 'container', 'accessory'];

    // Attunement keywords
    const attunementKeywords = ['需同调', 'require-attunement', 'requires attunement', 'attunement required'];

    for (const part of parts) {
      const lowerPart = part.toLowerCase();

      if (attunementKeywords.some(kw => lowerPart.includes(kw.toLowerCase()))) {
        result.attunement = 'required';
      }

      if (!result.type && (isRingItemType(part) || typeKeywords.some(kw => lowerPart.includes(kw.toLowerCase())))) {
        result.type = part;
      } else {
        const rarity = this.normalizeRarity(part);
        if (rarity) {
          result.rarity = rarity;
        }
      }
    }
  }

  private normalizeRarity(text: string): ItemRarity | undefined {
    // source-derived: rarity must be an exact source label after removing an
    // attunement qualifier. Substring matching turns prose into mechanics and
    // makes longer labels such as 非常稀有 collide with 稀有.
    const normalized = text
      .replace(/[（(][^）)]*[）)]/g, '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
    const rarityMap: Record<string, ItemRarity> = {
      '普通': 'common',
      common: 'common',
      '非普通': 'uncommon',
      uncommon: 'uncommon',
      '稀有': 'rare',
      '珍稀': 'rare',
      rare: 'rare',
      '极珍稀': 'veryRare',
      '非常稀有': 'veryRare',
      'very rare': 'veryRare',
      veryrare: 'veryRare',
      '传说': 'legendary',
      '传奇': 'legendary',
      legendary: 'legendary',
      '神器': 'artifact',
      artifact: 'artifact',
    };
    const [first, second] = normalized.split(/(?<=[\p{Script=Han}])\s+(?=[a-z])/u);
    const rarity = rarityMap[first ?? ''];
    return second === undefined || rarityMap[second] === rarity ? rarity : undefined;
  }

  private extractDescription(body: string): string | undefined {
    const lines = body.split(/\r?\n/);
    const descriptionLines: string[] = [];
    let foundHeader = false;
    let foundItalic = false;
    let foundBold = false;

    for (const line of lines) {
      const trimmed = line.trim();

      // Skip the header line (## Name)
      if (!foundHeader && /^##\s/.test(trimmed)) {
        foundHeader = true;
        continue;
      }

      // Skip the italic line (*type，rarity*)
      if (!foundItalic && /^\*[^*]+\*$/.test(trimmed)) {
        foundItalic = true;
        continue;
      }

      // Bold stage headers (**休眠态（Dormant State）.**) mark when stage content begins
      // After bold header, description is over and stage requirements start
      if (!foundBold && /^\*\*[^*]+（[^）]+）\*\*\./.test(trimmed)) {
        foundBold = true;
        continue;
      }

      // Skip empty lines at the start
      if (!foundHeader && !foundItalic && !foundBold && !trimmed) {
        continue;
      }

      // Once we've passed header, italic, or bold, collect all non-empty lines
      if ((foundHeader || foundItalic || foundBold) && trimmed) {
        descriptionLines.push(trimmed);
      }
    }

    if (descriptionLines.length === 0) {
      // The Web workbench also accepts concise, frontmatter-first Item
      // Markdown. If it has ordinary prose but omits the optional display
      // header and italic metadata line, preserving that prose is safer than
      // silently emitting an empty description.
      const plainBody = lines
        .map((line) => line.trim())
        .filter(Boolean)
        .join('\n');
      return plainBody || undefined;
    }

    return descriptionLines.join('\n');
  }

  private parseUses(body: string): UsesData | undefined {
    const normalized = body.replace(/\*\*|__/g, '');
    const chargeMatch = normalized.match(/(?:具有|拥有)\s*(\d+)\s*(?:发|点|次|个)?\s*充能|\b(?:has|holds)\s+(\d+)\s+charges\b/iu);
    const increaseMatch = normalized.match(/充能数?增加到?\s*(\d+)|\bcharges\s+increases?\s+to\s+(\d+)\b/iu);

    if (!chargeMatch && !increaseMatch) {
      return undefined;
    }

    const max = chargeMatch?.[1] ?? chargeMatch?.[2] ?? increaseMatch?.[1] ?? increaseMatch?.[2]!;
    const recovery: UsesData['recovery'] = [];

    // source-derived: a recovery formula needs both a reset time and a charge
    // object. A healing roll in the same description belongs to the creature.
    const chinese = /(黎明|黄昏)(?:时)?[，,]?\s*恢复\s*(所有|全部|\d+(?:d\d+(?:\s*[+-]\s*\d+)?)?)\s*(?:发|点|次|个)?\s*(?:已?被?消耗的)?充能/u.exec(normalized);
    const english = /(?<!not |n't |never )\bregains? (all|\d+(?:d\d+(?:\s*[+-]\s*\d+)?)?) (?:its )?(?:expended )?charges (?:daily )?at (dawn|dusk)\b/iu.exec(normalized);
    const amount = chinese?.[2] ?? english?.[1];
    if (amount) {
      const reset = chinese?.[1] ?? english?.[2]?.toLowerCase();
      const period = reset === '黄昏' || reset === 'dusk' ? 'dusk' : 'dawn';
      recovery.push(/^(?:所有|全部|all)$/iu.test(amount)
        ? { period, type: 'recoverAll' }
        : { period, type: 'formula', formula: amount.replace(/\s/g, '') });
    }

    return {
      max,
      recovery,
      spent: 0,
    };
  }

  private parseStagedBaseActions(body: string): ParsedItem['structuredActions'] {
    const { spells } = this.parseBulletAbilities(body);
    const uses: ActionData[] = [];
    for (const line of body.split(/\r?\n/u)) {
      const light = /(?:用|以)一个动作[^。\n]*?发出\s*(\d+)\s*尺(?:半径的)?明亮光照[^。\n]*?(?:在此之外|额外)\s*(\d+)\s*尺(?:的)?微光光照/u.exec(line)
        ?? /\bas an action\b[^.\n]*?\bbright light in a (\d+)[- ]foot radius[^.\n]*?\bdim light for an additional (\d+) feet/iu.exec(line);
      if (!light || !/无需动作|no action required/iu.test(line)) continue;
      const bright = Number(light[1]);
      uses.push({
        name: '点亮 Emit Light',
        type: 'use',
        useAction: { activation: 'action', consumption: 0, description: line },
        light: { bright, dim: bright + Number(light[2]), activation: 'action', consumption: 0, extinguish: 'disable-effect' },
      });
    }
    return { ...(spells?.length ? { spells } : {}), ...(uses.length ? { uses } : {}) };
  }

  private stageManualActivities(stage: ItemStage): NonNullable<ItemStage['actions']> {
    const uses: ActionData[] = [];
    for (const text of stage.requirements ?? []) {
      const cost = /(?:消耗|花费)\s*(\d+)\s*(?:发|点)\s*(?:[^。；，,]*?的)?充能/u.exec(text);
      if (!cost) continue;
      const endsCondition = /无需动作[^。]*结束[^。]*状态/u.test(text);
      const rerolls = /作为一个反应[^。]*重新进行豁免/u.test(text);
      const teleports = /附赠动作[^\r\n]*传送/u.test(text);
      if (!(endsCondition || rerolls || teleports)) continue;
      const lightOrCast = /明亮光照|施展/u.test(text);
      if (lightOrCast) continue;
      const name = endsCondition ? '结束状态 End a Condition' : rerolls ? '重掷豁免 Reroll a Save' : '传送 Teleport';
      const activation = endsCondition ? 'free' : rerolls ? 'reaction' : 'bonus';
      const range = /(\d+)\s*尺内/u.exec(text)?.[1];
      uses.push({
        name,
        type: 'use',
        useAction: { consumption: Number(cost[1]), activation, condition: text, description: text },
        activity: { target: { template: { type: '', size: '', units: 'ft' }, affects: { type: endsCondition ? 'self' : 'creature', count: 1 } },
          ...(range && !endsCondition ? { range: { value: range, units: 'ft' } } : {}) },
      });
    }
    return uses.length ? { uses } : {};
  }

  /**
   * Parse bullet-point abilities from item body into structured ActionData objects.
   * Classifies each bullet into: effect (passive), spell (casting), use (charge-consuming, no DC), or save (has DC)
   */
  parseBulletAbilities(body: string): { effects?: ActionData[]; uses?: ActionData[]; spells?: ActionData[]; saves?: ActionData[] } {
    const effects: ActionData[] = [];
    const uses: ActionData[] = [];
    const spells: ActionData[] = [];
    const saves: ActionData[] = [];

    const lines = body.split(/\r?\n/);

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('- ') && !trimmed.startsWith('* ')) {
        continue;
      }

      const ability = trimmed.replace(/^[-*]\s*/, '');
      const action = this.classifyBulletAbility(ability);
      if (!action) continue;

      switch (action.type) {
        case 'effect':
          effects.push(action);
          break;
        case 'spell':
          spells.push(action);
          break;
        case 'use':
          uses.push(action);
          break;
        case 'save':
          saves.push(action);
          break;
      }
    }

    return {
      ...(effects.length > 0 ? { effects } : {}),
      ...(uses.length > 0 ? { uses } : {}),
      ...(spells.length > 0 ? { spells } : {}),
      ...(saves.length > 0 ? { saves } : {}),
    };
  }

  /**
   * Classify a bullet ability text into ActionData with appropriate type and parsed fields.
   */
  private classifyBulletAbility(text: string): ActionData | null {
    const spellMatch = text.match(/施展\s*\*([^*]+)\*\s*（?\*([^*]+)\*）?|施展\s*([^\s\d]+)/);
    if (/施展\s*\*[^*]+\*|施展\s*[^\s\d]+/.test(text) && spellMatch) {
      return this.parseBulletSpell(text, spellMatch);
    }

    // The charge belongs to the Save itself, never a second, independent Utility.
    if (/\bDC\s*\d+\b|进行\s*\d+\s*DC|体质豁免/.test(text) && /\d+d\d+/.test(text)) {
      return this.parseBulletSave(text);
    }
    if (/消耗\s*\d+\s*(发|点).*充能|无需动作|以一个附赠动作/.test(text)) {
      return this.parseBulletUse(text);
    }

    if (/AC\s*\+\s*\d|获得\s*\+\s*\d\s*加值|水中呼吸|游泳速度|光耀伤害/.test(text) ||
        (/获得.*能力|增加.*加值|加值.*增加/.test(text) && !/DC\s*\d+/.test(text))) {
      return this.parseBulletEffect(text);
    }

    return null;
  }

  /**
   * Parse a bullet as spellcasting ability
   */
  private parseBulletSpell(text: string, match: RegExpMatchArray): ActionData {
    let spellName = '';
    let englishName: string | undefined;
    if (match[1]) {
      spellName = match[1].trim();
    } else if (match[3]) {
      spellName = match[3].trim();
    }
    if (match[2]) {
      englishName = match[2].trim();
    }
    spellName = spellName.replace(/[。.。]+$/, '');

    const usesMatch = text.match(/消耗\s*(\d+)\s*(发|点)/);
    const consumption = usesMatch ? parseInt(usesMatch[1] ?? '1', 10) : 1;

    let activation = 'action';
    if (/附赠动作/.test(text)) {
      activation = 'bonus';
    } else if (/无需动作|免费动作/.test(text)) {
      activation = 'free';
    } else if (/反应/.test(text)) {
      activation = 'reaction';
    }

    return {
      name: `施展 ${spellName}`,
      type: 'spell',
      spellName,
      englishName,
      useAction: {
        consumption,
        activation: activation as 'action' | 'bonus' | 'reaction' | 'free',
        description: text,
      },
    };
  }

  /**
   * Parse a bullet as charge-consuming use ability (no DC)
   */
  private parseBulletUse(text: string): ActionData {
    const usesMatch = text.match(/消耗\s*(\d+)\s*(发|点)/);
    const consumption = usesMatch ? parseInt(usesMatch[1] ?? '1', 10) : 1;

    let activation = 'action';
    if (/附赠动作/.test(text)) {
      activation = 'bonus';
    } else if (/无需动作|免费动作/.test(text)) {
      activation = 'free';
    } else if (/反应/.test(text)) {
      activation = 'reaction';
    }

    let name = '使用饰物能力';
    if (/结束.*状态|结束.*状态/.test(text)) {
      name = '结束状态';
    } else if (/重新进行豁免/.test(text)) {
      name = '重掷豁免';
    } else if (/传送/.test(text)) {
      name = '传送';
    }

    return {
      name,
      type: 'use',
      useAction: {
        consumption,
        activation: activation as 'action' | 'bonus' | 'reaction' | 'free',
        description: text,
      },
    };
  }

  /**
   * Parse a bullet as save-based ability (has DC and damage)
   */
  private parseBulletSave(text: string): ActionData {
    const heading = TRAIT_HEADING.exec(text);
    if (heading) return this.parseSaveFromTrait(heading[1]!.trim(), heading[2]!);
    const { damages, outcome, failure, dc, ability, activity, useAction } = this.parseProseSave(text);

    let name = '豁免效果';
    if (/传送/.test(text)) {
      name = '传送';
    }

    return {
      name,
      type: 'save',
      save: {
        dc,
        ability,
        ...this.extractBulletFailure(failure),
        ...outcome,
      },
      damage: damages.length > 0 ? damages : undefined,
      desc: text,
      ...(useAction ? { useAction } : {}),
      ...(activity ? { activity } : {}),
    };
  }

  private parseProseSave(text: string) {
    const dcMatch = /(?:\bDC|豁免(?:检定)?)\s*(\d+)/iu.exec(text);
    if (!dcMatch) throw new Error('物品豁免缺少明确的 DC，请在豁免属性旁填写 DC 数值。');
    const dc = Number(dcMatch[1]);
    // source-derived: bind only the ability adjoining this DC. A later
    // reference may be a different check or a penalty to another save.
    const before = text.slice(0, dcMatch.index);
    const after = text.slice(dcMatch.index + dcMatch[0].length);
    const keys: Record<string, string> = {
      力量: 'str', 敏捷: 'dex', 体质: 'con', 智力: 'int', 感知: 'wis', 魅力: 'cha',
      strength: 'str', dexterity: 'dex', constitution: 'con', intelligence: 'int', wisdom: 'wis', charisma: 'cha',
      str: 'str', dex: 'dex', con: 'con', int: 'int', wis: 'wis', cha: 'cha',
    };
    const following = /^\s*的?\s*(?:豁免(?:检定)?\s*)?([\u4e00-\u9fa5]{2}|[a-z]+)/iu.exec(after);
    const preceding = /([\u4e00-\u9fa5]{2}|[a-z]+)\s*(?:属性)?(?:豁免(?:检定)?|saving throw|save)?\s*[:：,，(（]?\s*$/iu.exec(before);
    const ability = keys[following?.[1]?.toLowerCase() ?? ''] ?? keys[preceding?.[1]?.toLowerCase() ?? ''] ?? '';

    // Only immediately following result clauses belong to this save. Later
    // checks may use the same success and failure labels.
    const scope = after.split(/[。；;](?!\s*(?:若|如果)?(?:豁免)?(?:成功|失败))|[，,]\s*(?:此后|随后|之后)/u, 1)[0]!;
    const success = /(?:若|如果)?(?:豁免)?成功/u.exec(scope);
    const failure = scope.slice(0, success?.index);
    const damages = this.parseAttackDamage(failure);
    const outcome = !ability ? { outcome: 'literal' as const } : success ? this.parseSaveOutcome(scope.slice(success.index)) : {};
    // Source-derived: the casting range selects the centre. Only an explicit
    // sphere and its own radius give a template, not a nearby creature's aura.
    const sphere = /(?:选择|选取|指定)\s*([1-9]\d*)\s*尺内(?:的)?(?:一|一个)点[。；，,]\s*以(?:该|此|这)点为中心[、，,]?\s*半径(?:为)?\s*([1-9]\d*)\s*尺的球形(?:区域|范围)内/u.exec(before);
    const activity = sphere ? {
      range: { value: sphere[1]!, units: 'ft' },
      target: { template: { type: 'sphere', size: sphere[2]!, units: 'ft' }, affects: { type: 'creature', count: '' } },
    } : undefined;
    const useAction = this.parseProseRollCost(text, before) ?? (sphere ? { activation: 'action' as const, consumption: 0 } : undefined);
    return { dc, ability, damages, outcome, failure, activity, useAction };
  }

  private parseSaveOutcome(text: string): Pick<NonNullable<ActionData['save']>, 'outcome'> {
    // A second damage roll cannot be represented by the native save multiplier.
    if (/\d[^，,。；;]*伤害/u.test(text)) {
      throw new Error('豁免成功有独立伤害“' + text + '”。当前豁免活动只能设置无伤、半伤或全伤，请拆分为独立活动。');
    }
    const result = text.replace(/^(?:若|如果)?(?:豁免)?成功(?:时|则|后)?[，,:：]?\s*(?:目标|该生物)?/u, '');
    if (/^(?:只|仅)?(?:受到|承受|所受(?:到)?的?)?(?:伤害减半|(?:一半的?|半数的?)伤害|减半(?:的?伤害)?(?=[，。；;,\s]|$))/u.test(result)) {
      return { outcome: 'half' };
    }
    if (/^(?:仍然?|依然|也)?(?:受到|承受)?(?:全部|全额|相同|等量|完整)的?伤害/u.test(result)) return { outcome: 'full' };
    if (/^(?:不受(?:到)?(?:任何)?伤害|无伤害)/u.test(result)) return { outcome: 'none' };
    if (/^[^，,。；;]*伤害/u.test(result)) {
      throw new Error('无法确定“' + text + '”的成功伤害。请明确无伤、半伤或全伤。');
    }
    return {};
  }

  private extractBulletFailure(text: string): Pick<NonNullable<ActionData['save']>, 'onFail'> {
    const failureText = text.match(/(?:失败|failure|failed save)[:：]?\s*([^。.;]+)/i)?.[1] ?? text;
    if (/(?:目盲|blinded)/i.test(failureText)) {
      const onFail = '目盲';
      return { onFail };
    }
    return {};
  }

  /**
   * Parse a bullet as passive effect (AC bonus, water breathing, etc.)
   */
  private parseBulletEffect(text: string): ActionData {
    let name = '被动效果';
    let passiveEffect: ActionData['passiveEffect'] = { type: 'other', description: text };

    const acMatch = text.match(/(?:AC\s*)?获得\s*\+\s*(\d+)\s*加值|AC\s*\+\s*(\d+)|额外\s*AC\s*加值?\s*增加\s*到\s*\+\s*(\d+)/);
    if (acMatch) {
      const bonus = parseInt(acMatch[1] ?? acMatch[2] ?? acMatch[3] ?? '0', 10);
      name = `AC +${bonus} 加值`;
      passiveEffect = { type: 'acBonus', value: bonus, description: text };
    } else if (/水中呼吸/.test(text)) {
      name = '水中呼吸';
      passiveEffect = { type: 'senses', value: '水中呼吸', description: text };
    } else if (/游泳速度/.test(text)) {
      name = '游泳速度';
      const speedMatch = text.match(/行走速度的\s*(\d+)\s*倍|(\d+)\s*尺/);
      const value = speedMatch ? speedMatch[1] || speedMatch[2] : 'equal';
      passiveEffect = { type: 'speed', value, description: text };
    }

    return {
      name,
      type: 'effect',
      passiveEffect,
      desc: text,
    };
  }

  private mapDamageType(typeRaw: string, phrase: string): string {
    const map: Record<string, string> = {
      '光耀': 'radiant', '火焰': 'fire', '寒冷': 'cold', '冷冻': 'cold', '闪电': 'lightning',
      '力场': 'force', '暗蚀': 'necrotic', '黯蚀': 'necrotic', '死灵': 'necrotic', '毒素': 'poison', '强酸': 'acid',
      '心灵': 'psychic', '穿刺': 'piercing', '钝击': 'bludgeoning', '挥砍': 'slashing', '雷鸣': 'thunder',
    };
    const type = map[i18n.normalize(typeRaw)];
    if (!type) throw new Error(`无法识别“${phrase}”中的伤害类型，请核对原文并填写明确的伤害类型。`);
    return type;
  }

  private parseTraits(body: string): Array<{ name: string; description: string }> {
    const traits: Array<{ name: string; description: string }> = [];
    const stageKeywords = ['休眠态', 'Dormant', '觉醒态', 'Awakened', '升华态', 'Exalted'];

    const lines = body.split(/\r?\n/);
    let currentTrait: { name: string; description: string } | null = null;
    let descriptionLines: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();

      const isStage = stageKeywords.some(kw => {
        const escapedKw = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const pattern = new RegExp(`^\\*\\*${escapedKw}`);
        return pattern.test(trimmed);
      });

      if (isStage) {
        if (currentTrait) {
          currentTrait.description = descriptionLines.join(' ').trim();
          traits.push(currentTrait);
        }
        currentTrait = null;
        descriptionLines = [];
        continue;
      }

      const traitMatch = trimmed.match(TRAIT_HEADING);
      if (traitMatch && traitMatch[1] !== undefined) {
        if (currentTrait) {
          currentTrait.description = descriptionLines.join(' ').trim();
          traits.push(currentTrait);
        }
        currentTrait = {
          name: traitMatch[1].trim(),
          description: '',
        };
        descriptionLines = traitMatch[2] ? [traitMatch[2]] : [];
      } else if (currentTrait && trimmed && !trimmed.startsWith('- ') && !trimmed.startsWith('* ')) {
        descriptionLines.push(trimmed);
      }
    }

    if (currentTrait) {
      currentTrait.description = descriptionLines.join(' ').trim();
      traits.push(currentTrait);
    }

    return traits;
  }

  /**
   * Parse attack traits from item body and return structuredActions with attacks
   */
  private parseAttackTraits(body: string): { attacks?: ActionData[] } {
    const traits = this.parseTraits(body);
    const attacks: ActionData[] = [];

    for (const trait of traits) {
      if (this.isAttackTrait(trait.description)) {
        const attack = this.parseAttackFromTrait(trait.name, trait.description);
        if (attack) {
          attacks.push(attack);
        }
      }
    }

    return attacks.length > 0 ? { attacks } : {};
  }

  /**
   * Check if a trait description contains attack mechanics
   */
  private isAttackTrait(description: string): boolean {
    // An incoming attack can trigger a reaction without granting an attack.
    const effect = description.replace(/^当[^。；;]*?时[，,]\s*/u, '');
    if (this.isSaveTrait(effect) && !/(?:攻击检定|进行(?:一次)?(?:远程|近战)?攻击|命中(?:时|：|造成))/u.test(effect)) return false;
    // Must contain both "攻击动作" (attack action) and damage info
    const hasAttackAction = /攻击动作|攻击检定|进行攻击|武器攻击|远程攻击/i.test(description);
    const hasDamage = /\d+d\d+.*伤害|造成.*伤害/i.test(description);
    return hasAttackAction && hasDamage;
  }

  /**
   * Parse attack data from a trait description
   */
  private parseAttackFromTrait(name: string, description: string): ActionData | null {
    const useAction = this.parseProseRollCost(description);
    const englishNameMatch = name.match(/（([^）]+)）[。.]?$/);
    const englishName = englishNameMatch ? englishNameMatch[1] : undefined;
    const cleanName = name.replace(/（([^）]+)）[。.]?$/, '').trim();

    // Parse damage
    const ability = this.parseExplicitAttackAbility(description);
    const damage = this.parseAttackDamage(description).map((entry) => ability
      ? { ...entry, formula: entry.formula.replace(`@${ability}`, '@mod') }
      : entry);
    if (!damage.length) {
      return null;
    }

    // Parse range/reach
    const rangeInfo = this.parseAttackRange(description);
    const isRanged = rangeInfo.isRanged;
    const range = rangeInfo.range;
    const reach = rangeInfo.reach;

    // Parse to-hit (may be 0 if not determinable from text)
    const toHit = this.parseAttackToHit(description);

    return {
      name: cleanName,
      englishName,
      type: 'attack',
      desc: description,
      ...(useAction ? { useAction } : {}),
      attack: {
        type: isRanged ? 'rwak' : 'mwak',
        ...(ability ? { ability } : {}),
        ...(useAction && ability ? {} : { toHit }),
        range,
        reach,
        damage,
      },
    };
  }

  /**
   * Parse damage from attack trait description
   */
  private parseAttackDamage(description: string): Damage[] {
    const damages: Damage[] = [];

    const attrMap: Record<string, string> = {
      '你力量调整值的': '@str',
      '你敏捷调整值的': '@dex',
      '你体质调整值的': '@con',
      '你智力调整值的': '@int',
      '你感知调整值的': '@wis',
      '你魅力调整值的': '@cha',
    };

    // source-derived: 14 (4d6) 点火焰伤害 and 4d6 火焰伤害 encode the
    // same roll. Keep the optional measure word out of the type name.
    const damagePattern = /(\d+d\d+(?:\s*[+\-]\s*(?:\d+|@\w+))*)\s*(?:\+\s*(你(?:力量|敏捷|体质|智力|感知|魅力)调整值的))?[）)]?\s*(?:点|的)?\s*([\u4e00-\u9fa5]{1,4})伤害/giu;
    for (const match of description.matchAll(damagePattern)) {
      const modifier = match[2] ? '+' + attrMap[match[2]] : '';
      const formula = match[1]!.replace(/\s/g, '') + modifier;
      damages.push({ formula, type: this.mapDamageType(match[3]!, match[0]) });
    }

    return damages;
  }

  /**
   * Parse range/reach from attack trait description
   */
  private parseAttackRange(description: string): { isRanged: boolean; range: string; reach?: string } {
    if (/远程攻击/.test(description)) {
      const rangeMatch = description.match(/(\d+)\s*尺/);
      if (rangeMatch) {
        return {
          isRanged: true,
          range: `${rangeMatch[1]} ft`,
        };
      }
      return {
        isRanged: true,
        range: '30 ft',
      };
    }

    const reachMatch = description.match(/(\d+)\s*尺(?:之)?(?:内|范围内)/);
    if (reachMatch) {
      const reachValue = reachMatch[1];
      return {
        isRanged: false,
        range: `${reachValue} ft`,
        reach: `${reachValue} ft`,
      };
    }

    const rangeMatch = description.match(/射程\s*(\d+)(?:\s*\/\s*(\d+))?\s*尺/);
    if (rangeMatch) {
      const range = rangeMatch[2]
        ? `${rangeMatch[1]}/${rangeMatch[2]} ft`
        : `${rangeMatch[1]} ft`;
      return {
        isRanged: true,
        range,
      };
    }

    if (/攻击动作/.test(description)) {
      return {
        isRanged: false,
        range: '5 ft',
      };
    }

    return {
      isRanged: true,
      range: '30 ft',
    };
  }

  private parseAttackToHit(description: string): number {
    const toHitMatch = description.match(/([+-]?\d+)\s*命中/);
    if (toHitMatch?.[1]) {
      return parseInt(toHitMatch[1], 10);
    }

    if (/熟练加值.*力量调整值|熟练加值和力量调整值/.test(description)) {
      return 0;
    }

    return 0;
  }

  private parseSaveTraits(body: string): { saves?: ActionData[] } {
    const traits = this.parseTraits(body);
    const saves: ActionData[] = [];

    for (const trait of traits) {
      if (this.isSaveTrait(trait.description)) {
        const save = this.parseSaveFromTrait(trait.name, trait.description);
        if (save) {
          saves.push(save);
        }
      }
    }

    return saves.length > 0 ? { saves } : {};
  }

  private isSaveTrait(description: string): boolean {
    // source-derived: a saving throw mentioned only as a trigger is not a save
    // rolled by this trait. The trait needs an explicit numeric DC to become a
    // save activity; parseSaveFromTrait enforces the same boundary.
    return /(?:\bDC\s*\d+|豁免(?:检定)?\s*(?:DC\s*)?\d+)/i.test(description);
  }

  private parseSaveFromTrait(name: string, description: string): ActionData {
    const englishNameMatch = name.match(/（([^）]+)）[。.]?$/);
    const englishName = englishNameMatch ? englishNameMatch[1] : undefined;
    const cleanName = name.replace(/（([^）]+)）[。.]?$/, '').trim();

    const { dc, ability, damages, outcome, activity, useAction } = this.parseProseSave(description);

    return {
      name: cleanName,
      englishName,
      type: 'save',
      ...(useAction ? { useAction } : {}),
      ...(activity ? { activity } : {}),
      save: {
        dc,
        ability,
        ...outcome,
      },
      damage: damages.length > 0 ? damages : undefined,
    };
  }

  /**
   * Parse utility traits (passive abilities) from item body
   */
  private parseUtilityTraits(body: string): { utilities?: ActionData[] } {
    const traits = this.parseTraits(body);
    const utilities: ActionData[] = [];

    for (const trait of traits) {
      // Skip if it's an attack or save trait
      if (this.isAttackTrait(trait.description)) continue;
      if (this.isSaveTrait(trait.description)) continue;

      // This is a utility trait
      const utility = this.parseUtilityFromTrait(trait.name, trait.description);
      if (utility) {
        utilities.push(utility);
      }
    }

    return utilities.length > 0 ? { utilities } : {};
  }

  /**
   * Parse utility action from a trait
   */
  private parseUtilityFromTrait(name: string, description: string): ActionData | null {
    const englishNameMatch = name.match(/（([^）]+)）[。.]?$/);
    const englishName = englishNameMatch ? englishNameMatch[1] : undefined;
    const cleanName = name.replace(/（([^）]+)）[。.]?$/, '').trim();

    const activation = this.parseExplicitTraitActivation(description);
    if (activation) {
      const activity = this.parseTraitActivityDetails(description);
      return {
        name: cleanName,
        englishName,
        type: 'use',
        desc: description,
        ...(activity ? { activity } : {}),
        useAction: {
          consumption: 0,
          activation,
          description,
          limitedUses: this.parseTraitLimitedUses(description),
        },
      };
    }

    // Utility traits with no explicit action syntax remain descriptive. A bare
    // word such as 反应 in “反应速度” cannot create action economy mechanics.
    return {
      name: cleanName,
      englishName,
      type: 'utility',
      desc: description,
    };
  }

  private parseExplicitAttackAbility(description: string): NonNullable<ActionData['attack']>['ability'] | undefined {
    const abilities = [
      { key: 'str' as const, cn: '力量', en: 'strength' },
      { key: 'dex' as const, cn: '敏捷', en: 'dexterity' },
      { key: 'con' as const, cn: '体质', en: 'constitution' },
      { key: 'int' as const, cn: '智力', en: 'intelligence' },
      { key: 'wis' as const, cn: '感知', en: 'wisdom' },
      { key: 'cha' as const, cn: '魅力', en: 'charisma' },
    ];

    for (const ability of abilities) {
      const chineseForward = new RegExp(`熟练加值[\\s\\S]{0,16}${ability.cn}调整值`);
      const chineseReverse = new RegExp(`${ability.cn}调整值[\\s\\S]{0,16}熟练加值`);
      const englishForward = new RegExp(`proficiency bonus[\\s\\S]{0,24}${ability.en} modifier`, 'i');
      const englishReverse = new RegExp(`${ability.en} modifier[\\s\\S]{0,24}proficiency bonus`, 'i');
      if (
        chineseForward.test(description)
        || chineseReverse.test(description)
        || englishForward.test(description)
        || englishReverse.test(description)
      ) {
        return ability.key;
      }
    }
    return undefined;
  }

  private parseWeapon(
    frontmatterType: string | undefined,
    headerType: string | undefined,
    explicitBase?: string,
  ): {
    weapon: NonNullable<ParsedItem['weapon']>;
    damage: NonNullable<ParsedItem['damage']>;
    range: NonNullable<ParsedItem['range']>;
    properties: string[];
    weight: NonNullable<ParsedItem['weight']>;
  } | undefined {
    const source = `${frontmatterType ?? ''} ${headerType ?? ''}`;
    const key = explicitBase ?? (/(?:武器|\bweapon\b)/i.test(source) && /(?:长矛|\bspear\b)/i.test(source) ? 'spear' : undefined);
    if (!key) return undefined;
    // schema-derived: standard dnd5e 6.0.6 equipment24 base-weapon records.
    const bases = {
      spear: { category: 'simpleM', die: 6, versatile: 8, damage: 'piercing', properties: ['thr', 'ver'], range: 20, long: 60, weight: 3 },
      longsword: { category: 'martialM', die: 8, versatile: 10, damage: 'slashing', properties: ['ver'], range: null, long: null, weight: 3 },
      quarterstaff: { category: 'simpleM', die: 6, versatile: 8, damage: 'bludgeoning', properties: ['ver'], range: null, long: null, weight: 4 },
      dagger: { category: 'simpleM', die: 4, versatile: null, damage: 'piercing', properties: ['fin', 'lgt', 'thr'], range: 20, long: 60, weight: 1 },
    };
    if (!Object.hasOwn(bases, key)) throw new Error(`Unsupported item-mechanics base weapon "${key}".`);
    const base = bases[key as keyof typeof bases];
    const part = (die: number) => ({
      number: 1,
      denomination: die,
      bonus: '',
      types: [base.damage],
      custom: { enabled: false, formula: '' },
      scaling: { mode: 'whole', number: 1, formula: '' },
    });
    return {
      weapon: { value: base.category, baseItem: key },
      damage: { base: part(base.die), ...(base.versatile ? { versatile: part(base.versatile) } : {}) },
      range: { value: base.range, long: base.long, reach: null, units: 'ft' },
      properties: base.properties,
      weight: { value: base.weight, units: 'lb' },
    };
  }

  private parseArmor(
    body: string,
    frontmatterType: string | undefined,
    headerType: string | undefined,
  ): ParsedItem['armor'] {
    const typeText = `${frontmatterType ?? ''} ${headerType ?? ''}`;
    if (!/(?:盾牌|\bshield\b)/i.test(typeText)) {
      return undefined;
    }

    const magicalBonus = this.parseAdditionalShieldAcBonus(body);
    return {
      // schema-derived: locked dnd5e 4.3.9 and 5.3.3 both model a normal
      // shield as base armor 2; any explicit extra source bonus is separate.
      value: 2,
      dex: null,
      magicalBonus,
      type: 'shield',
      baseItem: 'shield',
    };
  }

  private parseAdditionalShieldAcBonus(body: string): number | null {
    const clauses = body.split(/[。.!?；;]+/).map((part) => part.trim()).filter(Boolean);
    for (let index = 0; index < clauses.length; index++) {
      const clause = `${clauses[index] ?? ''} ${clauses[index + 1] ?? ''}`;
      const explicitlyAdditional = /(?:额外|之外|原本.*(?:外|之外)|in addition to|additional)/i.test(clause);
      const mentionsArmorClass = /(?:护甲等级|\bAC\b|armor class)/i.test(clause);
      if (!explicitlyAdditional || !mentionsArmorClass) continue;

      const bonusMatch = clause.match(/(?:额外(?:获得)?\s*|获得\s*|have\s+(?:an?\s*)?)(?:a\s*)?\+\s*(\d+)\s*(?:AC|护甲等级|加值|bonus)?/i)
        ?? clause.match(/\+\s*(\d+)\s*(?:AC|护甲等级|加值|bonus)/i);
      if (bonusMatch?.[1]) {
        return Number.parseInt(bonusMatch[1], 10);
      }
    }
    return null;
  }

  private parseTraitActivityDetails(description: string): ActionData['activity'] | undefined {
    const duration = this.parseExplicitActivityDuration(description);
    const aura = description.match(/(?:创造|制造|create(?:s)?|emanation|aura)[\s\S]{0,40}?(\d+)\s*-?\s*(?:尺|feet?|foot)[\s\S]{0,12}?(?:光环|灵光|emanation|aura)/i)
      ?? description.match(/(\d+)\s*-?\s*(?:尺|feet?|foot)[\s\S]{0,12}?(?:光环|灵光|emanation|aura)/i);
    const auraSize = aura?.[1];

    if (!duration && !auraSize) return undefined;
    return {
      ...(duration ? { duration } : {}),
      ...(auraSize ? {
        range: { value: auraSize, units: 'ft' as const },
        target: {
          template: { type: 'radius' as const, size: auraSize, units: 'ft' as const },
        },
      } : {}),
    };
  }

  private parseExplicitActivityDuration(description: string): NonNullable<ActionData['activity']>['duration'] | undefined {
    const durationMatch = description.match(/(?:持续(?:最多)?|维持(?:最多)?|lasts?(?:\s+for|\s+up\s+to)?|up\s+to)\s*(\d+)\s*(轮|分钟|小时|天|rounds?|minutes?|hours?|days?)/i);
    if (!durationMatch?.[1] || !durationMatch[2]) return undefined;

    const unitText = durationMatch[2].toLowerCase();
    const units = /轮|round/.test(unitText)
      ? 'round'
      : /分钟|minute/.test(unitText)
        ? 'minute'
        : /小时|hour/.test(unitText)
          ? 'hour'
          : 'day';
    const concentration = /(?:维持专注|保持专注|maintain(?:s|ing)? concentration|concentration\s*,?\s*(?:for|up to))/i.test(description);

    return { value: durationMatch[1], units, concentration };
  }

  private parseExplicitTraitActivation(description: string): 'action' | 'bonus' | 'reaction' | 'free' | undefined {
    if (/(?:作为(?:一个)?反应|(?:可以|可)用(?:你的|其)?反应|(?:可以|可)使用(?:你的|其)?反应|as (?:a|your) reaction|use your reaction)/i.test(description)) {
      return 'reaction';
    }
    if (/(?:作为(?:一个)?附赠动作|as a bonus action)/i.test(description)) {
      return 'bonus';
    }
    if (/(?:无需动作|不需要动作|without (?:using|requiring) an action)/i.test(description)) {
      return 'free';
    }
    if (/(?:作为(?:一个)?动作|as an action)/i.test(description)) {
      return 'action';
    }
    return undefined;
  }

  private parseProseRollCost(description: string, timing = description): ActionData['useAction'] {
    const limitedUses = this.parseTraitLimitedUses(description);
    const cost = /(?<!不|无需|无须|免于|不能|无法)消耗\s*([1-9]\d*)\s*(?:发|点|次|个)?\s*充能/u.exec(description);
    if (/消耗\s*(?:至多|最多)?\s*\d+\s*(?:发|点)?\s*(?:至|到|或|[-–~～])\s*\d+\s*(?:发|点)?\s*充能|消耗(?:至多|最多)\s*\d+\s*(?:发|点)?\s*充能/u.test(description)) {
      throw new Error('“' + description + '”的充能消耗可以变化，请在标准资料中明确配置消耗范围。');
    }
    const activation = this.parseExplicitTraitActivation(timing)
      ?? (/(?:以|用)(?:一个)?附赠动作/u.test(timing) ? 'bonus'
        : /(?:以|用)(?:一个)?反应/u.test(timing) ? 'reaction' : undefined);
    if (!limitedUses && !cost && !activation) return undefined;
    const condition = activation === 'reaction' ? /当[^。；;]*?时(?=[，,])/u.exec(timing)?.[0] : undefined;
    return { activation: activation ?? 'action', consumption: Number(cost?.[1] ?? 0),
      ...(condition ? { condition } : {}), ...(limitedUses ? { limitedUses } : {}) };
  }

  private parseTraitLimitedUses(
    description: string,
  ): NonNullable<ActionData['useAction']>['limitedUses'] {
    // source-derived: tie “cannot use again” to its own bounded time phrase.
    const until = /(?:直到|直至|在(?=[^，。；\s]*前))(?:下一个|下一次|次日|完成一次|完成)?(黎明|黄昏|短休|长休)(?:之前|前)?[，,]?\s*(?:你)?(?:都)?(?:无法|不能)再次使用(?!其他|别的|另一)/u.exec(description);
    const reversed = /(?:无法|不能)再次使用(?:该|此|这项)?(?:能力|词条|特性|反应|它)?[，,]?\s*(?:直到|直至)(?:下一个|下一次|次日|完成一次|完成)?(黎明|黄昏|短休|长休)/u.exec(description);
    const english = /(?:cannot|can't)\s+(?:use\s+)?(?:it|this (?:reaction|ability|feature))?\s*(?:again\s+)?until (?:the )?next (dawn|dusk)\b/i.exec(description);
    const reset = until?.[1] ?? reversed?.[1] ?? english?.[1]?.toLowerCase();
    if (!reset) return undefined;
    const periods: Record<string, string> = { 黎明: 'dawn', 黄昏: 'dusk', 短休: 'sr', 长休: 'lr' };
    return {
      spent: 0,
      max: '1',
      recovery: [{ period: periods[reset] ?? reset, type: 'recoverAll' }],
    };
  }

  /**
   * Parse cast traits (spellcasting items like wands, staffs, rods)
   */
  private parseCastTraits(body: string): { casts?: ActionData[] } {
    const traits = this.parseTraits(body);
    const casts: ActionData[] = [];

    for (const trait of traits) {
      if (this.isCastTrait(trait.description)) {
        const cast = this.parseCastFromTrait(trait.name, trait.description);
        if (cast) {
          casts.push(cast);
        }
      }
    }

    return casts.length > 0 ? { casts } : {};
  }

  /**
   * Check if a trait description contains spellcasting
   */
  private isCastTrait(description: string): boolean {
    // Must mention spell casting with 施展/cast/施展法术
    return /施展.*\*[^*]+\*|施展\s*[\u4e00-\u9fa5]+|每天\d+次.*施展/i.test(description);
  }

  /**
   * Parse cast data from a trait description
   */
  private parseCastFromTrait(name: string, description: string): ActionData | null {
    const englishNameMatch = name.match(/（([^）]+)）[。.]?$/);
    const englishName = englishNameMatch ? englishNameMatch[1] : undefined;
    const cleanName = name.replace(/（([^）]+)）[。.]?$/, '').trim();

    const spellMatch = description.match(/\*([^*]+)\*/) || description.match(/施展\s*([^\s\d]+)/);
    const spellName = spellMatch ? (spellMatch[1] ?? cleanName).replace(/[。.。]+$/, '').trim() : cleanName;

    const usesMatch = description.match(/每天(\d+)次|消耗(\d+)发/);
    const usesPerDay = usesMatch ? parseInt(usesMatch[1] ?? usesMatch[2] ?? '1', 10) : 1;

    return {
      name: cleanName,
      englishName,
      type: 'utility',
      spellName,
      usesPerDay,
    };
  }
}

/**
 * Parse the source-defined lifecycle stage headers used by the formal Item
 * parser. Browser Intake reuses this exact detector so a provider cannot erase
 * a multi-stage source boundary from its IR.
 */
export function parseItemStages(body: string): ItemStage[] {
  const labels = [
    { name: '休眠态', englishName: 'Dormant', pattern: /^(?:休眠(?:态|状态)|Dormant)(?:[ \t（(]+Dormant)?(?:\s+State)?[）)]?$/iu },
    { name: '觉醒态', englishName: 'Awakened', pattern: /^(?:觉醒(?:态|状态)|Awakened)(?:[ \t（(]+Awakened)?(?:\s+State)?[）)]?$/iu },
    { name: '升华态', englishName: 'Exalted', pattern: /^(?:升华(?:态|状态)|Exalted)(?:[ \t（(]+Exalted)?(?:\s+State)?[）)]?$/iu },
  ];
  const headings = [...body.matchAll(/^[ \t]*(?:#{1,6}[ \t]+([^\r\n]+)|\*{2}([^*\r\n]+)\*{2}|_{2}([^_\r\n]+)_{2})/gmu)]
    .flatMap(match => {
      const label = (match[1] ?? match[2] ?? match[3] ?? '').trim().replace(/[.。:：]$/u, '');
      const stage = labels.find(candidate => candidate.pattern.test(label));
      return stage ? [{ name: stage.name, englishName: stage.englishName, sourceStart: match.index }] : [];
    });
  return headings.map((stage, index) => {
    const description = body.slice(stage.sourceStart, headings[index + 1]?.sourceStart).trim();
    const prose = description.replace(/\*\*|__/g, '');
    const maxUses = /(?:具有|拥有)\s*(\d+)\s*(?:发|点)?\s*充能|充能(?:数|上限)?\s*(?:增加|提高|变更|变为)(?:到|至|为)?\s*(\d+)|\b(?:has|holds)\s+(\d+)\s+charges\b|\bcharges\s+(?:increases?\s+to|becomes?|is increased to)\s+(\d+)\b/iu.exec(prose);
    const acBonus = /(?:当佩戴[^。；\n]*?|佩戴者的)\s*(?:\bAC\b|护甲等级)\s*(?:获得)?\s*\+\s*(\d+)|(?:\bAC\b|护甲等级)\s*加值\s*(?:增加|提高)(?:到|至|为)\s*\+\s*(\d+)|\+\s*(\d+)\s+bonus to AC while wearing\b|\bwhile wearing[^.;\n]*?\+\s*(\d+)\s+bonus to AC\b|\bbonus to AC increases to\s*\+\s*(\d+)/iu.exec(prose);
    return {
      ...stage,
      description,
      requirements: [...description.matchAll(/^[ \t]*[-*][ \t]+(.+)$/gmu)].map(match => match[1]!),
      ...(maxUses ? { maxUses: Number(maxUses.slice(1).find(Boolean)) } : {}),
      ...(acBonus ? { acBonus: Number(acBonus.slice(1).find(Boolean)) } : {}),
    };
  });
}
