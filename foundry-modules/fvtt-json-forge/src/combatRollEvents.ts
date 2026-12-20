type Event = 'attack' | 'save';
type Consume = (actor: any, event: Event, time?: number) => void;

export function completedRoll(roll: any): boolean {
  // Midi represents a friendly automatic pass/fail as a constant BasicRoll.
  return roll?.isEvaluated !== false && Number.isFinite(roll?.total)
    && Array.isArray(roll.dice) && roll.dice.some((die: any) => die.faces === 20);
}

export function attackRolls(message: any): any[] {
  return Array.from<any>(message?.rolls ?? []).filter(r => completedRoll(r)
    && (r.options?.['midi-qol']?.rollType ?? message?.type) === 'attack');
}

/** Native rolls own their message. Midi 14.7 can instead append rolls to one usage
 * card, including separate saves by different target tokens. Never infer a roll
 * from card type, an attack total flag, or an unrelated document update. */
export function observeCombatRolls(env: any, speaker: (message: any) => any, consume: Consume): void {
  const seen = new Map<string, Set<string>>();
  // dnd5e 6.1.2 getAttackData skips all actor bonuses on flat attacks.
  // Only add Forge's live one-shots here. Normal attacks already have them.
  env.Hooks.on('dnd5e.postBuildAttackRollConfig', (process: any, config: any, index: number) => {
    if (index !== 0 || !process?.subject?.attack?.flat) return;
    const effects = process.subject.actor?.effects;
    for (const effect of effects?.values?.() ?? []) {
      const data = effect.flags?.['fvtt-json-forge']?.combatEffect;
      if (!data || data.version !== 1 || data.kind !== 'one-shot' || data.event !== 'attack'
        || effect.disabled || effect.isSuppressed || !/^[+-]?(?:\d+d\d+|\d+)$/i.test(data.formula)) continue;
      config.parts ??= [];
      config.parts.push('(' + data.formula + ')');
    }
  });
  const byToken = (uuid: string) => {
    const match = /^Scene\.([^.]+)\.Token\.([^.]+)$/u.exec(uuid);
    if (!match) return;
    const scene = env.canvas?.scene?.id === match[1] ? env.canvas.scene : env.game?.scenes?.get?.(match[1]);
    return scene?.tokens?.get?.(match[2])?.actor
      ?? Array.from<any>(scene?.tokens?.values?.() ?? []).find(t => t.uuid === uuid)?.actor;
  };
  function record(cardId: string, actor: any, event: Event, ordinal: number, time?: number, seed = false) {
    if (!actor || !cardId) return;
    const key = [event, actor.uuid || actor.id, ordinal].join(':');
    let keys = seen.get(cardId);
    if (!keys) seen.set(cardId, keys = new Set());
    if (keys.has(key)) return;
    keys.add(key);
    if (!seed) consume(actor, event, time);
  }
  function read(message: any, updating = false, seed = false) {
    const native = message?.type === 'attack' || message?.type === 'save';
    // An edit to an already published native result is never a new test.
    if (updating && native) return;
    for (const roll of message?.rolls ?? []) {
      if (!completedRoll(roll)) continue;
      const midi = roll.options?.['midi-qol'];
      const event = midi?.rollType ?? message.type;
      if (event !== 'attack' && event !== 'save') continue;
      if (!native && !midi?.rollType) continue;
      // Midi stores checks alongside saves. The original system roll type
      // and the associated check activity are more specific than that label.
      if (event === 'save' && (['skill','check','tool','ability','toolCheck','abilityCheck'].includes(roll.options?.rollType)
        || ['skill','check','tool'].includes(message.type)
        || (!native && message.getAssociatedActivity?.()?.type === 'check'))) continue;
      const actor = event === 'save' && midi?.targetUuid ? byToken(midi.targetUuid)
        : event === 'save' && !native ? undefined : speaker(message);
      const origin = roll.options?.originatingMessage;
      const id = native && midi && origin ? origin : message.id;
      const ordinal = event === 'attack' ? message.system?.midi?.attackRollCount ?? 1 : 1;
      record(id, actor, event, ordinal, updating ? undefined : message.timestamp, seed);
    }
  }
  // Seed existing cards so later damage, visibility changes and hydration cannot
  // replay an attack or save after a browser reload.
  for (const message of env.game?.messages?.values?.() ?? []) read(message, false, true);
  env.Hooks.on('createChatMessage', (message: any) => read(message));
  env.Hooks.on('updateChatMessage', (message: any, changes: any) => {
    if (Object.hasOwn(changes ?? {}, 'rolls')) read(message, true);
  });
  env.Hooks.on('deleteChatMessage', (message: any) => seen.delete(message.id));
  function local(rolls: any[], actor: any, event: Event) {
    const roll = rolls?.find(completedRoll);
    if (!roll || !actor) return;
    // Published rolls are consumed only by the message listener. Midi rolls
    // without a parent are copied to the usage card after this hook returns.
    if (roll.parent?.id || env.game?.modules?.get?.('midi-qol')?.active) return;
    consume(actor, event);
  }
  env.Hooks.on('dnd5e.postRollAttack', (rolls: any[], data: any) => local(rolls, data?.subject?.actor, 'attack'));
  env.Hooks.on('dnd5e.rollSavingThrow', (rolls: any[], data: any) => local(rolls, data?.subject, 'save'));
}
