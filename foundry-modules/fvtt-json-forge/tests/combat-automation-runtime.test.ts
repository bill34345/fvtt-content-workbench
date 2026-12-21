import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import {
  computeForcedMoveDestination,
  exceedsMaxTargetSize,
  extractCombatRuleAssist,
  isOutOfGrappleReach,
} from '../src/combatRuleHelpers';
import {
  applyForcedMovementAssist,
  applyGrappleAssist,
  applyOneShotModifierAssist,
  applyReactionAcAssist,
  applyRepeatSaveAssist,
  consumeOneShotEffectsForEvent,
  handleCombatTurnAdvance,
  installCombatAutomationRuntime,
  releaseGrapplesBySource,
  removeReactionAcAssist,
  renderCombatRuleAssist,
} from '../src/combatAutomationRuntime';
import { conditionEffectGroups } from '../src/manualConditionEffects';

function makeActor(id: string, name: string, size = 'med', hp = 50) {
  let seq = 0;
  const effects: any[] = [];
  const actor: any = {
    id,
    uuid: `Actor.${id}`,
    name,
    system: { traits: { size }, attributes: { hp: { value: hp, max: hp } } },
    effects,
    async createEmbeddedDocuments(type: string, docs: any[]) {
      if (type !== 'ActiveEffect') return [];
      const created = docs.map(doc => {
        const eff: any = {
          ...structuredClone(doc),
          id: `${id}-eff-${++seq}`,
          parent: actor,
          async update(patch: Record<string, any>) {
            for (const [k, v] of Object.entries(patch)) {
              const parts = k.split('.');
              let cur = eff;
              for (let i = 0; i < parts.length - 1; i++) {
                cur[parts[i]!] ??= {};
                cur = cur[parts[i]!];
              }
              cur[parts.at(-1)!] = v;
            }
          },
        };
        effects.push(eff);
        return eff;
      });
      return created;
    },
    async deleteEmbeddedDocuments(type: string, ids: string[]) {
      if (type !== 'ActiveEffect') return;
      for (const targetId of ids) {
        const idx = effects.findIndex(e => e.id === targetId);
        if (idx >= 0) effects.splice(idx, 1);
      }
    },
  };
  return actor;
}

function makeToken(id: string, actor: any, x: number, y: number) {
  const doc: any = {
    id,
    uuid: `Scene.s1.Token.${id}`,
    x,
    y,
    actor,
    async update(patch: { x?: number; y?: number }) {
      if (patch.x !== undefined) doc.x = patch.x;
      if (patch.y !== undefined) doc.y = patch.y;
    },
  };
  return { id, uuid: doc.uuid, actor, document: doc };
}

describe('Phase 4 generic combat rule helpers', () => {
  test('extracts bilingual grapple, forced movement, one-shot, reaction AC, and repeat-save rules without monster hardcoding', () => {
    const grappleItem = {
      name: '擒抱拳 Grappling Fist',
      system: {
        description: { value: '<p>近战攻击：命中 +6，触及 5 尺。若目标为大型或更小的生物，且守卫者尚未用这只手擒抱其他生物，则目标陷入擒抱状态（逃脱 DC 14）。这只手一次只能擒抱一个生物。</p>' },
        activities: { a1: { type: 'attack', range: { value: '5', units: 'ft' } } },
      },
      effects: [{ _id: 'e1', statuses: ['grappled'], flags: { fvttJsonGenerator: { conditionLifecycle: { version: 1, mode: 'gm', escapeDc: 14 } } } }],
    };
    expect(extractCombatRuleAssist(grappleItem).grapple).toEqual({
      escapeDc: 14,
      maxTargetSize: 'lg',
      singleHandLimit: true,
      reachFt: 5,
    });

    const pushItem = {
      name: '推石拳 Stone Shove',
      system: {
        description: { value: '<p>若目标为大型或更小的生物，守卫者可以将其沿远离自己的方向推开 10 尺。</p>' },
        activities: {},
      },
    };
    expect(extractCombatRuleAssist(pushItem).forcedMovement).toEqual({
      direction: 'push',
      distanceFt: 10,
      maxTargetSize: 'lg',
    });

    const pullItem = {
      name: '藤蔓牵引 Vine Pull',
      system: { description: { value: '<p>The target is pulled 15 feet toward the plant.</p>' }, activities: {} },
    };
    expect(extractCombatRuleAssist(pullItem).forcedMovement).toEqual({ direction: 'pull', distanceFt: 15 });

    const oneShotItem = {
      name: '震腕拳 Wrist Jolt',
      system: {
        description: { value: '<p>目标在其下个回合结束前进行的下一次攻击，须从该次攻击的命中结果中减去 1d4。此效果不叠加。</p>' },
        activities: {},
      },
    };
    expect(extractCombatRuleAssist(oneShotItem).oneShotModifier).toEqual({
      event: 'attack',
      formula: '-1d4',
      nonStacking: true,
      expiry: 'endOfTargetNextTurn',
      label: '下次攻击 -1d4',
    });

    const interceptItem = {
      name: '攻击拦截 Intercept Attack',
      system: {
        description: { value: '<p>当另一个距离守卫者 5 尺内的生物被一次攻击命中时，它可以使该生物对这次攻击的 AC 获得 +5 加值。同一次攻击不能叠加多个攻击拦截的加值。</p>' },
        activities: { r1: { type: 'utility', activation: { type: 'reaction' }, range: { value: '5', units: 'ft' } } },
      },
    };
    expect(extractCombatRuleAssist(interceptItem).reactionAcBonus).toEqual({
      bonus: 5,
      scope: 'triggeringAttack',
      nonStacking: true,
      allyTarget: true,
      rangeFt: 5,
    });

    const repeatSaveItem = {
      name: '恐惧凝视 Fear Gaze',
      system: {
        description: { value: '<p>目标须进行一次 DC 15 感知豁免。目标可在其每个回合结束时重复该豁免。</p>' },
        activities: { s1: { type: 'save', save: { ability: ['wis'], dc: { formula: '15' } } } },
      },
    };
    expect(extractCombatRuleAssist(repeatSaveItem).repeatSave).toEqual({
      dc: 15,
      ability: 'wis',
      timing: 'turnEnd',
    });

    const plainSword = {
      name: '长剑 Longsword',
      system: { description: { value: '<p>近战武器攻击：+5，命中造成 1d8+3 挥砍伤害。</p>' }, activities: {} },
    };
    expect(extractCombatRuleAssist(plainSword)).toEqual({});
  });

  test('computes grid-aligned push/pull destinations, reach break, and size eligibility accurately', () => {
    expect(exceedsMaxTargetSize('lg', 'lg')).toBe(false);
    expect(exceedsMaxTargetSize('huge', 'lg')).toBe(true);
    expect(exceedsMaxTargetSize('sm', 'lg')).toBe(false);

    expect(computeForcedMoveDestination({
      source: { x: 100, y: 100 },
      target: { x: 200, y: 100 },
      direction: 'push',
      distanceFt: 10,
      gridSizePx: 100,
      gridDistanceFt: 5,
    })).toEqual({ x: 400, y: 100 });

    // Pull stops 1 square from source without overlapping
    expect(computeForcedMoveDestination({
      source: { x: 100, y: 100 },
      target: { x: 400, y: 100 },
      direction: 'pull',
      distanceFt: 20,
      gridSizePx: 100,
      gridDistanceFt: 5,
    })).toEqual({ x: 200, y: 100 });

    expect(isOutOfGrappleReach({ source: { x: 100, y: 100 }, target: { x: 200, y: 100 }, reachFt: 5, gridSizePx: 100, gridDistanceFt: 5 })).toBe(false);
    expect(isOutOfGrappleReach({ source: { x: 100, y: 100 }, target: { x: 400, y: 100 }, reachFt: 5, gridSizePx: 100, gridDistanceFt: 5 })).toBe(true);
  });
});

