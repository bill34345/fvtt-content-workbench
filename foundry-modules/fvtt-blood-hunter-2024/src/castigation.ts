import { MODULE_ID } from './runtime.ts';

type Document = Record<string, any>;
type Root = Record<string, any>;
const BRAND_CANONICAL_ID = '9598fd8a1cb033a0';
const IMPROVED_CANONICAL_ID = 'e53157e30a1c45a2';
const RETALIATION = 'castigationRetaliation';
const applying = new WeakSet<object>();
const values = (collection: any): Document[] => Array.from(collection?.contents ?? collection?.values?.() ?? collection ?? []);
const flags = (document: Document): Document => document.flags?.[MODULE_ID] ?? {};

export function isCastigationItem(item: Document): boolean {
  return item.flags?.fvttJsonGenerator?.bloodHunter2024?.canonicalId === BRAND_CANONICAL_ID;
}

export function hasCastigationTemplate(item: Document): boolean {
  const effect = values(item.effects).find(entry => flags(entry).castigationBrand);
  return Boolean(effect && values(item.system.activities).some(activity => values(activity.effects).some(reference => reference._id === effect.id)));
}

export async function adaptCastigationItem(item: Document, root: Root = globalThis): Promise<Document> {
  const canonical = await root.fromUuid(`Compendium.${MODULE_ID}.features.Item.${BRAND_CANONICAL_ID}`);
  const template = values(canonical.effects).find(effect => flags(effect).castigationBrand)!;
  const sourceActivity = values(canonical.system.activities).find(activity => values(activity.effects).some(reference => reference._id === template.id))!;
  const activity = values(item.system.activities).find(entry => entry.id === sourceActivity.id)!;
  await item.update({
    effects: [...values(item.effects).map(effect => effect.toObject()), template.toObject()],
    [`system.activities.${activity.id}.effects`]: sourceActivity.effects.map((reference: Document) => reference.toObject?.() ?? { ...reference }),
    [`system.activities.${activity.id}.activation.condition`]: sourceActivity.activation.condition,
    [`system.activities.${activity.id}.description.chatFlavor`]: sourceActivity.description.chatFlavor,
  });
  return item.system.activities.get(activity.id);
}

export function prepareCastigationEffect(effect: Document, root: Root = globalThis): void {
  if (!flags(effect).castigationBrand || effect.parent?.documentName !== 'Actor') return;
  const caster = sourceActor(effect, root);
  if (!caster) return;
  const token = caster.getActiveTokens(false, true).find((entry: Document) => entry.parent.id === root.canvas.scene.id);
  effect.updateSource({
    [`flags.${MODULE_ID}.brandCasterUuid`]: caster.uuid,
    [`flags.${MODULE_ID}.brandCasterTokenUuid`]: token?.uuid ?? null,
  });
}

export async function bindCastigationEffect(effect: Document, root: Root = globalThis): Promise<void> {
  if (!flags(effect).castigationBrand || effect.parent?.documentName !== 'Actor') return;
  const caster = sourceActor(effect, root);
  if (!caster) return;
  const previous = caster.getFlag(MODULE_ID, 'castigationTarget');
  if (previous?.effectUuid && previous.effectUuid !== effect.uuid) {
    const oldEffect = root.fromUuidSync(previous.effectUuid, { strict: false });
    if (oldEffect && flags(oldEffect).brandCasterUuid === caster.uuid) await oldEffect.delete();
  }
  await caster.setFlag(MODULE_ID, 'castigationTarget', { effectUuid: effect.uuid, actorUuid: effect.parent.uuid });
}

export async function unbindCastigationEffect(effect: Document, root: Root = globalThis): Promise<void> {
  if (!flags(effect).castigationBrand || effect.parent?.documentName !== 'Actor') return;
  const caster = sourceActor(effect, root);
  if (!caster) return;
  if (caster.getFlag(MODULE_ID, 'castigationTarget')?.effectUuid === effect.uuid) await caster.unsetFlag(MODULE_ID, 'castigationTarget');
}

