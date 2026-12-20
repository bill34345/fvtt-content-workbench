import { sha256 } from '@fvtt-json-generator/contracts/hash';
import type { SpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import { hashArtifact, type ForgeActorResponse, type ForgeItemResponse } from '@fvtt-json-generator/forge-gateway-protocol';
import { abilityLabels, damageLabels, escapeHtml, humanFormula, saveOutcome, templateSummary } from './itemPreview';
import type { ForgeItemGameLike } from './itemRuntime';
import { assertExactRuntime, assertGm, MODULE_ID } from './runtime';

type Candidate =
  | { kind: 'actor' | 'item'; response: ForgeActorResponse | ForgeItemResponse; iconPath?: string }
  | { kind: 'spell'; identifier: string; item: SpellArtifact['item'] };

interface WorldCard {
  id?: string;
  name?: string;
  type?: string;
  system?: { identifier?: string };
  flags?: Record<string, unknown>;
  toObject(): unknown;
  sheet?: { render(force: boolean): unknown };
}

/** A name collision is advisory. Only the original create path can authorize reuse. */
export async function checkDuplicate(game: ForgeItemGameLike, foundry: any, candidate: Candidate): Promise<boolean> {
  assertGm(game);
  assertExactRuntime(game);
  const collection = candidate.kind === 'actor' ? game.actors : game.items;
  if (!collection) return true;
  const { artifact, id, hash, sourceId } = previewIdentity(candidate);
  const cards: WorldCard[] = collection.contents ?? (collection.values ? [...collection.values()] : []);
  const byId = collection.get?.(id);
  const identity = (card: WorldCard) => card.flags?.[MODULE_ID] as
    { sourceId?: string; artifactHash?: string; spellArtifactHash?: string } | undefined;
  const claimed = cards.filter(card => card.id === id || (sourceId && identity(card)?.sourceId === sourceId));
  if (byId && !claimed.some(card => card.id === id)) claimed.push(byId);
  const first = claimed[0];
  if (claimed.length === 1 && first?.id === id) {
    const saved = identity(first);
    if (candidate.kind === 'spell' ? saved?.spellArtifactHash === hash
      : saved?.sourceId === sourceId && saved?.artifactHash === hash) return true;
  }
  const name = normalizeName(artifact.name);
  const matches = claimed.length ? claimed : cards.filter(card =>
    (name && normalizeName(card.name) === name)
    || (candidate.kind === 'spell' && card.type === 'spell' && card.system?.identifier === candidate.identifier));
  if (!matches.length) return true;

  const dialog = foundry?.applications?.api?.DialogV2;
  if (!dialog?.wait) throw new Error('发现可能重复的卡片，但当前无法打开对比窗口。请先在目录核对已有卡片。');
  const conflict = claimed.length > 0;
  const advice = conflict
    ? '当前标识已被占用，不能覆盖已有卡片。' + (candidate.kind === 'spell'
      ? '如需另存变体，请修改 identifier 后重新预览。' : '请核对已有卡片，另存变体需要独立的来源标识。')
    : '已有同名或同标识卡片。另存将保留原卡并创建一张新卡。';
  const rows = matches.map((card, index) => {
    const data = card.toObject() as Record<string, unknown>;
    return '<tr><td>已有 ' + (index + 1) + '</td><td>' + escapeHtml(card.name ?? '') + '</td><td>'
      + escapeHtml(cardSummary(data, candidate.kind)) + '</td></tr>';
  });
  const choice = await dialog.wait({
    window: { title: conflict ? '来源标识冲突' : '发现可能重复的卡片' },
    modal: true, rejectClose: false,
    content: '<p>' + advice + '</p><table><thead><tr><th>卡片</th><th>名称</th><th>关键配置</th></tr></thead>'
      + '<tbody><tr><td>本次</td><td>' + escapeHtml(String(artifact.name)) + '</td><td>'
      + escapeHtml(cardSummary(artifact, candidate.kind)) + '</td></tr>' + rows.join('') + '</tbody></table>'
      + (matches.length > 1 ? '<label>查看哪张已有卡片<select name="existingCard">'
        + matches.map((card, index) => `<option value="${index}">${index + 1} · ${escapeHtml(card.name ?? '')}</option>`).join('')
        + '</select></label>' : ''),
    buttons: [
      { action: 'edit', label: '返回编辑', default: true, callback: () => null },
      { action: 'open', label: '打开已有卡片', callback: (_event: Event, button: HTMLButtonElement) =>
        Number((button.form?.elements.namedItem('existingCard') as HTMLSelectElement | null)?.value ?? '0') },
      ...(!conflict ? [{ action: 'new', label: '另存为新卡', callback: () => 'new' }] : []),
    ],
  });
  assertGm(game);
  assertExactRuntime(game);
  if (typeof choice === 'number') {
    const sheet = matches[choice]?.sheet;
    if (!sheet?.render) throw new Error('无法打开所选卡片，请在目录中核对。');
    await sheet.render(true);
  }
  return !conflict && choice === 'new';
}

function previewIdentity(candidate: Candidate) {
  if (candidate.kind === 'spell') return {
    artifact: candidate.item, id: sha256('forge-spell:' + candidate.identifier).slice(0, 16),
    hash: sha256(JSON.stringify(candidate.item)), sourceId: undefined,
  };
  const { response, iconPath } = candidate;
  if (!('result' in response) || !('artifact' in response.result) || !response.result.artifact) {
    throw new Error('没有可核对的卡片预览。');
  }
  const { sourceIdentity: { sourceId }, artifact } = response.result;
  return { artifact, sourceId, id: hashArtifact({ sourceId }).slice(0, 16),
    hash: hashArtifact(iconPath === undefined ? artifact : { ...artifact, img: iconPath }) };
}

function normalizeName(value: unknown): string {
  return String(value ?? '').trim().replace(/\s+/gu, ' ').toLowerCase();
}

type BatchCard = { objectKind: 'actor' | 'item'; documentId: string; name: string };

export function batchDuplicateNotices(game: ForgeItemGameLike, batch: BatchCard[]): string[] {
  const key = (card: BatchCard) => card.objectKind + ':' + normalizeName(card.name);
  const counts = new Map<string, number>();
  for (const card of batch) counts.set(key(card), (counts.get(key(card)) ?? 0) + 1);
  return batch.map(card => {
    const notices: string[] = [];
    const collection = card.objectKind === 'actor' ? game.actors : game.items;
    const existing = collection?.contents ?? (collection?.values ? [...collection.values()] : []);
    const name = normalizeName(card.name);
    if (collection?.get?.(card.documentId) || existing.some(entry => entry.id === card.documentId)) {
      notices.push('世界已有相同标识，将核对后复用或报告冲突');
    }
    if (name && existing.some(entry => entry.id !== card.documentId && normalizeName(entry.name) === name)) {
      notices.push('世界已有其他同名卡片');
    }
    if (name && counts.get(key(card))! > 1) notices.push('本批还有同名卡片');
    return notices.join('；');
  });
}

function cardSummary(card: Record<string, any>, kind: Candidate['kind']): string {
  const system = card.system ?? {};
  if (kind === 'actor') {
    const attrs = system.attributes;
    return [`挑战等级 ${system.details?.cr ?? '—'}`, `生命值 ${attrs?.hp?.max ?? attrs?.hp?.value ?? '—'}`,
      `护甲等级 ${attrs?.ac?.override ?? attrs?.ac?.value ?? attrs?.ac?.flat ?? '—'}`, `${card.items?.length ?? 0} 项能力与物品`].join(' · ');
  }
  const details = kind === 'spell' ? [system.identifier, system.level === 0 ? '戏法' : `${system.level ?? '—'} 环`]
    : [system.type?.value || card.type, system.rarity, system.uses?.max ? `上限 ${system.uses.max} 次` : ''];
  const activities = Object.values<Record<string, any>>(system.activities ?? {});
  const mechanics = activities.flatMap(activity => {
    const parts = activity.damage?.parts ?? (activity.healing ? [activity.healing] : []);
    const rolls = parts.map((part: Record<string, any>) => {
      const dice = part.number ? `${part.number}d${part.denomination}` : '';
      const formula = part.custom?.enabled ? part.custom.formula : [dice, part.bonus].filter(Boolean).join(' + ');
      const types = labels(part.types, damageLabels);
      return [humanFormula(formula ?? ''), types, part.scaling?.number ? `成长 +${part.scaling.number}d${part.denomination}` : ''].filter(Boolean).join(' ');
    });
    const save = activity.save;
    const abilities = labels(save?.ability, abilityLabels);
    return [abilities && `${abilities}豁免${save.dc?.formula ? ' DC ' + save.dc.formula : ''}`,
      ...rolls, save && rolls.length ? saveOutcome(activity.damage) : '', templateSummary(activity.target)];
  });
  return [...details, templateSummary(system.target), `${activities.length} 个活动`, ...mechanics].filter(Boolean).join(' · ');
}

function labels(values: unknown, names: Record<string, string>): string {
  const list = values instanceof Set ? [...values] : Array.isArray(values) ? values : [values];
  return list.filter(value => typeof value === 'string').map(key => names[key] ?? key).join('/');
}