describe('Phase 4 generic combat automation runtime', () => {
  test('enforces grapple size cap, single-hand occupancy, push-breaks-grapple, and 0-HP auto-release', async () => {
    const defender = makeActor('def1', 'Defender', 'med', 75);
    const heroA = makeActor('heroA', 'Hero A', 'med', 40);
    const heroB = makeActor('heroB', 'Hero B', 'med', 40);
    const giant = makeActor('giant', 'Huge Giant', 'huge', 120);

    const defTok = makeToken('tDef', defender, 100, 100);
    const tokA = makeToken('tA', heroA, 200, 100);
    const tokB = makeToken('tB', heroB, 100, 200);
    const tokGiant = makeToken('tG', giant, 200, 200);

    const hooks = new Map<string, Array<(...args: any[]) => void>>();
    const notifications: string[] = [];
    const env: any = {
      game: { user: { isGM: true, targets: [tokA] }, actors: [defender, heroA, heroB, giant], combat: null },
      canvas: { scene: { grid: { size: 100, distance: 5 }, tokens: [defTok.document, tokA.document, tokB.document, tokGiant.document] } },
      ui: { notifications: { info: (m: string) => notifications.push(m), warn: (m: string) => notifications.push(m) } },
      Hooks: { on: (name: string, fn: any) => { const list = hooks.get(name) ?? []; list.push(fn); hooks.set(name, list); } },
    };
    env.CONFIG = { Canvas: { polygonBackends: { move: { testCollision: () => false } } } };
    installCombatAutomationRuntime(env);

    const fistItem = { id: 'fist1', uuid: 'Actor.def1.Item.fist1', name: '擒抱拳 Grappling Fist', actor: defender };
    const gSpec = { escapeDc: 14, maxTargetSize: 'lg' as const, singleHandLimit: true, reachFt: 5 };

    // Huge creature rejected by size cap
    const tooBig = await applyGrappleAssist({ sourceActor: defender, sourceToken: defTok.document, sourceItem: fistItem, targetActor: giant, spec: gSpec, environment: env });
    expect(tooBig.ok).toBe(false);
    expect(tooBig.reason).toBe('size_exceeded');

    // Grapple Hero A succeeds
    const g1 = await applyGrappleAssist({ sourceActor: defender, sourceToken: defTok.document, sourceItem: fistItem, targetActor: heroA, spec: gSpec, environment: env });
    expect(g1.ok).toBe(true);
    expect(heroA.effects).toHaveLength(1);
    expect(heroA.effects[0].statuses).toEqual(['grappled']);
    expect(heroA.effects[0].showIcon).not.toBe(2);

    // Same hand cannot grapple Hero B while Hero A is still grappled
    const g2 = await applyGrappleAssist({ sourceActor: defender, sourceToken: defTok.document, sourceItem: fistItem, targetActor: heroB, spec: gSpec, environment: env });
    expect(g2.ok).toBe(false);
    expect(g2.reason).toBe('hand_occupied');

    // Pushing Hero A 10 ft away moves token to x=400 and automatically breaks grapple!
    const pushRes = await applyForcedMovementAssist({
      sourceToken: defTok,
      targetToken: tokA,
      spec: { direction: 'push', distanceFt: 10, maxTargetSize: 'lg' },
      environment: env,
    });
    expect(pushRes.ok).toBe(true);
    expect(tokA.document.x).toBe(400);
    expect(pushRes.brokenGrapples).toHaveLength(1);
    expect(heroA.effects).toHaveLength(0);

    // Now the hand is free to grapple Hero B; dropping defender to 0 HP releases Hero B!
    const g3 = await applyGrappleAssist({ sourceActor: defender, sourceToken: defTok.document, sourceItem: fistItem, targetActor: heroB, spec: gSpec, environment: env });
    expect(g3.ok).toBe(true);
    expect(heroB.effects).toHaveLength(1);

    for (const cb of hooks.get('updateActor') ?? []) cb(defender, { system: { attributes: { hp: { value: 0 } } } });
    await new Promise(r => setTimeout(r, 10));
    expect(heroB.effects).toHaveLength(0);

    // Manual release helper works cleanly too
    await applyGrappleAssist({ sourceActor: defender, sourceToken: defTok.document, sourceItem: fistItem, targetActor: heroB, spec: gSpec, environment: env });
    expect(await releaseGrapplesBySource(defender.uuid, env, { sourceItemId: fistItem.id })).toEqual(['Hero B']);
    expect(heroB.effects).toHaveLength(0);
  });

  test('applies non-stacking one-shot -1d4 using native dnd5e 6 keys, consumes on attack roll, and expires on turn end', async () => {
    const attacker = makeActor('bul1', 'Bulwark', 'med', 75);
    const target = makeActor('pc1', 'Fighter', 'med', 45);
    const env: any = {
      game: { user: { isGM: true }, actors: [attacker, target], combat: { id: 'c1', round: 1, turn: 0 } },
      canvas: { scene: { tokens: [] } },
      ui: { notifications: { info: () => {}, warn: () => {} } },
    };
    const item = { id: 'jolt', uuid: 'Actor.bul1.Item.jolt', name: '震腕拳 Wrist Jolt', system: { identifier: 'wrist-jolt' } };
    const spec = { event: 'attack' as const, formula: '-1d4', nonStacking: true, expiry: 'endOfTargetNextTurn' as const, label: '下次攻击 -1d4' };

    const first = await applyOneShotModifierAssist({ sourceActor: attacker, sourceItem: item, targetActor: target, spec, environment: env });
    expect(first.ok).toBe(true);
    expect(target.effects).toHaveLength(1);
    expect(target.effects[0].type).toBe('base');
    expect(target.effects[0]).toMatchObject({ showIcon: 2, name: '震腕拳 · 下次攻击 −1d4', img: 'modules/fvtt-json-forge/icons/attack-d4.svg' });
    expect(target.effects[0].statuses).toBeUndefined();
    expect(target.effects[0].changes).toBeUndefined();
    expect(target.effects[0].system.changes.map((c: any) => c.key)).toEqual([
      'system.rolls.attack.mwak.bonus',
      'system.rolls.attack.rwak.bonus',
      'system.rolls.attack.msak.bonus',
      'system.rolls.attack.rsak.bonus',
    ]);
    expect(target.effects[0].system.changes.every((c: any) => c.type === 'add' && c.phase === 'initial')).toBe(true);

    // Non-stacking: applying again refreshes instead of creating a second effect
    const second = await applyOneShotModifierAssist({ sourceActor: attacker, sourceItem: item, targetActor: target, spec, environment: env });
    expect(second.refreshed).toBe(true);
    expect(target.effects).toHaveLength(1);

    // Consumed on attack roll
    const consumed = await consumeOneShotEffectsForEvent(target, 'attack', env);
    expect(consumed).toHaveLength(1);
    expect(target.effects).toHaveLength(0);

    await applyOneShotModifierAssist({ sourceActor: attacker, sourceItem: item, targetActor: target,
      spec: {...spec, event: 'save', label: '下次豁免 -1d4'}, environment: env });
    expect(target.effects[0]).toMatchObject({ showIcon: 2, name: '震腕拳 · 下次豁免 −1d4', img: 'modules/fvtt-json-forge/icons/save-d4.svg' });
    expect(await consumeOneShotEffectsForEvent(target, 'attack', env)).toHaveLength(0);
    expect(await consumeOneShotEffectsForEvent(target, 'save', env)).toHaveLength(1);
    expect(target.effects).toHaveLength(0);

    // Re-apply and verify turn-end expiry on a LATER turn if never used
    await applyOneShotModifierAssist({ sourceActor: attacker, sourceItem: item, targetActor: target, spec, environment: env });
    expect(target.effects).toHaveLength(1);
    const adv = await handleCombatTurnAdvance(
      { id: 'c1', round: 1, turn: 2, previous: { round: 1, turn: 1 }, current: { round: 1, turn: 2 } },
      target.uuid,
      attacker.uuid,
      env,
    );
    expect(adv.expired).toHaveLength(1);
    expect(target.effects).toHaveLength(0);
  });

  test('single-attack AC never persists and a different, turn-based defense remains removable', async () => {
    const defender = makeActor('def1', 'Defender', 'med', 75);
    const ally = makeActor('ally1', 'Ally', 'med', 60);
    const env: any = {
      game: { user: { isGM: true }, actors: [defender, ally], combat: { id: 'c1', round: 1, turn: 0 } },
      canvas: { scene: { tokens: [] } },
      ui: { notifications: { info: () => {}, warn: () => {} } },
    };
    const item = { id: 'int1', uuid: 'Actor.def1.Item.int1', name: '攻击拦截 Intercept Attack', system: { identifier: 'intercept-attack' } };
    const spec = { bonus: 5, scope: 'triggeringAttack' as const, nonStacking: true, allyTarget: true, rangeFt: 5 };

    const context = {sourceActor: defender, sourceItem: item, targetActor: ally, spec, environment: env};
    expect((await applyReactionAcAssist(context)).reason).toBe('missing_attack');
    const attack = {messageId:'a1', ordinal:1, total:19, baseAc:16, critical:false, fumble:false};
    const first = await applyReactionAcAssist({...context, attack});
    expect(first).toMatchObject({hit:false, ac:21});
    expect(await applyReactionAcAssist({...context, attack})).toEqual(first);
    expect(ally.effects).toHaveLength(0);
    expect(await applyReactionAcAssist({...context, attack:{...attack, critical:true}})).toMatchObject({hit:true});
    expect(await applyReactionAcAssist({...context, attack:{...attack, total:21}})).toMatchObject({hit:true});
    const persistent = {...spec, scope:'untilStartOfNextTurn' as const};
    const a1 = await applyReactionAcAssist({...context, spec:persistent});
    expect(a1.ok).toBe(true);
    expect(ally.effects).toHaveLength(1);
    expect(ally.effects[0].type).toBe('base');
    expect(ally.effects[0]).toMatchObject({ showIcon: 2, name: '攻击拦截 · AC +5' });
    expect(ally.effects[0].changes).toBeUndefined();
    expect(ally.effects[0].system.changes).toEqual([{ key: 'system.attributes.ac.bonus', type: 'add', phase: 'initial', value: '+5' }]);

    // An explicitly lasting non-stacking defense still cannot stack
    const a2 = await applyReactionAcAssist({ sourceActor: defender, sourceItem: item, targetActor: ally, spec:persistent, environment: env });
    expect(a2.ok).toBe(false);
    expect(a2.reason).toBe('non_stacking');
    expect(ally.effects).toHaveLength(1);

    // 1-click remove cleans it up
    expect(await removeReactionAcAssist(ally, a1.dedupeKey, env)).toBe(1);
    expect(ally.effects).toHaveLength(0);

    // Re-apply and verify combat turn advance cleans up the lasting bonus
    await applyReactionAcAssist({ sourceActor: defender, sourceItem: item, targetActor: ally, spec:persistent, environment: env });
    const adv = await handleCombatTurnAdvance(
      { id: 'c1', round: 1, turn: 1, previous: { round: 1, turn: 0 }, current: { round: 1, turn: 1 } },
      ally.uuid,
      defender.uuid,
      env,
    );
    expect(adv.expired).toHaveLength(1);
    expect(ally.effects).toHaveLength(0);
  });

  test('tracks repeat-save markers and emits GM turn-end/turn-start reminders without duplicating', async () => {
    const caster = makeActor('cas1', 'Fear Caster', 'med', 60);
    const victim = makeActor('vic1', 'Hero', 'med', 40);
    const infos: string[] = [];
    const env: any = {
      game: { user: { isGM: true }, actors: [caster, victim], combat: { id: 'c1', round: 1, turn: 0 } },
      canvas: { scene: { tokens: [] } },
      ui: { notifications: { info: (m: string) => infos.push(m), warn: () => {} } },
    };
    const item = { id: 'fg1', uuid: 'Actor.cas1.Item.fg1', name: '恐惧凝视 Fear Gaze', system: { identifier: 'fear-gaze' } };
    const spec = { dc: 15, ability: 'wis' as const, timing: 'turnEnd' as const };

    const r1 = await applyRepeatSaveAssist({ sourceActor: caster, sourceItem: item, targetActor: victim, spec, environment: env });
    expect(r1.ok).toBe(true);
    expect(victim.effects[0]).toMatchObject({ showIcon: 2, name: '恐惧凝视 · 回合结束 感知豁免' });
    expect(victim.effects).toHaveLength(1);
    const r2 = await applyRepeatSaveAssist({ sourceActor: caster, sourceItem: item, targetActor: victim, spec, environment: env });
    expect(r2.alreadyActive).toBe(true);
    expect(victim.effects).toHaveLength(1);

    const adv = await handleCombatTurnAdvance(
      { id: 'c1', round: 1, turn: 1, previous: { round: 1, turn: 0 }, current: { round: 1, turn: 1 } },
      victim.uuid,
      caster.uuid,
      env,
    );
    expect(adv.repeatSaveReminders).toHaveLength(1);
    expect(adv.repeatSaveReminders[0]).toContain('感知重复豁免');
    expect(infos.join('')).not.toContain('DC');
  });

  test('renders GM-only combat assist buttons on chat cards without duplicating on re-render', () => {
    const dom = new JSDOM('<li class="chat-message"><div class="message-content"><p>Rule</p></div></li>');
    const root = dom.window.document.querySelector('li')!;
    const item = {
      id: 'i1', flags: { fvttJsonGenerator: { manualRule: {version: 1} } },
      name: '推石拳 Stone Shove',
      actor: makeActor('d1', 'Defender'),
      system: { description: { value: '<p>若目标为大型或更小的生物，守卫者可以将其推开 10 尺。</p>' }, activities: {} },
    };
    const message = { getAssociatedItem: () => item };
    const gmEnv = { game: { user: { isGM: true, targets: [] } } };
    const playerEnv = { game: { user: { isGM: false, targets: [] } } };

    renderCombatRuleAssist(message, root, playerEnv);
    expect(root.querySelector('[data-forge-combat-assist]')).toBeNull();

    renderCombatRuleAssist(message, root, gmEnv);
    renderCombatRuleAssist(message, root, gmEnv);
    expect(root.querySelectorAll('[data-forge-combat-assist]')).toHaveLength(1);
    expect(root.querySelector('[data-forge-combat-action="forced-move"]')?.textContent).toBe('推开 10 尺');
  });

  test('extracts rules from live Foundry Map/Set Collections (ActivityCollection, EmbeddedCollection, Set)', () => {
    const liveInterceptItem = {
      id: 'int-live',
      name: '攻击拦截 Intercept Attack',
      system: {
        description: { value: '<p>当另一个距离守卫者 5 尺内的生物被一次攻击命中时，它可以使该生物对这次攻击的 AC 获得 +5 加值。同一次攻击不能叠加多个攻击拦截的加值。</p>' },
        activities: new Map([['act1', { type: 'utility', activation: { type: 'reaction' }, range: { value: 5, units: 'ft' } }]]),
      },
      effects: new Map(),
    };
    expect(extractCombatRuleAssist(liveInterceptItem).reactionAcBonus).toEqual({
      bonus: 5,
      scope: 'triggeringAttack',
      nonStacking: true,
      allyTarget: true,
      rangeFt: 5,
    });

    const liveGrappleItem = {
      id: 'grp-live',
      name: '擒抱拳 Grappling Fist',
      system: {
        description: { value: '<p>若目标为大型或更小的生物，目标陷入擒抱状态（逃脱 DC 14）。这只手一次只能擒抱一个生物。</p>' },
        activities: new Map([['atk1', { type: 'attack', range: { value: 10, units: 'ft' } }]]),
      },
      effects: new Map([['eff1', { _id: 'eff1', statuses: new Set(['grappled']), flags: { fvttJsonGenerator: { conditionLifecycle: { version: 1, mode: 'gm', escapeDc: 14 } } } }]]),
    };
    expect(extractCombatRuleAssist(liveGrappleItem).grapple).toEqual({
      escapeDc: 14,
      maxTargetSize: 'lg',
      singleHandLimit: true,
      reachFt: 10,
    });

    const liveRepeatSave = {
      id: 'rs-live',
      name: '恐惧凝视 Fear Gaze',
      system: {
        description: { value: '<p>目标可在其每个回合结束时重复该豁免。</p>' },
        activities: new Map([['sv1', { type: 'save', save: { ability: new Set(['wis']), dc: { formula: '15' } } }]]),
      },
      effects: new Map(),
    };
    expect(extractCombatRuleAssist(liveRepeatSave).repeatSave).toEqual({
      dc: 15,
      ability: 'wis',
      timing: 'turnEnd',
    });
  });

  test('code review regression: rejects fake adv/dis one-shot, regex false positives, and supports 2024 straight away', () => {
    // Blocker #1: adv/dis has no mechanical hook yet -> must not emit fake empty automation
    const advItem = {
      name: '闪光打击 Flash Strike',
      system: { description: { value: '<p>目标下一次攻击具有劣势。The target has disadvantage on its next attack roll.</p>' }, activities: {} },
    };
    expect(extractCombatRuleAssist(advItem).oneShotModifier).toBeUndefined();

    // High #8: reaction predicate "AC 15 以下" must NOT extract +15 AC
    const predicateReaction = {
      name: '弱点反击 Counter',
      system: {
        description: { value: '<p>当 AC 15 以下的生物进入 5 尺内时，该生物发动一次近战攻击。</p>' },
        activities: { r1: { type: 'utility', activation: { type: 'reaction' }, range: { value: 5 } } },
      },
    };
    expect(extractCombatRuleAssist(predicateReaction).reactionAcBonus).toBeUndefined();

    // High #8: conditional grapple premise must NOT offer "Apply Grappled"
    const grapplePremise = {
      name: '绞杀挤压 Crush',
      system: { description: { value: '<p>若目标已处于受擒状态，则本次攻击额外造成 2d6 钝击伤害。</p>' }, activities: {} },
    };
    expect(extractCombatRuleAssist(grapplePremise).grapple).toBeUndefined();

    // High #8: next attack DAMAGE reduction must NOT be treated as attack roll penalty
    const dmgReduction = {
      name: '卸力打击 Dampen',
      system: { description: { value: '<p>目标在其下个回合结束前进行的下一次攻击伤害减少 1d6。</p>' }, activities: {} },
    };
    expect(extractCombatRuleAssist(dmgReduction).oneShotModifier).toBeUndefined();

    // High #8: ranged activity range must NOT override melee grapple reach
    const mixedRange = {
      name: '钩链抓握 Hook Chain',
      system: {
        description: { value: '<p>近战攻击：触及 10 尺。目标陷入受擒状态（逃脱 DC 13）。</p>' },
        activities: {
          ranged: { type: 'attack', attack: { type: { value: 'ranged' } }, range: { value: '60', units: 'ft' } },
          melee: { type: 'attack', attack: { type: { value: 'melee' } }, range: { value: '10', units: 'ft' } },
        },
      },
    };
    expect(extractCombatRuleAssist(mixedRange).grapple?.reachFt).toBe(10);

    // High #8: D&D 2024 "straight away" forced movement + sentence-scoped size cap
    const push2024 = {
      name: '冲击波 Shockwave',
      system: {
        description: { value: '<p>A Huge or smaller creature takes extra damage. The target is pushed up to 10 feet straight away.</p>' },
        activities: {},
      },
    };
    expect(extractCombatRuleAssist(push2024).forcedMovement).toEqual({ direction: 'push', distanceFt: 10 });
  });

  test('code review regression: Large token footprints, diagonal 5e Chebyshev push, and wall/bounds clamping', async () => {
    // High #5: 2x2 Large monster at [100..300, 100..300], 1x1 Medium target flush south at [100..200, 300..400] (5 ft adjacent!)
    const largeBounds = { x: 100, y: 100, widthPx: 200, heightPx: 200 };
    const medSouth = { x: 100, y: 300, widthPx: 100, heightPx: 100 };
    expect(isOutOfGrappleReach({ source: largeBounds, target: medSouth, reachFt: 5, gridSizePx: 100, gridDistanceFt: 5 })).toBe(false);
    // Pulling 5 ft toward Large monster must NOT overlap into [100..300, 100..300]
    expect(computeForcedMoveDestination({
      source: largeBounds,
      target: medSouth,
      direction: 'pull',
      distanceFt: 5,
      gridSizePx: 100,
      gridDistanceFt: 5,
    })).toEqual({ x: 100, y: 300 });

    // Diagonal 10 ft push moves 2 full diagonal squares: (200,200) -> (400,400)
    expect(computeForcedMoveDestination({
      source: { x: 100, y: 100 },
      target: { x: 200, y: 200 },
      direction: 'push',
      distanceFt: 10,
      gridSizePx: 100,
      gridDistanceFt: 5,
    })).toEqual({ x: 400, y: 400 });

    // Wall collision on step 2 stops cleanly at step 1 (5 ft) with blocked: true
    const srcActor = makeActor('srcW', 'Pusher');
    const tgtActor = makeActor('tgtW', 'Target');
    const srcTok = makeToken('tSrcW', srcActor, 100, 100);
    const tgtTok = makeToken('tTgtW', tgtActor, 200, 100);
    const env: any = {
      game: { user: { isGM: true }, actors: [srcActor, tgtActor] },
      canvas: { scene: { width: 1000, height: 1000, grid: { size: 100, distance: 5 }, tokens: [srcTok.document, tgtTok.document] } },
      CONFIG: { Canvas: { polygonBackends: { move: { testCollision: (_o: any, dest: any) => dest.x >= 400 } } } },
      ui: { notifications: { info: () => {}, warn: () => {} } },
    };
    const res = await applyForcedMovementAssist({
      sourceToken: srcTok,
      targetToken: tgtTok,
      spec: { direction: 'push', distanceFt: 10 },
      environment: env,
    });
    expect(res.ok).toBe(true);
    expect(res.blocked).toBe(true);
    expect(res.movedFt).toBe(5);
    expect(tgtTok.document.x).toBe(300);
  });

  test('code review regression: cross-client chat roll consumption, primary-GM guard, turn-order & rewind safety, synthetic token identity, and non-GM rejection', async () => {
    // High #6: non-GM callers are rejected across all write helpers
    const nonGmEnv: any = { game: { user: { isGM: false }, actors: [] }, ui: { notifications: { warn: () => {}, info: () => {} } } };
    const hero = makeActor('h1', 'Hero');
    const monster = makeActor('m1', 'Monster');
    expect((await applyGrappleAssist({
      sourceActor: monster,
      sourceItem: { id: 'f1', name: 'Fist' },
      targetActor: hero,
      spec: { singleHandLimit: true, reachFt: 5 },
      environment: nonGmEnv,
    })).reason).toBe('gm_required');
    expect((await applyOneShotModifierAssist({
      targetActor: hero,
      spec: { event: 'attack', formula: '-1d4', nonStacking: true, expiry: 'endOfTargetNextTurn', label: '下次攻击 -1d4' },
      environment: nonGmEnv,
    })).reason).toBe('gm_required');
    expect((await applyReactionAcAssist({
      targetActor: hero,
      spec: { bonus: 5, scope: 'triggeringAttack', nonStacking: true, allyTarget: true },
      environment: nonGmEnv,
    })).reason).toBe('gm_required');
    expect((await applyRepeatSaveAssist({
      targetActor: hero,
      spec: { dc: 15, ability: 'wis', timing: 'turnEnd' },
      environment: nonGmEnv,
    })).reason).toBe('gm_required');
    expect(await releaseGrapplesBySource(monster.uuid, nonGmEnv)).toEqual([]);
    expect(await removeReactionAcAssist(hero, undefined, nonGmEnv)).toBe(0);
    expect(hero.effects).toHaveLength(0);

    // High #4: two unlinked synthetic tokens share actor.id ('gob1') but have distinct uuids
    const gob1 = makeActor('gob1', 'Goblin 1');
    gob1.uuid = 'Scene.s1.Token.t1.Actor.gob1';
    const gob2 = makeActor('gob1', 'Goblin 2');
    gob2.uuid = 'Scene.s1.Token.t2.Actor.gob1';
    const envSyn: any = {
      game: { user: { isGM: true }, users: { activeGM: { isSelf: true } }, actors: [monster, gob1, gob2] },
      canvas: { scene: { tokens: [] } },
      ui: { notifications: { info: () => {}, warn: () => {} } },
    };
    const tentacle = { id: 'tent1', name: '触须 Tentacle' };
    const g1 = await applyGrappleAssist({ sourceActor: monster, sourceItem: tentacle, targetActor: gob1, spec: { singleHandLimit: false, reachFt: 10 }, environment: envSyn });
    const g2 = await applyGrappleAssist({ sourceActor: monster, sourceItem: tentacle, targetActor: gob2, spec: { singleHandLimit: false, reachFt: 10 }, environment: envSyn });
    expect(g1.ok).toBe(true);
    expect(g2.ok).toBe(true);
    expect(g2.alreadyActive).toBeUndefined();
    expect(gob1.effects).toHaveLength(1);
    expect(gob2.effects).toHaveLength(1);

    // High #2: player-side attack roll arrives as createChatMessage -> activeGM consumes it; secondary GM does NOT
    const hooksPrimary = new Map<string, Array<(...args: any[]) => void>>();
    const pc = makeActor('pc-roll', 'Player Fighter');
    const primaryEnv: any = {
      game: {
        user: { isGM: true },
        users: { activeGM: { isSelf: true } },
        actors: { get: (id: string) => (id === pc.id ? pc : undefined), values: () => [pc].values() },
        combat: { id: 'comb1', round: 1, turn: 0 },
      },
      canvas: { scene: { id: 'sc1', tokens: [] } },
      ui: { notifications: { info: () => {}, warn: () => {} } },
      Hooks: { on: (name: string, fn: any) => { const list = hooksPrimary.get(name) ?? []; list.push(fn); hooksPrimary.set(name, list); } },
    };
    installCombatAutomationRuntime(primaryEnv);
    await applyOneShotModifierAssist({
      sourceActor: monster,
      sourceItem: { id: 'j1', name: '震腕拳' },
      targetActor: pc,
      spec: { event: 'attack', formula: '-1d4', nonStacking: true, expiry: 'endOfSourceNextTurn', label: '下次攻击 -1d4' },
      environment: primaryEnv,
    });
    expect(pc.effects).toHaveLength(1);

    // High #3: endOfSourceNextTurn applied on Round 1 Turn 0 must NOT expire when Round 1 Turn 0 ends,
    // nor on combat rewind, nor on a different combatId; DOES expire when Round 2 Turn 0 ends!
    await handleCombatTurnAdvance(
      { id: 'comb1', round: 1, turn: 1, previous: { round: 1, turn: 0 }, current: { round: 1, turn: 1 } },
      monster.uuid,
      pc.uuid,
      primaryEnv,
    );
    expect(pc.effects).toHaveLength(1); // still alive after same turn ended!

    await handleCombatTurnAdvance(
      { id: 'comb1', round: 1, turn: 0, previous: { round: 1, turn: 1 }, current: { round: 1, turn: 0 } },
      pc.uuid,
      monster.uuid,
      primaryEnv,
    );
    expect(pc.effects).toHaveLength(1); // rewind must NOT expire!

    await handleCombatTurnAdvance(
      { id: 'other-combat', round: 2, turn: 1, previous: { round: 2, turn: 0 }, current: { round: 2, turn: 1 } },
      monster.uuid,
      pc.uuid,
      primaryEnv,
    );
    expect(pc.effects).toHaveLength(1); // different combat must NOT expire!

    // Secondary GM ignores createChatMessage
    const secondaryHooks = new Map<string, Array<(...args: any[]) => void>>();
    const secondaryEnv: any = {
      ...primaryEnv,
      game: { ...primaryEnv.game, users: { activeGM: { isSelf: false } } },
      Hooks: { on: (name: string, fn: any) => { const list = secondaryHooks.get(name) ?? []; list.push(fn); secondaryHooks.set(name, list); } },
    };
    installCombatAutomationRuntime(secondaryEnv);
    for (const cb of secondaryHooks.get('createChatMessage') ?? []) {
      cb({ id: 'msg-p1', type: 'attack', rolls: [{total: 15,dice:[{faces:20}]}], speaker: { actor: pc.id } });
    }
    await new Promise(r => setTimeout(r, 15));
    expect(pc.effects).toHaveLength(1);

    // Active GM consumes via createChatMessage when player rolls attack
    for (const cb of hooksPrimary.get('createChatMessage') ?? []) {
      cb({ id: 'msg-p1', type: 'attack', rolls: [{total: 15,dice:[{faces:20}]}], speaker: { actor: pc.id } });
    }
    await new Promise(r => setTimeout(r, 15));
    expect(pc.effects).toHaveLength(0);

    // Re-apply and verify Round 2 Turn 0 ending DOES expire endOfSourceNextTurn
    await applyOneShotModifierAssist({
      sourceActor: monster,
      sourceItem: { id: 'j1', name: '震腕拳' },
      targetActor: pc,
      spec: { event: 'attack', formula: '-1d4', nonStacking: true, expiry: 'endOfSourceNextTurn', label: '下次攻击 -1d4' },
      environment: primaryEnv,
    });
    expect(pc.effects).toHaveLength(1);
    const exp = await handleCombatTurnAdvance(
      { id: 'comb1', round: 2, turn: 1, previous: { round: 2, turn: 0 }, current: { round: 2, turn: 1 } },
      monster.uuid,
      pc.uuid,
      primaryEnv,
    );
    expect(exp.expired).toHaveLength(1);
    expect(pc.effects).toHaveLength(0);
  });

  test('Medium #10: skips grappled template in manualConditionEffects when delegated to combatAssist while keeping non-grapple statuses', () => {
    const effGrapple = { _id: 'eg', id: 'eg', name: '受擒 Grappled', statuses: new Set(['grappled']), flags: { fvttJsonGenerator: { conditionLifecycle: { version: 1, mode: 'gm' } } } };
    const effProne = { _id: 'ep', id: 'ep', name: '倒地 Prone', statuses: new Set(['prone']), flags: { fvttJsonGenerator: { conditionLifecycle: { version: 1, mode: 'gm' } } } };
    const act = { id: 'a1', name: 'Attack', effects: [{ _id: 'eg' }, { _id: 'ep' }] };
    const item = {
      system: { activities: new Map([['a1', act]]) },
      effects: new Map([['eg', effGrapple], ['ep', effProne]]),
    };
    expect(conditionEffectGroups(item, undefined).flatMap(g => g.effects.map(e => e.id))).toEqual(['eg', 'ep']);
    expect(conditionEffectGroups(item, undefined, new Set(['grappled'])).flatMap(g => g.effects.map(e => e.id))).toEqual(['ep']);
  });
});

