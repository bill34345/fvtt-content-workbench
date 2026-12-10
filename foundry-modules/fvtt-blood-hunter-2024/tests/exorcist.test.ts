import { expect, test } from 'bun:test';
import { controllerChoices, exorcistEncounter, exorcistMode, registerExorcist } from '../src/exorcist.ts';

test('controller selection excludes the victim and every linked copy, and keeps the recorded originating actor', () => {
  const actor = (uuid: string) => ({ uuid });
  const token = (uuid: string, actorUuid: string) => ({ uuid, actor:actor(actorUuid) });
  const victim = token('saved', 'rescued'), linked = token('linked-copy', 'rescued');
  const controller = token('controller', 'controller-actor'), unrelated = token('elsewhere', 'other');
  expect(controllerChoices(victim, [victim, linked, controller, unrelated], ['controller-actor'])).toEqual([controller]);
  expect(controllerChoices(victim, [linked, controller], [])).toEqual([controller]);
  expect(controllerChoices(victim, [unrelated], ['controller-actor'])).toEqual([]);
});

test('both published activity lineages distinguish a release from its obsolete loss helper', () => {
  const item = { type:'feat', system:{ identifier:'blood-curse-of-the-exorcist' } };
  expect(exorcistMode({ item, id:'3f7b3bbbfefce5b0' })).toBe('normal');
  expect(exorcistMode({ item, id:'444ee08a1bb1830f' })).toBe('amplified');
  expect(exorcistMode({ item, id:'820cb5c65fcdcab6' })).toBe('loss');
  expect(exorcistMode({ item:{ ...item, type:'spell' }, id:'3f7b3bbbfefce5b0' })).toBeUndefined();
});

test('the originating token binds the stun to its own active scene encounter', () => {
  const caster = {id:'token',parent:{id:'current'},actor:{uuid:'owner'}};
  const wrong = {active:true,started:true,scene:{id:'elsewhere'},getCombatantsByToken:()=>[{actor:caster.actor}]};
  const sameSceneOtherToken = {...wrong,scene:caster.parent,getCombatantsByToken:()=>[]};
  const correct = {...wrong,scene:caster.parent,getCombatantsByToken:(id: string)=>id===caster.id?[{actor:caster.actor}]:[]};
  expect(exorcistEncounter([wrong,sameSceneOtherToken,correct],caster)).toBe(correct);
});


test('a caster rolls once and a GM can apply only on the bound B after the roll finishes, even at 0 damage', async () => {
  const hooks = new Map<string, (...args: any[]) => any>();
  const module = 'fvtt-blood-hunter-2024';
  const caster = { id: 'caster', isGM: false };
  const gm = { id: 'gm', isGM: true };
  const actor = { uuid: 'actorB', system: { attributes: { hp: { value: 23, temp: 0 } } } };
  const docs = new Map([
    ['casterToken', { actor: { testUserPermission: (who: typeof caster) => who === caster } }],
    ['tokenB', { uuid: 'tokenB', actor }],
  ]);
  let state = { mode: 'amplified', phase: 'awaitingRoll', caster: 'casterToken', controller: 'tokenB', damageCard: 'new' };
  const original = {
    id: 'old', author: caster,
    getFlag(namespace: string, key: string) { if (namespace === module && key === 'exorcist') return state; },
    async setFlag(_namespace: string, _key: string, value: typeof state) { state = value; },
  };
  const activity = { id: 'bhExorcistDamage', item: { type: 'feat', system: { identifier: 'blood-curse-of-the-exorcist' } } };
  const card = {
    id: 'new', author: caster, getAssociatedActivity: () => activity,
    getFlag(namespace: string, key: string) {
      if (namespace === module && key === 'exorcistFollowup') return { original: original.id, target: 'tokenB' };
    },
  };
  const root = {
    game: { user: caster, messages: new Map([[original.id, original]]) },
    fromUuidSync: (id: string) => docs.get(id),
    Hooks: { on: (name: string, run: (...args: any[]) => any) => hooks.set(name, run) },
  };
  registerExorcist(root, (error) => { throw error; });
  const workflow = { chatCard: card, activity, damageRolls: [{ total: 8 }] };
  const apply = hooks.get('dnd5e.preApplyDamage')!;
  const roll = hooks.get('midi-qol.preDamageRoll')!;
  const options = { originatingMessage: card, midi: { token: 'tokenB' } };
  root.game.user = gm;
  expect(roll(workflow, activity)).toBe(false);
  expect(apply(actor, 8, {}, options)).toBe(false);
  root.game.user = caster;
  expect(roll(workflow, activity)).toBeUndefined();
  await hooks.get('midi-qol.RollComplete')!(workflow);
  expect(state.phase).toBe('awaitingApplication');
  expect(roll(workflow, activity)).toBe(false);
  expect(apply(actor, 8, {}, options)).toBe(false);
  root.game.user = gm;
  expect(apply({ uuid: 'actorA' }, 8, {}, options)).toBe(false);
  expect(apply(actor, 8, {}, { ...options, midi: { token: 'anotherTokenForActorB' } })).toBe(false);
  const noChange = { 'system.attributes.hp.value': 23, 'system.attributes.hp.temp': 0 };
  expect(apply(actor, 0, noChange, options)).toBeUndefined();
  expect(state).toMatchObject({ phase: 'damaged', damage: { applied: 0 } });
  expect(apply(actor, 8, {}, options)).toBe(false);
});


test('releasing A tolerates the generated frightened entry disappearing with its source effect', async () => {
  const hooks = new Map<string, (...args: any[]) => any>();
  const module = 'fvtt-blood-hunter-2024';
  const user = { id: 'caster', isActiveGM: true };
  const scene = { id: 'scene' };
  const outcomes: any[] = [];
  const source = {
    id: 'source', statuses: ['frightened'], async delete() { entries.clear(); },
  };
  const automatic = {
    id: 'automatic', statuses: ['frightened'], async delete() { throw new Error('The generated entry disappeared.'); },
  };
  const entries = new Map([[source.id, source], [automatic.id, automatic]]);
  const effects = { [Symbol.iterator]: () => entries.values(), get: (id: string) => entries.get(id) };
  const docs = new Map([
    ['tokenA', { parent: scene, actor: { effects } }],
    ['casterToken', { parent: scene, actor: { testUserPermission: (who: typeof user) => who === user } }],
  ]);
  const state = {
    caster: 'casterToken', victim: 'tokenA', mode: 'amplified', phase: 'releasing', scene: scene.id,
    effects: [source.id, automatic.id],
  };
  const activity = { id: 'c56153370be72a57', item: { type: 'feat', system: { identifier: 'blood-curse-of-the-exorcist' } } };
  const message = {
    id: 'cast', author: user, getFlag: () => state, getAssociatedActivity: () => activity,
    async setFlag(_ns: string, _key: string, updated: unknown) { outcomes.push(updated); },
  };
  registerExorcist({
    Hooks: { on: (name: string, run: (...args: any[]) => any) => hooks.set(name, run) },
    game: { user, users: new Map([[user.id, user]]) },
    fromUuidSync: (uuid: string) => docs.get(uuid),
  }, error => { outcomes.push(error); });

  hooks.get('updateChatMessage')!(message, { flags: { [module]: { exorcist: { phase: 'releasing' } } } }, {}, user.id);
  await Promise.resolve();
  expect(entries.size).toBe(0);
  expect(outcomes).toEqual([expect.objectContaining({ phase: 'released', ended: ['frightened'] })]);
});
