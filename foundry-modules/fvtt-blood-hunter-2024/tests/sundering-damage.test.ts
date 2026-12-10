import { expect, test } from 'bun:test';
import { NATIVE_MARKED_TARGET, registerNativeMarkedDamage } from '../src/marked-damage-controls.ts';
import { registerSunderingDamage, stageSunderingDamage, sunderingHits } from '../src/sundering-damage.ts';

const ID = 'fvtt-blood-hunter-2024';

test('records one typed die on the original card and calculates Marked and Sundering together for only the proper hit', async () => {
  const scene = { id: 'scene' };
  const actor: any = { uuid: 'Actor.caster', items: [{ type: 'feat', system: { identifier: 'brand-of-sundering' } }] };
  const mark = (source: string) => ({ uuid: 'ActiveEffect.brand', flags: { [ID]: { castigationBrand: true, brandCasterUuid: source } } });
  const target = { id: 'target', uuid: 'Scene.scene.Token.target', parent: scene, name: 'Target', actor: { uuid: 'Actor.target', effects: [mark(actor.uuid)] } };
  const other = { ...target, id: 'other', uuid: 'Scene.scene.Token.other', actor: { uuid: 'Actor.other', effects: [mark('Actor.otherHunter')] } };
  const expired = { ...target, id: 'expired', uuid: 'Scene.scene.Token.expired', actor: {
    uuid: 'Actor.expired', effects: [{ ...mark(actor.uuid), duration: { expired: true } }],
  } };
  const activity = { uuid: 'Activity.attack', hasAttack: true };
  const workflow = {
    actor, activity, attackRoll: { total: 20 }, damageRolls: [{ options: { isCritical: true } }],
    item: { type: 'weapon', system: { equipped: true }, effects: [{ type: 'enchantment', isAppliedEnchantment: true, flags: { [ID]: { rite: 'dawn' } } }] },
    hitTargets: [target, other, expired], hitTargetsEC: [target], itemCardUuid: 'ChatMessage.attack', whisperAttackCard: true,
  };
  const flags: Record<string, any> = {
    markedDamage: [{ primary: true, type: 'radiant', targetUuid: target.uuid, effectUuid: 'ActiveEffect.mark', total: 3 }],
    markedDamageEdits: { sundering_brand_target: 9 },
  };
  const cueUpdates: Array<Record<string, unknown>> = [];
  const card = { uuid: workflow.itemCardUuid, speaker: { scene: scene.id }, isOwner: true, getAssociatedActivity: () => activity,
    getFlag: (_scope: string, key: string) => flags[key],
    setFlag: async (_scope: string, key: string, value: unknown) => { flags[key] = value; },
    update: async (changes: Record<string, unknown>) => { cueUpdates.push(changes); },
  };
  const hooks = new Map<string, (...args: any[]) => void>();
  let rolls = 0;
  const root = {
    Hooks: { on: (name: string, callback: (...args: any[]) => void) => hooks.set(name, callback) },
    game: { user: { isActiveGM: true } },
    fromUuidSync: (uuid: string) => [card, target, other].find(doc => doc.uuid === uuid),
    cat: { utils: { rollUtils: { damageRoll: async (formula: string, caster: object, options: any) => {
      rolls += 1;
      expect([formula, caster, options.type, options.isCritical]).toEqual(['@scale.blood-hunter.hemocraft', actor, 'radiant', true]);
      return { total: 6, formula: '2d10' };
    } } } },
  };
  expect(sunderingHits({ ...workflow, hitTargets: [], hitTargetsEC: [] })).toEqual([]);
  expect(sunderingHits({ ...workflow, item: { ...workflow.item, effects: [] } })).toEqual([]);
  await stageSunderingDamage(workflow, root);
  await stageSunderingDamage(workflow, root);
  expect(rolls).toBe(1);
  expect(flags.sunderingDamage).toMatchObject([{ attackUuid: card.uuid, targetUuid: target.uuid, gmOnly: true, total: 6 }]);

  registerNativeMarkedDamage(root, error => { throw error; });
  registerSunderingDamage(root, error => { throw error; });
  const calculate = hooks.get('dnd5e.preCalculateDamage')!;
  const parts = [{ type: 'radiant', value: 5 }];
  const options = { [NATIVE_MARKED_TARGET]: target.uuid, originatingMessage: card, bloodHunterSunderingIncluded: false };
  calculate(target.actor, parts, options);
  expect(parts).toEqual([{ type: 'radiant', value: 17 }]);
  expect(options.bloodHunterSunderingIncluded).toBe(true);
  const otherParts = [{ type: 'radiant', value: 5 }];
  calculate(other.actor, otherParts, { ...options, [NATIVE_MARKED_TARGET]: other.uuid });
  expect(otherParts[0]?.value).toBe(5);

  const apply = hooks.get('dnd5e.applyDamage')!;
  expect(cueUpdates).toEqual([]);
  apply(other.actor, 5, { ...options, [NATIVE_MARKED_TARGET]: other.uuid });
  expect(cueUpdates).toEqual([]);
  apply(target.actor, 17, options);
  expect(cueUpdates).toEqual([{ [`flags.${ID}.sunderingCue.target`]: {
    targetUuid: target.uuid, startAt: expect.any(Number), gmOnly: true,
  } }]);

  flags.markedDamageEdits.sundering_brand_target = 0;
  const noBonus = [{ type: 'radiant', value: 5 }];
  calculate(target.actor, noBonus, { ...options, bloodHunterSunderingIncluded: false });
  expect(noBonus[0]?.value).toBe(8);
});