describe('Forge combat regressions across chat and board changes', () => {
  function fixture() {
    const a = makeActor('a', 'A'), b = makeActor('b', 'B');
    const from = makeToken('a1',a,100,100).document, to = makeToken('b1',b,200,100).document;
    const hooks: Record<string,any> = {};
    const notices: string[] = [];
    const env: any = {
      game: {user:{isGM:true, targets:[]}, users:{activeGM:{isSelf:true}}, actors:[a,b], messages:[]},
      Hooks:{ on:(key:string, listener:any)=>{ hooks[key]=listener; } },
      ui:{notifications:{warn:(msg:string)=>notices.push(msg),info:(msg:string)=>notices.push(msg)}},
      canvas:{scene:{id:'s1',grid:{size:100,distance:5,type:1},tokens:[from,to]}},
    };
    const apply = (actor:any,event:'attack'|'save') => applyOneShotModifierAssist({
      environment:env, targetActor:actor, spec:{event,formula:'-1d4',nonStacking:true,expiry:'endOfTargetNextTurn',label:'一次'},
    });
    const grapple = () => applyGrappleAssist({environment:env,sourceActor:a,sourceToken:from,sourceItem:{id:'hand'},
      targetActor:b,targetToken:to,spec:{reachFt:5,singleHandLimit:true}});
    return {env,hooks,a,b,from,to,apply,grapple,notices};
  }
  const flush = () => new Promise(r => setTimeout(r, 5));
  test.each(['attack','save'] as const)('native %s consumes once, never on old card updates, empty rolls or pre-application messages',async type=>{
    const {env,hooks,a,apply} = fixture();
    installCombatAutomationRuntime(env);
    const message = {type, id:'real',speaker:{actor:a.id},rolls:[{total:18,dice:[{faces:20}]}]};
    await apply(a,type);
    hooks.updateChatMessage({...message,id:'old'},{whisper:['gm']});
    hooks.createChatMessage({...message,id:'empty',rolls:[]});
    hooks.createChatMessage({...message,id:'stale',timestamp:1});
    await flush();
    expect(a.effects).toHaveLength(1);
    const data = a.effects[0].flags['fvtt-json-forge'].combatEffect;
    data.remainingUses=2;
    hooks.createChatMessage(message);
    await flush();
    hooks[type==='attack'?'dnd5e.postRollAttack':'dnd5e.rollSavingThrow']([{total:18,dice:[{faces:20}],parent:message}],{subject:type==='attack'?{actor:a}:a});
    hooks.updateChatMessage(message,{rolls:message.rolls});
    await flush();
    expect(data.remainingUses).toBe(1);
    expect(a.effects).toHaveLength(1);
    hooks.createChatMessage({...message,id:'second'});
    await flush();
    expect(a.effects).toHaveLength(0);
  });
  test('Midi merged card consumes a new attack and each actual saver, never replays old dice on damage update or reload',async()=>{
    const {env,hooks,a,b,to,apply} = fixture();
    const attack = {total:15,dice:[{faces:20}],options:{'midi-qol':{rollType:'attack'}}};
    const save = {total:9,dice:[{faces:20}],options:{'midi-qol':{rollType:'save',targetUuid:to.uuid}}};
    const old = {id:'old',type:'usage',speaker:{actor:'a'},rolls:[attack]};
    env.game.messages.push(old);
    installCombatAutomationRuntime(env);
    await apply(a,'attack');await apply(a,'save');await apply(b,'save');
    hooks.updateChatMessage(old,{rolls:old.rolls});
    await flush();
    expect(a.effects).toHaveLength(2);
    for(const roll of [
      {...save,options:{...save.options,rollType:'check'}},
      {...save,options:{...save.options,rollType:'skill'}},
      {...save,total:99,dice:[]},
      {...save,total:-1,dice:[]},
    ]) {
      hooks.updateChatMessage({...old,id:'not-a-save-'+JSON.stringify(roll),rolls:[roll]},{rolls:[roll]});
      await flush();
      expect(b.effects).toHaveLength(1);
    }
    const card = {...old,id:'new',rolls:[attack,save]};
    hooks.updateChatMessage(card,{rolls:card.rolls});
    await flush();
    expect(a.effects).toHaveLength(1);
    expect(a.effects[0].flags['fvtt-json-forge'].combatEffect.event).toBe('save');
    expect(b.effects).toHaveLength(0);
    await apply(a,'attack');await apply(b,'save');
    hooks.updateChatMessage(card,{rolls:[attack,save,{total:10}]});
    await flush();
    expect(a.effects).toHaveLength(2);
    expect(b.effects).toHaveLength(1);
  });
  test.each(['若目标已被该生物擒抱，则本次攻击具有优势。','命中：如果目标被擒抱，则额外造成伤害。','目标下一次攻击命中后获得 5 点临时生命值。','目标下一次攻击伤害减少 1d6。','不能被推开 10 尺。'])('no executable rule for %s', value=>{
    expect(extractCombatRuleAssist({system:{description:{value}}})).toEqual({});
  });
  test('recognizes a real grapple result, English distance abbreviation and next save penalty',()=>{
    const rule=(value:string)=>extractCombatRuleAssist({system:{description:{value}}});
    expect(rule('若目标为大型或更小的生物，则目标被擒抱。').grapple?.maxTargetSize).toBe('lg');
    expect(rule('The target is pushed 10 ft. away.').forcedMovement?.distanceFt).toBe(10);
    expect(rule('目标在其下个回合结束前进行的下一次豁免检定减去 1d4。').oneShotModifier).toMatchObject({event:'save',formula:'-1d4'});
  });
  test('exact linked token determines reach, then either endpoint can break it',async()=>{
    const {env,hooks,a,b,from,to,grapple}=fixture();
    env.canvas.scene.tokens.unshift(makeToken('clone',a,1000,100).document);
    installCombatAutomationRuntime(env);
    await grapple();
    hooks.updateToken(to,{x:200});await flush();
    expect(b.effects).toHaveLength(1);
    await from.update({x:500});hooks.updateToken(from,{x:500});await flush();
    expect(b.effects).toHaveLength(0);
    await from.update({x:100});await grapple();
    await to.update({y:600});hooks.updateToken(to,{y:600});await flush();
    expect(b.effects).toHaveLength(0);
  });
  test('uses the V14 committed position while either document is still animated', async()=>{
    const {env,hooks,b,from,to,grapple}=fixture();
    installCombatAutomationRuntime(env);
    await grapple();
    // A requested move toward x=1100 was stopped at x=749 by a real wall.
    from._source={x:749,y:100};
    hooks.updateToken(from,{x:749});await flush();
    expect(b.effects).toHaveLength(0);
    from._source.x=100;
    await grapple();
    to._source={x:500,y:100};
    hooks.updateToken(to,{x:500});await flush();
    expect(b.effects).toHaveLength(0);
    // Do not break on stale distant coordinates when the committed pair is adjacent.
    to._source.x=200;to.x=500;
    await grapple();
    hooks.updateToken(to,{x:200});await flush();
    expect(b.effects).toHaveLength(1);
  });
  test('forced movement reports the constrained position rather than the planned endpoint',async()=>{
    const {env,from,to}=fixture();
    to.object={checkCollision(){return false}};
    to.update=async()=>{to._source={x:300,y:100}};
    const result=await applyForcedMovementAssist({sourceToken:from,targetToken:to,environment:env,spec:{direction:'push',distanceFt:10}});
    expect(result).toMatchObject({blocked:true,movedFt:5,destination:{x:300,y:100}});
  });

  test('a token stopped off-grid by a wall preserves its offset on the next push',async()=>{
    const {env,from,to}=fixture();
    from.x=600;to.x=749;
    to.object={checkCollision(){return false}};
    const result=await applyForcedMovementAssist({sourceToken:from,targetToken:to,environment:env,spec:{direction:'push',distanceFt:10}});
    expect(result).toMatchObject({blocked:false,movedFt:10,destination:{x:949,y:100}});
    expect(to.x).toBe(949);
  });

  test('failed collision and overlapping centers never move a token',async()=>{
    const {env,from,to}=fixture();
    const move=()=>applyForcedMovementAssist({sourceToken:from,targetToken:to,environment:env,spec:{direction:'push',distanceFt:10}});
    expect((await move()).reason).toBe('collision_unavailable');
    to.object={checkCollision(){throw Error('wall unavailable')}};
    expect((await move()).reason).toBe('collision_unavailable');
    expect(to.x).toBe(200);
    from.x=to.x;
    expect((await move()).reason).toBe('overlapping_centers');
  });
  test('initiative insertion does not advance the same combatant or emit a reminder',async()=>{
    const {env,hooks,a,notices}=fixture();
    installCombatAutomationRuntime(env);
    await applyRepeatSaveAssist({environment:env,targetActor:a,spec:{ability:'wis',dc:14,timing:'turnEnd'}});
    notices.length=0;
    env.game.users=[{isGM:true,id:'gm'}];
    env.ChatMessage={create:async({content}:any)=>notices.push(content)};
    const combat={id:'combat',previous:{round:1,turn:0,combatantId:'ca'},current:{round:1,turn:1,combatantId:'ca'},combatants:new Map([['ca',{actor:a}]])};
    hooks.updateCombat(combat,{turn:1});await flush();expect(notices).toEqual([]);
    combat.current.round=2;
    hooks.updateCombat(combat,{round:2});await flush();expect(notices.join('')).toContain('重复豁免');
  });
  test('only Forge items expose controls, and two targets never implicitly select the first',async()=>{
    const {env,a,b,from,to,notices}=fixture();
    const root=new JSDOM('<li></li>').window.document.querySelector('li')!;
    const item:any={id:'i',actor:a,system:{description:{value:'目标被擒抱。'}}};
    const message={getAssociatedItem:()=>item};
    renderCombatRuleAssist(message,root,env);
    expect(root.querySelector('button')).toBeNull();
    item.flags={fvttJsonGenerator:{manualRule:{version:1}}};
    renderCombatRuleAssist(message,root,env);
    env.game.user.targets=[to,from];
    root.querySelector('button')!.click();await flush();
    expect(notices.join('')).toContain('只指定一个');
    expect(b.effects).toHaveLength(0);
  });
});