export async function retaliateCastigation(victim: Document, amount: number, options: Document, root: Root = globalThis): Promise<void> {
  const cardUuid = options.midi?.itemCardUuid;
  const origin = options.origin ?? options.originatingMessage ?? (cardUuid ? root.fromUuidSync(cardUuid, { strict: false }) : undefined);
  const activity = origin?.getAssociatedActivity?.();
  const attacker = activity?.actor ?? activity?.item?.actor;
  if (!(amount > 0) || !attacker || origin.getFlag?.(MODULE_ID, RETALIATION)) return;
  const brands = values(attacker.effects).filter(effect => flags(effect).castigationBrand && !effect.disabled && effect.active !== false && !effect.duration?.expired);
  if (!brands.length) return;
  const sourceToken = damageSourceToken(origin, attacker, root);
  if (!sourceToken) return;
  const targetUuid = options.midi?.targetUuid;
  const victimToken = (targetUuid ? root.fromUuidSync(targetUuid, { strict: false }) : undefined) ?? victim.getActiveTokens(false, true).find((token: Document) => token.parent.id === sourceToken.parent.id);
  for (const brand of brands) {
    const caster = sourceActor(brand, root);
    if (!caster) continue;
    const improved = values(caster.items).some(item => item.type === 'feat' && (
      item.flags?.fvttJsonGenerator?.bloodHunter2024?.canonicalId === IMPROVED_CANONICAL_ID
      || item.system?.identifier === 'improved-brand-of-castigation'
    ));
    if (!protectsVictim(brand, caster, victim, victimToken, sourceToken, improved ? 30 : 10, root)) continue;
    const total = Math.max(1, caster.system.abilities.int.mod) * (improved ? 2 : 1);
    const roll = await root.cat.utils.rollUtils.damageRoll(String(total), caster, { type: 'psychic', isCritical: false, flavor: '惩戒烙印：心灵反噬 Brand of Castigation' });
    const record = {
      casterUuid: caster.uuid, brandedActorUuid: attacker.uuid, victimUuid: victim.uuid,
      originUuid: origin.uuid, effectUuid: brand.uuid, targetUuid: sourceToken.uuid,
      amount: roll.total, type: 'psychic', status: 'pending',
    };
    await roll.toMessage({
      type: 'generic', speaker: root.ChatMessage.implementation.getSpeaker({ actor: caster }), whisper: origin.whisper ?? [],
      flavor: `惩戒烙印：心灵反噬 — ${root.foundry.utils.escapeHTML(attacker.name)}伤害${root.foundry.utils.escapeHTML(victim.name)}；建议 ${roll.total} 点心灵伤害`,
      flags: { [MODULE_ID]: { [RETALIATION]: record } },
    });
  }
}

export async function applyCastigationRetaliation(message: Document, amount: number, root: Root = globalThis): Promise<void> {
  const record = message.getFlag(MODULE_ID, RETALIATION);
  if (!root.game.user.isActiveGM || !message.author?.isGM || !message.isContentVisible
      || record?.status !== 'pending' || applying.has(message)) return;
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('请输入大于或等于 0 的整数。');
  const target = root.fromUuidSync(record.targetUuid, { strict: false });
  if (!target?.object || target.parent !== root.canvas.scene || target.actor?.uuid !== record.brandedActorUuid) {
    throw new Error('请在反噬目标所在场景应用伤害。');
  }
  applying.add(message);
  try {
    const hpBefore = health(target.actor);
    await message.setFlag(MODULE_ID, RETALIATION, { ...record, status: 'applying', amount });
    const applicationCards = amount ? await root.MidiQOL.applyTokenDamage(
      [{ damage: amount, type: 'psychic' }], amount, new Set([target.object]), null, new Set(),
      { forceApply: true, updateOptions: { awaitDamageApplication: true } },
    ) : [];
    const hpAfter = health(target.actor);
    await message.setFlag(MODULE_ID, RETALIATION, {
      ...record, status: 'complete', amount, hpBefore, hpAfter, applicationCards,
    });
  } finally {
    // A failed or uncertain HP update leaves the card locked for GM review.
    applying.delete(message);
  }
}

