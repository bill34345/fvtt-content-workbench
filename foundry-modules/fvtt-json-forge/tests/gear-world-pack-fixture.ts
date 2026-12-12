import { expect } from 'bun:test';
import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { makeGearWorld } from './gear-world-fixture';

// A shared Foundry world with independent browser clients. Only the document API persists data.
export function makeLibraryWorld() {
  const world = makeGearWorld();
  const records = new Map<string, GearRecord>();
  const packs = new Map<string, GearRecord>();
  const faults = { rejectTemplate: '' };
  const collection = 'world.fvtt-json-forge-abilities';
  let time = 0;
  class PackedItem {
    readonly pack = collection;
    constructor(private data: GearRecord) {}
    get id(): string { return this.data._id; }
    get uuid() { return 'Compendium.' + this.pack + '.Item.' + this.id; }
    get name() { return this.data.name; }
    get type() { return this.data.type; }
    toObject() { return structuredClone(this.data); }
    static async create(source: GearRecord, options: GearRecord) {
      expect(options.pack).toBe(collection);
      expect(options.keepId).toBe(true);
      if (source.name === faults.rejectTemplate) throw new Error('写入中断');
      if (records.has(source._id)) throw new Error('Duplicate Item ID');
      return new PackedItem(structuredClone(source)).persist();
    }
    private persist() {
      this.data._stats = { modifiedTime: ++time };
      records.set(this.id, structuredClone(this.data));
      return this;
    }
    async update(patch: GearRecord) {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split('.');
        const field = keys.pop()!;
        const owner = keys.reduce((obj, key) => obj[key] ??= {}, this.data);
        owner[field] = structuredClone(value);
      }
      return this.persist();
    }
    async delete() {
      records.delete(this.id);
      return this;
    }
  }
  class CompendiumCollection {
    static async createCompendium(data: GearRecord) {
      expect(data.type).toBe('Item');
      expect('world.' + data.name).toBe(collection);
      expect(data.ownership).toMatchObject({ PLAYER: 'NONE', TRUSTED: 'NONE', GAMEMASTER: 'OWNER' });
      if (packs.has(collection)) throw new Error('Duplicate Compendium');
      const pack = {
        collection, metadata: { ...structuredClone(data), packageType: 'world', packageName: world.game.world.id, id: collection },
        documentName: data.type, documentClass: PackedItem, locked: false, ownership: data.ownership,
        testUserPermission: (user: GearRecord) => user.isGM,
        async getDocuments(query: { _id__in?: string[] } = {}) {
          return [...records.values()].filter(item => !query._id__in || query._id__in.includes(item._id))
            .map(source => new PackedItem(structuredClone(source)));
        },
      };
      packs.set(collection, pack);
      return pack;
    }
  }
  return { ...world, packs, records, faults, documents: { collections: { CompendiumCollection } },
    get pack() { return packs.get(collection)!; } };
}