test('flat attacks add the Forge die once to the live roll without duplicating normal bonuses', async () => {
  const actor=makeActor('def','Def');
  const hooks:any={};
  const environment={game:{user:{isGM:true}},Hooks:{on:(k:string,f:any)=>hooks[k]=f}};
  installCombatAutomationRuntime(environment);
  await applyOneShotModifierAssist({targetActor:actor,environment,spec:{event:'attack',formula:'-1d4',label:'test',expiry:'nextTurn',nonStacking:true}});
  const build=(flat:boolean)=>{
    const config={parts:['6']};
    hooks['dnd5e.postBuildAttackRollConfig']({subject:{actor,attack:{flat}}},config,0);
    return config.parts;
  };
  expect(build(true)).toEqual(['6','(-1d4)']);
  expect(build(false)).toEqual(['6']);
  actor.effects[0].disabled=true;
  expect(build(true)).toEqual(['6']);
});
test('do not turn penalties, conditional effects or unrelated durations into broad bonuses',()=>{
  const spec=(value:string)=>extractCombatRuleAssist({system:{description:{value},activation:{type:'reaction'}}});
  expect(spec('目标的下一次攻击检定获得 1d4 减值。').oneShotModifier?.formula).toBe('-1d4');
  expect(spec('The target must subtract 1d4 from the next attack roll it makes against the dragon.')).toEqual({});
  expect(spec('目标不会被擒抱。')).toEqual({});
  expect(spec('目标对该生物进行的下一次攻击检定减去 1d4。')).toEqual({});
  expect(spec('对本次攻击，AC 提高 3，直至其下回合开始不能移动。').reactionAcBonus?.scope).toBe('triggeringAttack');
  expect(spec('触发：当另一个生物命中它。反应：它对该次攻击的 AC 提高 3。').reactionAcBonus?.allyTarget).toBe(false);
  expect(spec('对本次攻击，AC 提高 3。直至其下回合开始，不能移动。').reactionAcBonus?.scope).toBe('triggeringAttack');
  expect(spec('当另一个生物以攻击命中自己时，自己对这次攻击的 AC 提高 3。').reactionAcBonus?.allyTarget).toBe(false);
  expect(computeForcedMoveDestination({source:{x:200,y:200},target:{x:400,y:400},direction:'push',distanceFt:10,gridSizePx:100,gridDistanceFt:5,sceneBounds:{x:0,y:0,width:500,height:1000}})).toEqual({x:400,y:400});
});

test('single attack review omits a different linked target and preserves the selected original AC', async()=>{
  const {selectDefenseAttack}=await import('../src/singleAttackDefense');
  const target={uuid:'Actor.hero',name:'Hero',system:{attributes:{ac:{value:16}}}};
  const card=(id:string, token:string, total:number)=>({id,type:'attack',system:{targets:[{actor:target.uuid,token}]},
    rolls:[{total,dice:[{faces:20}]}],timestamp:1000});
  const env={game:{messages:[card('wrong','Scene.s.Token.clone',20),card('right','Scene.s.Token.hero',19)]},
    foundry:{applications:{api:{DialogV2:{prompt:({content,ok}:any)=>{
      const doc=new JSDOM('<form>'+content+'</form>').window.document;
      expect(doc.querySelectorAll('option')).toHaveLength(2);
      const form=doc.querySelector('form')!;
      form.querySelector('select')!.value='0';
      return ok.callback(null,{form});
    }}}}}};
  expect(await selectDefenseAttack(env,target,5,'Scene.s.Token.hero')).toMatchObject({messageId:'right',total:19,baseAc:16});
});
