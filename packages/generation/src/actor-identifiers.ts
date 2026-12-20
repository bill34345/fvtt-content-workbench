import { createStableDocumentId } from './stableId';

// Source-derived: keep the English name stable across bilingual display changes.
// Names with no Latin letters get a deterministic identifier instead of an empty slug.
function sourceIdentifier(name: string | undefined | null, kind: string): string {
  const normalized = String(name ?? '');
  const slug = normalized.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return /[a-z]/.test(slug) ? slug : kind + '-' + createStableDocumentId(normalized);
}

export function assignNpcIdentifiers(actor: any): void {
  actor.system.identifier = sourceIdentifier(actor.name, 'npc');
  // Schema-derived: dnd5e 6 NPCData uses these identifiers for resource
  // and section handling. A translated title alone must not opt into them.
  const taken = new Set(['legendary-resistance', 'legendary-actions', 'mythic-actions']);
  for (const item of actor.items) {
    if (item.system?.identifier) taken.add(item.system.identifier);
  }
  for (const item of actor.items) {
    if (!item.system || item.system.identifier || !item.name) continue;
    const base = sourceIdentifier(item.name, 'item');
    let identifier = base;
    for (let index = 2; taken.has(identifier); index++) identifier = base + '-' + index;
    item.system.identifier = identifier;
    taken.add(identifier);
  }
}
