import {
  crimsonRiteCostUpdate, HEMOCRAFT_DIE, RITE_COST, type CrimsonRiteCost,
} from '@fvtt-json-generator/blood-hunter-v14/crimson-rite-cost';

const MODULE = 'fvtt-blood-hunter-2024';
const RECEIPT = 'crimsonRitePayment';
const HISTORY = 'crimsonRitePayments';
type Doc = Record<string, any>;

function costFor(item: Doc | undefined): CrimsonRiteCost | undefined {
  return item?.flags?.[MODULE]?.[RITE_COST];
}

export function previewCrimsonRiteMigrations(actor: Doc) {
  return Array.from(actor.items.values() as Iterable<Doc>).flatMap(item => {
    const rite = crimsonRiteCostUpdate(item.toObject());
    if (!rite) return [];
    const { enchantId, lossId } = rite.cost;
    const update = {
      _id: item.id,
      [`system.activities.${enchantId}.midiProperties.triggeredActivityId`]: '',
      [`system.activities.${lossId}`]: { ...rite.loss, '-=damage': null },
      [`flags.${MODULE}.${RITE_COST}`]: rite.cost,
      ...(rite.onUseMacroName === undefined ? {} : { 'flags.midi-qol.onUseMacroName': rite.onUseMacroName }),
    };
    return [{ itemId: item.id as string, name: item.name as string, cost: rite.cost, update }];
  });
}

export async function migrateCrimsonRites(actor: Doc, itemIds: readonly string[], root: Doc = globalThis) {
  if (!root.game.user.isGM || !actor.isOwner) throw new Error('旧血仪更新需要能编辑此角色的 GM。');
  const updates = previewCrimsonRiteMigrations(actor).filter(row => itemIds.includes(row.itemId));
  if (updates.length !== itemIds.length) throw new Error('旧血仪已变化，请重新核对要更新的条目。');
  await actor.updateEmbeddedDocuments('Item', updates.map(row => row.update));
  for (const { itemId, cost } of updates) {
    const item = actor.items.get(itemId);
    const trigger = item.system.activities.get(cost.enchantId)?.midiProperties?.triggeredActivityId;
    if (costFor(item)?.enchantId !== cost.enchantId || item.system.activities.get(cost.lossId)?.type !== 'utility'
      || (trigger && trigger !== 'none')) {
      throw new Error(`旧血仪更新回读失败：${item?.name ?? itemId}`);
    }
  }
  return updates.map(({ itemId, name, cost }) => ({ itemId, name, cost }));
}

export async function adoptCrimsonRiteActivities(actor: Doc, itemId: string, sourceId: string, root: Doc = globalThis) {
  if (!root.game.user.isGM || !actor.isOwner) throw new Error('旧血仪更新需要能编辑此角色的 GM。');
  const item = actor.items.get(itemId);
  const source = await root.game.packs.get(`${MODULE}.features`)?.getDocument(sourceId);
  const cost = costFor(source);
  const legacyName = item?.name?.replace(/^猩红仪式[：:]\s*/, '').trim();
  if (!item || item.type !== 'feat' || item.system.activities.size || item.effects.size || !cost
      || ![source.name, source.name.split(' Rite of the ')[0]].includes(legacyName)) {
    throw new Error('仅可给同名且没有活动和效果的旧血仪补齐正式活动。');
  }
  const data = source.toObject();
  await item.update({
    'system.activities': data.system.activities,
    effects: data.effects,
    [`flags.${MODULE}.${RITE_COST}`]: cost,
    ...(data.flags[MODULE].automation ? { [`flags.${MODULE}.automation`]: data.flags[MODULE].automation } : {}),
  }, { keepEmbeddedIds: true });
  const refreshed = actor.items.get(itemId);
  const enchant = refreshed?.system.activities.get(cost.enchantId);
  if (enchant?.type !== 'enchant' || !enchant.effects.some((eff: Doc) => refreshed.effects.get(eff._id))
      || refreshed.system.activities.get(cost.lossId)?.type !== 'utility') {
    throw new Error('旧说明卡未能读回可用的血仪活动和附魔效果。');
  }
  return { itemId, name: refreshed.name, cost };
}

interface Receipt {
  card: string;
  actor: string;
  activity: string;
  roll: number;
  formula: string;
  before: number;
  after: number;
}

