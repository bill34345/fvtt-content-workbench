import { displayName } from '@fvtt-json-generator/models/display-name';
import type { ParsedItem, ItemType, ActivityData } from '@fvtt-json-generator/models/item';
import { ActivityGenerator } from './activity';
import { generateEnhancedConditionEffects } from './actor-effects';
import {
  assertEffectProfileForTarget,
  getFoundryTarget,
  type FvttTargetVersion,
} from './target';
import {
  EffectProfileApplier,
  type EffectProfile,
} from './effectProfileApplier';
import { mapSourceItemTypeToFoundry } from './item-type-mapping';
import { createStableDocumentId } from './stableId';
import type { GenerationIconResolver } from './ports';
import { renderFoundryItemDescriptionHtml } from './item-description';
import { projectWeaponProperties } from './weapon-properties';
import { resolveStandardSpellScroll } from './item-spell-scroll';
import { projectItemEnchantment } from './item-enchantment';
import { projectItemSpellStorage } from './item-spell-storage';
import { projectTimedSpeed } from './item-timed-speed';
import { projectItemRandomSummon, projectItemSummon } from './item-summon';
import type { WeaponConfiguration } from '@fvtt-json-generator/contracts/weapon-properties';
import { applyEffectTargetFields, applyItemActivityTargetFields } from './actor-target-metadata';

/**
 * Item document type - represents a Foundry VTT item document
 */
export interface ItemDocument {
  _id: string;
  name: string;
  type: string;
  img?: string;
  system: Record<string, any>;
  effects?: any[];
  flags?: Record<string, any>;
  folder?: string;
  sort?: number;
  ownership?: Record<string, number>;
  _stats?: Record<string, any>;
  _key?: string;
}

/**
 * Options for ItemGenerator
 */
export interface ItemGeneratorOptions {
  fvttVersion?: FvttTargetVersion;
  effectProfile?: EffectProfile;
  iconResolver?: GenerationIconResolver;
}

/**
 * Generate a random 16-character hex ID for items
 */