function renderRetaliation(message: Document, html: HTMLElement, root: Root, report: (error: unknown) => void): void {
  const record = message.getFlag(MODULE_ID, RETALIATION);
  const body = html.querySelector('.message-content');
  if (!record?.status || !message.author?.isGM || !message.isContentVisible || !body) return;
  const controls = document.createElement('div');
  controls.className = 'dnd5e2 card-buttons';
  body.append(controls);
  if (record.status === 'complete') {
    const actual = record.hpBefore.value + record.hpBefore.temp - record.hpAfter.value - record.hpAfter.temp;
    controls.textContent = '已结算 · 实际扣除 ' + actual + ' 点 HP（含临时 HP）';
    return;
  }
  if (record.status === 'applying') {
    controls.textContent = '已提交应用，请核对目标生命值。';
    return;
  }
  if (!root.game.user.isActiveGM) return;
  const field = document.createElement('input');
  field.type = 'number';
  field.min = '0';
  field.step = '1';
  field.value = String(record.amount);
  field.setAttribute('aria-label', '惩戒烙印心灵反噬点数');
  const apply = document.createElement('button');
  apply.type = 'button';
  apply.textContent = '应用反噬伤害';
  apply.addEventListener('click', async () => {
    apply.disabled = true;
    try {
      await applyCastigationRetaliation(message, field.valueAsNumber, root);
    } catch (error) {
      root.ui.notifications.error(error instanceof Error ? error.message : String(error));
      report(error);
    } finally {
      apply.disabled = message.getFlag(MODULE_ID, RETALIATION)?.status !== 'pending';
    }
  });
  const entry = document.createElement('div');
  entry.className = 'split-button';
  field.classList.add('split-control');
  apply.classList.add('split-control');
  entry.append(field, apply);
  controls.append(entry);
}

function health(actor: Document): Document {
  const hp = actor.system.attributes.hp;
  return { value: hp.value, temp: hp.temp ?? 0 };
}

function sourceActor(effect: Document, root: Root): Document | undefined {
  if (flags(effect).brandCasterUuid) return root.fromUuidSync(flags(effect).brandCasterUuid, { strict: false });
  const source = effect.getSourceActor?.();
  if (source) return source;
  const origin = effect.origin ? root.fromUuidSync(effect.origin, { strict: false }) : undefined;
  return origin?.actor ?? origin?.parent?.actor;
}

function damageSourceToken(origin: Document, actor: Document, root: Root): Document | undefined {
  const { scene, token } = origin.speaker ?? {};
  const document = scene && token ? root.fromUuidSync(`Scene.${scene}.Token.${token}`, { strict: false }) : undefined;
  return document?.actor?.uuid === actor.uuid ? document : actor.getActiveTokens(false, true).find((entry: Document) => entry.parent.id === root.canvas.scene.id);
}

function protectsVictim(brand: Document, caster: Document, victim: Document, victimToken: Document | undefined, sourceToken: Document, range: number, root: Root): boolean {
  if (victim.uuid === caster.uuid) return true;
  const casterUuid = flags(brand).brandCasterTokenUuid;
  const casterToken = (casterUuid ? root.fromUuidSync(casterUuid, { strict: false }) : undefined) ?? caster.getActiveTokens(false, true).find((entry: Document) => entry.parent.id === sourceToken.parent.id);
  if (!casterToken || !victimToken || casterToken.parent.id !== victimToken.parent.id) return false;
  const distance = root.cat.utils.tokenUtils.getDistance(casterToken, victimToken);
  return distance >= 0 && distance <= range && root.cat.utils.tokenUtils.canSee(casterToken, victimToken);
}

export function registerCastigationAutomation(root: Root, report: (error: unknown) => void): void {
  root.Hooks.on('dnd5e.preUseActivity', (activity: Document, ...config: any[]) => {
    if (!isCastigationItem(activity.item) || hasCastigationTemplate(activity.item)) return;
    const owned = activity.actor.items.get(activity.item.id);
    void adaptCastigationItem(owned, root).then(updated => updated.use(...config)).catch(report);
    return false;
  });
  root.Hooks.on('preCreateActiveEffect', (effect: Document) => prepareCastigationEffect(effect, root));
  root.Hooks.on('createActiveEffect', (effect: Document, _options: Document, userId: string) => {
    if (userId === root.game.user.id) void bindCastigationEffect(effect, root).catch(report);
  });
  root.Hooks.on('deleteActiveEffect', (effect: Document, _options: Document, userId: string) => {
    if (userId === root.game.user.id) void unbindCastigationEffect(effect, root).catch(report);
  });
  root.Hooks.on('dnd5e.renderChatMessage', (message: Document, html: HTMLElement) => renderRetaliation(message, html, root, report));
  root.Hooks.once('catReady', () => {
    if (typeof root.MidiQOL?.applyTokenDamage !== 'function' || typeof root.cat?.utils?.rollUtils?.damageRoll !== 'function' || typeof root.cat?.utils?.tokenUtils?.canSee !== 'function') return report(new Error('惩戒烙印反噬需要已启用 CAT 与 Midi-QOL 的公开伤害和视距接口。'));
    root.Hooks.on('dnd5e.applyDamage', (victim: Document, amount: number, options: Document) => {
      if (root.game.user.isActiveGM) void retaliateCastigation(victim, amount, options, root).catch(report);
    });
  });
}