function history(actor: Doc): Receipt[] {
  return actor.getFlag(MODULE, HISTORY) ?? [];
}

function paid(actor: Doc, activity: Doc, message: Doc) {
  const receipt = message.getFlag(MODULE, RECEIPT) as Receipt | undefined;
  return [receipt, ...history(actor)].find(row => row && row.card === message.id
    && row.actor === actor.uuid && row.activity === activity.id);
}

function legacyLossCard(card: Doc | undefined) {
  const activity = card?.getAssociatedActivity?.();
  return activity && costFor(activity.item)?.lossId === activity.id;
}

export function registerCrimsonRiteCost(root: Doc, report: (error: unknown) => void) {
  const pending = new Map<string, Promise<void>>();
  root.Hooks.on('dnd5e.postUseActivity', (activity: Doc, _usage: unknown, { message }: Doc) => {
    const actor = activity.actor;
    if (activity.type !== 'enchant' || costFor(activity.item)?.enchantId !== activity.id
        || !message?.id || message.author?.id !== root.game.user.id || !actor?.isOwner
        || message.speaker?.actor !== actor.id || message.getAssociatedActivity?.()?.uuid !== activity.uuid) return;
    const task = (pending.get(actor.uuid) ?? Promise.resolve()).then(async () => {
      if (paid(actor, activity, message)) return;
      const roll = await new root.Roll(HEMOCRAFT_DIE, actor.getRollData()).evaluate();
      const before = actor.system.attributes.hp.value;
      if (!Number.isInteger(roll.total) || roll.total < 1 || !Number.isFinite(before)) {
        throw new Error('无法读取鲜血秘法骰或角色当前生命值。');
      }
      const receipt: Receipt = {
        card: message.id, actor: actor.uuid, activity: activity.id, roll: roll.total,
        formula: roll.formula, before, after: Math.max(0, before - roll.total),
      };
      await actor.update({
        'system.attributes.hp.value': receipt.after,
        [`flags.${MODULE}.${HISTORY}`]: [...history(actor).slice(-31), receipt],
      });
      await message.setFlag(MODULE, RECEIPT, receipt);
    }).catch(report);
    pending.set(actor.uuid, task);
    void task.finally(() => { if (pending.get(actor.uuid) === task) pending.delete(actor.uuid); });
  });
  root.Hooks.on('dnd5e.preUseActivity', (activity: Doc) => {
    if (costFor(activity.item)?.lossId === activity.id) {
      root.ui.notifications.warn('血仪失血由激活自动结算。');
      return false;
    }
  });
  root.Hooks.on('dnd5e.preApplyEnchantment', (_weapon: Doc, _effect: unknown, { activity, chatMessage }: Doc) => {
    if (activity?.type !== 'enchant' || costFor(activity.item)?.enchantId !== activity.id) return;
    if (!chatMessage?.id || !paid(activity.actor, activity, chatMessage)) {
      root.ui.notifications.warn('请在该次激活的聊天卡显示失血已结算后，再应用血仪附魔。');
      return false;
    }
  });
  root.Hooks.on('dnd5e.preApplyDamage', (_actor: Doc, _amount: number, _updates: Doc, options: Doc) => {
    const card = options?.originatingMessage ?? options?.origin
      ?? (options?.midi?.itemCardUuid && root.fromUuidSync(options.midi.itemCardUuid));
    if (!options?.midiUndo && legacyLossCard(card)) return false;
  });
  root.Hooks.on('renderChatMessageHTML', (message: Doc, html: HTMLElement) => {
    if (!message.isContentVisible) return;
    const receipt = message.getFlag(MODULE, RECEIPT) as Receipt | undefined;
    if (!receipt && !legacyLossCard(message)) return;
    if (html.querySelector('.blood-hunter-rite-payment')) return;
    // dnd5e fills .message-content after this Foundry hook, including Midi's tray.
    if (!receipt) {
      html.dataset.bloodHunterLegacyRiteLoss = 'true';
    }
    const line = root.document.createElement('p');
    line.className = 'blood-hunter-rite-payment';
    line.textContent = receipt
      ? `血仪失血已结算 · ${receipt.formula} = ${receipt.roll} · HP ${receipt.before} → ${receipt.after}`
      : '旧版失血卡仅供查阅。血仪失血由激活结算。';
    html.append(line);
  });
}
