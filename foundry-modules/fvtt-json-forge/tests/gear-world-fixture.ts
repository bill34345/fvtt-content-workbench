import { expect } from 'bun:test';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { MODULE_ID } from '../src/runtime';

const id = 'ExistingRing0001';
const oldAct = 'ExistingAct00001';
const oldEffect = 'OldBonus00000001';
const newAct = 'ThunderSave00001';

export function makeGearWorld() {
  const calls: string[] = [];
  const cards = new Map<string, Card>();
  const faults = { rejectUpdate: false, drift: false, rejectRollback: false, dropNative: false, rejectCreate: false, throwAfterEffect: false };
  class Card {
    isOwner = true;
    parent: unknown;
    pack?: string;
    data: GearRecord;
    constructor(data: GearRecord) {
      this.data = structuredClone(data);
      if (faults.dropNative) delete this.data.system.activities[newAct];
    }
    get id() { return this.data._id as string; }
    get type() { return this.data.type as string; }
    get uuid() { return 'Item.' + this.id; }
    get name() { return this.data.name as string; }
    validate() { return true; }
    toObject() { return structuredClone(this.data); }
    static async create(data: GearRecord, options?: GearRecord) {
      calls.push('create');
      expect(options?.keepId).toBe(true);
      expect(options?.keepEmbeddedIds).toBe(true);
      if (faults.rejectCreate) throw new Error('write refused');
      const card = new Card(data);
      cards.set(card.id, card);
      if (faults.drift) card.data.system.activities[newAct].save.dc.formula = '20';
      return card;
    }
    async delete() { calls.push('delete'); cards.delete(this.id); }
    async createEmbeddedDocuments(type: string, values: GearRecord[], options: GearRecord) {
      calls.push('add effect');
      expect(type).toBe('ActiveEffect');
      expect(options.keepId).toBe(true);
      this.data.effects.push(...structuredClone(values));
      if (faults.throwAfterEffect) throw new Error('effect write was interrupted');
      return values.map(value => ({ id: value._id }));
    }
    async updateEmbeddedDocuments(type: string, values: GearRecord[]) {
      calls.push('update effect');
      expect(type).toBe('ActiveEffect');
      for (const effect of values) merge(this.data.effects.find((entry: GearRecord) => entry._id === effect._id), effect);
      return values.map(value => ({ id: value._id }));
    }
    async deleteEmbeddedDocuments(type: string, ids: string[]) {
      calls.push('delete effect');
      expect(type).toBe('ActiveEffect');
      if (faults.rejectRollback) throw new Error('cannot remove effect');
      this.data.effects = this.data.effects.filter((e: GearRecord) => !ids.includes(e._id));
    }
    async update(changes: GearRecord) {
      calls.push('update');
      if (faults.rejectUpdate) throw new Error('write refused');
      expect(Object.keys(changes).every(path => path.startsWith('system.activities.') || path.startsWith('system.uses.'))).toBe(true);
      merge(this.data, changes);
      this.data._stats.modifiedTime++;
      if (faults.drift && this.data.system.activities[newAct]) this.data.system.activities[newAct].save.dc.formula = '20';
      return this;
    }
    async deleteActivity(key: string) { calls.push('delete activity'); delete this.data.system.activities[key]; }
  }
  const ring = new Card({
    _id: id, name: '回声之戒 Echo Ring', type: 'equipment', folder: 'original', img: 'icons/ring.webp',
    _stats: { modifiedTime: 1 }, flags: { [MODULE_ID]: { sourceId: 'original' }, other: { keep: 1 } },
    effects: [{ _id: oldEffect, name: '原加值', type: 'base', origin: 'Item.' + id, flags: { other: { keep: true } },
      system: { changes: [{ key: 'system.attributes.ac.bonus', value: '1', type: 'add' }] } }],
    system: { type: { value: 'ring' }, uses: { spent: 1, max: '3', recovery: [{ period: 'dawn', type: 'recoverAll' }] },
      activities: { [oldAct]: { _id: oldAct, type: 'utility', name: '旧活动', img: 'icons/original.webp',
        uses: { max: '2', spent: 1 }, flags: { other: { keep: true } }, sort: 1000 } } },
  });
  cards.set(ring.id, ring);
  const root = { id: 'root', type: 'Item', name: 'Forge' };
  const game = {
    user: { id: 'gm', isGM: true }, world: { id: 'world' }, system: { id: 'dnd5e', version: '6.1.2' }, version: '14.371',
    actors: { contents: [], documentClass: Card }, items: { get contents() { return [...cards.values()]; }, get: (key: string) => cards.get(key), documentClass: Card },
    folders: { contents: [root, { id: 'items', folder: root, type: 'Item', name: 'Item' },
      { id: 'spells', folder: root, type: 'Item', name: 'Spell' }],
      get: (_id: string) => undefined, documentClass: { async create(): Promise<never> { throw new Error('unexpected folder creation'); } } },
  };
  return { game, ring, cards, calls, faults };
}

function merge(current: GearRecord, changes: GearRecord) {
  for (const [path, value] of Object.entries(changes)) {
    const parts = path.split('.');
    const key = parts.pop()!;
    const holder = parts.reduce((record, name) => record[name] ??= {}, current);
    if (value && typeof value === 'object' && !Array.isArray(value)) merge(holder[key] ??= {}, value);
    else holder[key] = structuredClone(value);
  }
}