function generateItemId(): string {
  const chars = 'abcdef0123456789';
  let result = '';
  for (let i = 0; i < 16; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * ItemGenerator - generates Foundry VTT Item documents from ParsedItems
 * 
 * Uses reference templates from dnd5e-4.3.9 pack source items and patches
 * them with parsed data to create valid item documents.
 */
export class ItemGenerator {
  private activityGenerator: ActivityGenerator;
  private readonly fvttVersion: FvttTargetVersion;
  private readonly effectProfile: EffectProfile;
  private readonly effectProfileApplier = new EffectProfileApplier();

  constructor(private options: ItemGeneratorOptions = {}) {
    this.fvttVersion = options.fvttVersion ?? '14';
    this.effectProfile = options.effectProfile ?? 'core';
    assertEffectProfileForTarget(this.fvttVersion, this.effectProfile);
    this.activityGenerator = new ActivityGenerator({ fvttVersion: this.fvttVersion });
  }

  /**
   * Generate an ItemDocument from a ParsedItem
   */
  async generate(parsed: ParsedItem): Promise<ItemDocument> {
    // 1. Start from a neutral versioned schema. Reference items are evidence
    // for field shape, never a source of mechanics for an unrelated item.
    const template = this.loadBundledMinimalTemplate(parsed.type);

    // 2. Clone the template using golden master pattern
    const item = JSON.parse(JSON.stringify(template)) as ItemDocument;

    // 3. Generate new IDs for the cloned item
    item._id = generateItemId();

    // 4. Patch basic fields (name, description, rarity, attunement, price, weight)
    this.patchBasicFields(item, parsed);
    if (parsed.enchantment && this.isV14()) projectItemEnchantment(item, parsed.enchantment);
    if (parsed.spellStorage && this.isV14()) projectItemSpellStorage(item, parsed.spellStorage);
    if (parsed.timedSpeed && this.isV14()) projectTimedSpeed(item, parsed.timedSpeed);
    if (parsed.summon && this.isV14()) projectItemSummon(item, parsed.summon);
    if (parsed.randomSummon && this.isV14()) projectItemRandomSummon(item, parsed.randomSummon);
    if (parsed.lastChargeCheck) {
      item.flags ??= {};
      (item.flags.fvttJsonGenerator ??= {}).lastChargeCheck = parsed.lastChargeCheck;
      if (this.isV14() && item.system.attunement === 'none') item.system.attunement = '';
      const roll = `[[/r ${parsed.lastChargeCheck.formula}]]`;
      if (!item.system.description.value.includes(roll)) {
        item.system.description.value += `<p><strong>用掉最后一发后</strong> ${roll}</p>`;
      }
    }
    if (parsed.spellScroll && this.isV14()) {
      const scroll = resolveStandardSpellScroll(parsed.spellScroll);
      const spellLevel = { base: scroll.level, value: scroll.level };
      item.flags ??= {};
      item.flags.dnd5e = { ...item.flags.dnd5e, spellLevel };
      item.system.rarity = parsed.rarity ?? scroll.rarity;
      item.system.attunement = '';
      item.system.uses = { max: '1', spent: 0, recovery: [], autoDestroy: true };
      if (scroll.spell) {
        const id = createStableDocumentId({ item: item.name, kind: 'spell-scroll', spell: scroll.spell.uuid });
        const time = scroll.spell.castingTime;
        item.system.activities[id] = {
          _id: id, name: scroll.spell.name, type: 'cast',
          activation: { type: time?.type ?? '', value: time?.value ?? null, override: false },
          spell: {
            uuid: scroll.spell.uuid, level: scroll.level,
            challenge: { override: true, attack: String(scroll.attack), save: String(scroll.dc) },
            properties: ['vocal', 'somatic', 'material'],
          },
          consumption: {
            spellSlot: false,
            targets: [{ type: 'itemUses', target: '', value: '1', scaling: { mode: '', formula: '' } }],
            scaling: { allowed: false, max: '' },
          },
        };
        item.system.description.value += '<p>GM 核对法术列表资格、越阶施法检定、施法中断与抄录。详见 @UUID[Compendium.dnd5e.equipment24.Item.dmgSpellScroll00]{法术卷轴 Spell Scroll}。</p>';
      }
    }

    // 5. Generate activities from parsed.activities or parsed.structuredActions
    if (parsed.activities) {
      this.generateActivities(item, parsed.activities);
    } else if (parsed.structuredActions) {
      this.generateStructuredActivities(item, parsed.structuredActions, parsed.weaponConfiguration);
    }

    projectWeaponProperties(item, {
      configuration: parsed.weaponConfiguration,
      nativeMastery: parsed.nativeMastery ?? parsed.weapon?.mastery,
      effectProfile: this.effectProfile,
      targetVersion: this.fvttVersion,
    });

    // 6. Return the item document
    this.effectProfileApplier.apply({ items: [item] }, this.effectProfile);
    this.finalizeTargetFields(item);
    if (this.isV14() && parsed.container) {
      const { count, weight, volume, weightlessContents } = parsed.container;
      if (item.system.attunement === 'none') item.system.attunement = '';
      item.system.capacity = { ...(count ? { count } : {}), ...(weight ? { weight } : {}), ...(volume ? { volume } : {}) };
      if (weightlessContents) item.system.properties.push('weightlessContents');
      // Native 6 ContainerData has neither the Activities nor the limited-use template.
      delete item.system.activities;
      delete item.system.uses;
    }
    this.options.iconResolver?.resolveStandaloneItem(item);
    return item;
  }

  /**
   * Load fallback template when no reference is available
   */
  private loadBundledMinimalTemplate(type: ItemType): ItemDocument {
    const item = this.loadFallbackTemplate(type);
    const foundryType = mapSourceItemTypeToFoundry(type);
    item.type = foundryType;

    item.system.properties ??= [];
    item.system.container ??= null;
    item.system.unidentified ??= { description: '' };

    if (foundryType === 'weapon') {
      item.system.damage ??= {
        base: { number: null, denomination: 0, bonus: '', types: [], custom: { enabled: false, formula: '' }, scaling: { mode: '', number: null, formula: '' } },
        versatile: { number: null, denomination: 0, bonus: '', types: [], custom: { enabled: false, formula: '' }, scaling: { mode: '', number: null, formula: '' } },
      };
      item.system.range ??= { value: null, long: null, reach: null, units: 'ft' };
      item.system.type ??= { value: 'simpleM', baseItem: '' };
      item.system.proficient ??= null;
    } else if (foundryType === 'equipment') {
      item.system.armor ??= { value: null, dex: null, magicalBonus: null };
      item.system.type ??= { value: 'trinket', baseItem: '' };
    } else if (foundryType === 'consumable') {
      item.system.type ??= { value: type === 'ammunition' ? 'ammo' : 'potion', subtype: '' };
      item.system.damage ??= { base: { number: null, denomination: 0, bonus: '', types: [], custom: { enabled: false, formula: '' }, scaling: { mode: '', number: null, formula: '' } } };
    } else if (foundryType === 'loot') {
      item.system.type ??= { value: 'gear' };
    } else if (foundryType === 'tool') {
      item.system.type ??= { value: 'art', baseItem: '' };
      item.system.ability ??= '';
      item.system.bonus ??= '';
    } else if (foundryType === 'container') {
      item.system.capacity ??= { type: 'weight', value: null };
      item.system.currency ??= { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 };
    }

    return item;
  }

  private loadFallbackTemplate(type: ItemType = 'equipment'): ItemDocument {
    // Return a minimal valid item structure
    return {
      _id: 'fallback',
      name: 'Unknown Item',
      type: mapSourceItemTypeToFoundry(type),
      img: 'icons/svg/item-bag.svg',
      system: {
        description: {
          value: '',
          chat: '',
        },
        source: {
          custom: '',
          book: '',
          page: '',
          license: '',
          rules: this.isV14() ? '2024' : '2014',
        },
        quantity: 1,
        weight: {
          value: 0,
          units: 'lb',
        },
        price: {
          value: 0,
          denomination: 'gp',
        },
        attunement: 'none',
        equipped: false,
        rarity: 'common',
        identified: true,
        cover: null,
        uses: {
          max: '',
          spent: 0,
          recovery: [],
        },
        activities: {},
        attuned: false,
        identifier: 'unknown-item',
      },
      effects: [],
      flags: {},
      _stats: {
        duplicateSource: null,
          coreVersion: this.targetStats().coreVersion,
          systemId: this.targetStats().systemId,
          systemVersion: this.targetStats().systemVersion,
        createdTime: Date.now(),
        modifiedTime: Date.now(),
      },
    };
  }

  /**
   * Patch basic fields on the item document
   */
  private patchBasicFields(item: ItemDocument, parsed: ParsedItem): void {
    // Name presentation shares the Actor/manifest contract.
    if (parsed.name) {
      item.name = displayName(parsed.name, parsed.englishName);
      item.system.identifier = this.sanitizeIdentifier(parsed.name);
    }

    // Preserve a source-provided image path; otherwise the neutral template's
    // fallback icon remains in place.
    if (parsed.img?.trim()) {
      item.img = parsed.img.trim();
    }

    // User-approved project convention: every externally supplied Item is a
    // magical item, so dnd5e exposes the native Magic property in its details
    // UI. Preserve any other source/template properties without duplicates.
    const properties = new Set<string>([
      'mgc',
      ...(Array.isArray(item.system.properties) ? item.system.properties : []),
      ...(parsed.properties ?? []),
    ]);
    item.system.properties = [...properties];

    // Description
    if (parsed.description !== undefined || parsed.cumulativeRequirements || parsed.stages?.[0]?.requirements?.length) {
      item.system.description = item.system.description || { value: '', chat: '' };
      let desc = parsed.description;

      if (desc === undefined && parsed.stages?.[0]?.requirements?.length) {
        desc = parsed.stages[0].requirements.join('\n');
      }

      desc = desc || '';

      if (this.isV14()) {
        desc = renderFoundryItemDescriptionHtml(desc);
      }

      if (parsed.cumulativeRequirements?.length) {
        const reqHtml = parsed.cumulativeRequirements
          .map((r) => `<p>${r}</p>`)
          .join('');
        desc = desc ? `${desc}\n${reqHtml}` : reqHtml;
      }

      item.system.description.value = desc;
    }

    // Rarity
    if (parsed.rarity) {
      item.system.rarity = parsed.rarity;
    }

    // Attunement
    if (parsed.attunement) {
      item.system.attunement = parsed.attunement;
      if (!this.isV14()) {
        item.system.attuned = parsed.attunement === 'required';
      }
    }

    // Price
    if (parsed.price) {
      item.system.price = {
        value: parsed.price.value,
        denomination: parsed.price.denomination,
      };
    }

    // Weight
    if (parsed.weight) {
      item.system.weight = {
        value: parsed.weight.value,
        units: parsed.weight.units,
      };
    }

    // Quantity
    if (parsed.quantity !== undefined) {
      item.system.quantity = parsed.quantity;
    }

    // Source
    if (parsed.source) {
      item.system.source = item.system.source || { custom: '', book: '', page: '', license: '', rules: '' };
      item.system.source.custom = parsed.source;
    }

    // Damage (for weapons)
    if (parsed.damage) {
      item.system.damage = parsed.damage;
    }
    if (this.isV14() && parsed.weaponBonus !== undefined) {
      item.system.magicalBonus = String(parsed.weaponBonus);
    }

    // Preserve a source-derived standard weapon subtype such as spear.
    if (parsed.weapon) {
      item.system.type = {
        value: parsed.weapon.value,
        baseItem: parsed.weapon.baseItem,
      };
      if (parsed.nativeMastery ?? parsed.weapon.mastery) {
        item.system.mastery = parsed.nativeMastery ?? parsed.weapon.mastery;
      }
    }

    // Range (for weapons/ranged items)
    if (parsed.range) {
      item.system.range = {
        value: parsed.range.value,
        long: parsed.range.long,
        units: parsed.range.units || 'ft',
        reach: parsed.range.reach ?? null,
      };
    }

    // Properties (for weapons/armor)
    if (parsed.properties) {
      item.system.properties = [
        ...new Set([
          ...(Array.isArray(item.system.properties) ? item.system.properties : []),
          ...parsed.properties,
        ]),
      ];
    }

    if (this.fvttVersion === '14' && parsed.equipmentSubtype) {
      item.system.type = { value: parsed.equipmentSubtype, baseItem: '' };
    }

    if (this.isV14() && parsed.consumableSubtype) {
      item.system.type = { value: parsed.consumableSubtype, subtype: '' };
    }
    if (this.isV14() && parsed.type === 'staff' && !parsed.weapon) {
      item.system.type = { value: 'simpleM', baseItem: 'quarterstaff' };
    }

    // Armor class (for armor/equipment)
    if (parsed.armor) {
      item.system.armor = {
        value: parsed.armor.value,
        dex: parsed.armor.dex ?? null,
        magicalBonus: parsed.armor.magicalBonus ?? null,
      };
      item.system.type = {
        value: parsed.armor.type ?? 'trinket',
        baseItem: parsed.armor.baseItem ?? '',
      };
    }

    // Uses/charges (for consumables)
    if (parsed.uses) {
      item.system.uses = {
        max: parsed.uses.max,
        spent: parsed.uses.spent || 0,
        recovery: parsed.uses.recovery || [],
        ...(this.isV14() && parsed.consumesPotion ? { autoDestroy: true } : {}),
      };
    }
  }

  /**
   * Generate and attach activities from parsed activities
   */
  private generateActivities(item: ItemDocument, activities: Record<string, ActivityData>): void {
    if (!item.system) {
      item.system = {};
    }
    if (!item.system.activities) {
      item.system.activities = {};
    }

    for (const [key, activity] of Object.entries(activities)) {
      const newId = createStableDocumentId({ item: item.name, path: `activities/${key}`, activity });
      const activityWithId = JSON.parse(JSON.stringify({
        ...activity,
        _id: newId,
      })) as ActivityData & { _id: string };
      ActivityGenerator.mergeUnique(item.system.activities, { [newId]: activityWithId });
    }
  }

  /**
   * Generate activities from structured actions (attacks, saves, utilities, casts, effects, uses)
   */
  private generateStructuredActivities(
    item: ItemDocument,
    structuredActions: {
      attacks?: any[];
      saves?: any[];
      utilities?: any[];
      casts?: any[];
      effects?: any[];
      uses?: any[];
      spells?: any[];
    },
    weaponConfiguration?: WeaponConfiguration,
  ): void {
    if (!item.system) {
      item.system = {};
    }
    if (!item.system.activities) {
      item.system.activities = {};
    }

    let sortOrder = 100000;

    if (!item.effects) {
      item.effects = [];
    }

    const processActions = (group: string, actions: any[] | undefined) => {
      if (!actions) return;
      if (!item.effects) item.effects = [];
      for (const [index, sourceAction] of actions.entries()) {
        const action = {
          ...sourceAction,
          logicalPath: `item/${item.name}/structuredActions/${group}/${index}/${sourceAction.name}`,
        };
        const lightEffect = this.activityGenerator.generateLightEffect(action);
        if (lightEffect) {
          lightEffect.origin = `Item.${item._id}`;
          item.effects.push(lightEffect);
          const activities = this.activityGenerator.generate(action, {
            appliedEffectId: lightEffect._id,
            weaponConfiguration: action.weaponConfiguration ?? weaponConfiguration,
          });
          for (const [id, activity] of Object.entries(activities)) {
            const activityFlags = (activity.flags ??= {});
            activityFlags.fvttJsonGenerator = {
              ...(activityFlags.fvttJsonGenerator ?? {}),
              sourceLogicalPath: action.logicalPath,
            };
            ActivityGenerator.mergeUnique(item.system.activities, { [id]: {
              ...activity,
              name: (activity as ActivityData).name || action.name,
              sort: sortOrder,
            } });
            sortOrder += 100000;
          }
          continue;
        }
        const passiveEffect = this.activityGenerator.generatePassiveEffect(action);
        if (passiveEffect) {
          passiveEffect.origin = `Item.${item._id}`;
          item.effects.push(passiveEffect);
        } else {
          const activities = this.activityGenerator.generate(action, {
            weaponConfiguration: action.weaponConfiguration ?? weaponConfiguration,
          });
          for (const activity of Object.values(activities) as any[]) {
            if ((activity.type === 'attack' || activity.type === 'save') && action.useAction?.condition) {
              activity.activation.condition = action.useAction.condition;
            }
            // Source-derived: an Item's charge cost and an individual power's reset
            // are distinct. Preserve both on the same roll, never on its siblings.
            if ((activity.type === 'attack' || activity.type === 'save') && action.useAction?.limitedUses) {
              activity.uses = structuredClone(action.useAction.limitedUses);
              activity.consumption.targets.push({
                type: 'activityUses', target: '', value: '1', scaling: { mode: '', formula: '' },
              });
            }
            const activityFlags = (activity.flags ??= {});
            activityFlags.fvttJsonGenerator = {
              ...(activityFlags.fvttJsonGenerator ?? {}),
              sourceLogicalPath: action.logicalPath,
            };
          }
          const conditionEffects = action.useAction?.condition || action.attack?.includeBase !== undefined ? []
            : generateEnhancedConditionEffects(action.desc ?? '', activities, action.name, action.logicalPath, this.isV14());
          for (const conditionEffect of conditionEffects) {
            conditionEffect.origin = `Item.${item._id}`;
            item.effects.push(conditionEffect);
          }
          for (const [id, activity] of Object.entries(activities)) {
            const actionName = displayName(action.name, action.englishName);
            ActivityGenerator.mergeUnique(item.system.activities, { [id]: {
              ...activity,
              name: (activity as ActivityData).name || actionName,
              sort: sortOrder,
            } });
            sortOrder += 100000;
          }
        }
      }
    };

    processActions('attacks', structuredActions.attacks);
    processActions('saves', structuredActions.saves);
    processActions('utilities', structuredActions.utilities);
    processActions('casts', structuredActions.casts);
    processActions('effects', structuredActions.effects);
    processActions('uses', structuredActions.uses);
    processActions('spells', structuredActions.spells);
  }

  /**
   * Sanitize a string to be used as an item identifier
   */
  private sanitizeIdentifier(name: string): string {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .trim();
  }

  private finalizeTargetFields(item: ItemDocument): void {
    item._stats = {
      ...(item._stats ?? {}),
      coreVersion: this.targetStats().coreVersion,
      systemId: this.targetStats().systemId,
      systemVersion: this.targetStats().systemVersion,
      createdTime: Date.now(),
      modifiedTime: Date.now(),
    };
    delete item._stats.lastModifiedBy;

    if (this.isV14()) {
      delete item.system.attuned;
      if (item.system.rarity !== undefined) {
        item.system.rarities = item.system.rarity ? [item.system.rarity] : [];
        delete item.system.rarity;
      }
      if (item.system.armor?.magicalBonus !== undefined) {
        item.system.armor.magicalBonus = String(item.system.armor.magicalBonus ?? '');
      }
      if (item.system.magicalBonus !== undefined) item.system.magicalBonus = String(item.system.magicalBonus ?? '');
      applyItemActivityTargetFields(item, this.fvttVersion);
    }

    if (Array.isArray(item.effects)) {
      for (const [index, effect] of item.effects.entries()) {
        if (!effect || typeof effect !== 'object') continue;
        applyEffectTargetFields(effect, this.fvttVersion, `${item.name}/${effect.name}/${index}`);
        effect._stats = {
          ...(effect._stats ?? {}),
          coreVersion: this.targetStats().coreVersion,
          systemId: this.targetStats().systemId,
          systemVersion: this.targetStats().systemVersion,
        };
      }
    }
  }

  private targetStats(): ReturnType<typeof getFoundryTarget>['stats'] {
    return getFoundryTarget(this.fvttVersion).stats;
  }

  private isV14(): boolean {
    return this.fvttVersion === '14';
  }
}
