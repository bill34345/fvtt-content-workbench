import { expect, test } from 'bun:test';
import { registerCrimsonRiteCost } from '../src/crimson-rite-cost.ts';

test('a repeated activation callback and two enchantments spend a single current-HP cost', async () => {
  const callbacks = new Map<string, (...args: any[]) => any>();
  const actorFlags = new Map<string, unknown>();
  const cardFlags = new Map<string, unknown>();
  const errors: unknown[] = [];
  let rolls = 0;
  let updates = 0;
  let finish!: () => void;
  const written = new Promise<void>(resolve => { finish = resolve; });
  const actor = {
    id: 'actor', uuid: 'Actor.actor', isOwner: true,
    system: { attributes: { hp: { value: 13, temp: 8 } } },
    getRollData: () => ({}),
    getFlag: (_module: string, key: string) => actorFlags.get(key),
    async update(data: Record<string, any>) {
      updates++;
      this.system.attributes.hp.value = data['system.attributes.hp.value'];
      actorFlags.set('crimsonRitePayments', data['flags.fvtt-blood-hunter-2024.crimsonRitePayments']);
    },
  };
  const item = { flags: { 'fvtt-blood-hunter-2024': { crimsonRiteCost: { enchantId: 'enchant', lossId: 'loss' } } } };
  const activity = { id: 'enchant', uuid: 'Activity.enchant', type: 'enchant', actor, item };
  const message = {
    id: 'card', author: { id: 'user' }, speaker: { actor: actor.id },
    getAssociatedActivity: () => activity,
    getFlag: (_module: string, key: string) => cardFlags.get(key),
    async setFlag(_module: string, key: string, data: unknown) {
      cardFlags.set(key, data);
      finish();
    },
  };
  registerCrimsonRiteCost({
    game: { user: { id: 'user' } },
    Hooks: { on: (key: string, fn: (...args: any[]) => any) => callbacks.set(key, fn) },
    ui: { notifications: { warn: () => {} } },
    Roll: class {
      async evaluate() { rolls++; return { total: 5, formula: '1d6' }; }
    },
  }, error => errors.push(error));

  const use = callbacks.get('dnd5e.postUseActivity')!;
  const enchant = callbacks.get('dnd5e.preApplyEnchantment')!;
  expect(enchant({}, {}, { activity, chatMessage: message })).toBe(false);
  use(activity, {}, { message });
  use(activity, {}, { message });
  await written;
  expect(enchant({ id: 'weapon1' }, {}, { activity, chatMessage: message })).toBeUndefined();
  expect(enchant({ id: 'weapon2' }, {}, { activity, chatMessage: message })).toBeUndefined();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(actor.system.attributes.hp).toEqual({ value: 8, temp: 8 });
  expect({ rolls, updates, errors }).toEqual({ rolls: 1, updates: 1, errors: [] });

  const legacy = { getAssociatedActivity: () => ({ id: 'loss', item }) };
  const preDamage = callbacks.get('dnd5e.preApplyDamage')!;
  expect(preDamage(actor, 5, {}, { originatingMessage: legacy })).toBe(false);
  expect(preDamage(actor, 5, {}, { originatingMessage: message })).toBeUndefined();
});
