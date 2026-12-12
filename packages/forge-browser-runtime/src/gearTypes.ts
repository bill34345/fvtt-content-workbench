/** Browser-only authoring data. Never accepts executable code, document patches or module flags. */
export type GearRecord = Record<string, any>;
export type GearActivityType = 'save' | 'attack' | 'damage' | 'heal' | 'utility' | 'cast' | 'summon' | 'forward';
export type GearResource = { max: number; period: '' | 'dawn' | 'dusk' | 'sr' | 'lr' | 'day'; formula?: string };
export interface GearBasics {
  name: string;
  subtype: 'wondrous' | 'ring' | 'wand' | 'rod' | 'clothing' | 'trinket';
  rarity: string;
  attunement: boolean;
  description: string;
  weight: number;
  price: number;
  img?: string;
}
export interface GearActivity {
  id: string;
  name: string;
  type: GearActivityType;
  activation: 'action' | 'bonus' | 'reaction' | 'special';
  requireMagic?: true;
  condition?: string;
  description?: string;
  range?: number;
  target?: 'creature' | 'self' | 'object' | 'creatureOrObject';
  count?: number;
  template?: { type: 'sphere' | 'radius' | 'cone' | 'cube' | 'line' | 'cylinder'; size: number; width?: number; height?: number };
  duration?: { value: number; units: 'round' | 'minute' | 'hour'; concentration?: boolean };
  cost?: number;
  uses?: GearResource;
  ownCost?: number;
  ability?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  dc?: number;
  onSave?: 'none' | 'half' | 'full';
  attackType?: 'melee' | 'ranged';
  attackBonus?: number;
  damage?: { formula: string; type: string }[];
  healing?: { formula: string; type: 'healing' | 'temphp' };
  effectIds?: string[];
  spellUuid?: string;
  level?: number;
  actorUuid?: string;
  summonCount?: number;
  forwardId?: string;
}
export interface GearEffect {
  id: string;
  name: string;
  kind: 'ac' | 'saves' | 'resistance' | 'speed' | 'status';
  value: string;
  transfer: boolean;
  duration?: { value: number; units: 'round' | 'minute' | 'hour' };
}
export interface GearDraft {
  /** Absent when adding abilities to an existing Item. */
  basics?: GearBasics;
  /** Omitted to preserve the original pool and the spent counter. */
  pool?: GearResource;
  activities: GearActivity[];
  effects: GearEffect[];
}
export interface GearChanges {
  /** Only these top-level or dotted source fields may be written, never a whole replacement Item. */
  fields: GearRecord;
  activities: GearRecord[];
  effects: GearRecord[];
  replaceActivityIds?: string[];
  replaceEffectIds?: string[];
}
export function gearId(): string {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 16);
}
export function emptyGearBasics(): GearBasics {
  return { name: '', subtype: 'wondrous', rarity: 'rare', attunement: false, description: '', weight: 0, price: 0 };
}
