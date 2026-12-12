import type { GearDraft } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { assertExactRuntime, assertGm } from './runtime';

type LinkKind = 'spell' | 'actor';
type GearLink = { uuid: string; name: string; level?: number };
type OptionRow = { uuid: string; label: string };

export async function pickGearLink(game: any, foundry: any, kind: LinkKind): Promise<GearLink | undefined> {
  assertGm(game);
  assertExactRuntime(game);
  const dialog = foundry?.applications?.api?.DialogV2;
  if (!dialog?.wait) throw new Error('当前无法打开链接选择窗口。');
  const uuid = await dialog.wait({
    window: { title: kind === 'spell' ? '选择关联法术' : '选择召唤用 NPC' },
    position: { width: 620 }, modal: true, rejectClose: false,
    content: '<label>来源<select name="source"><option value="world">当前世界</option>'
      + '<option value="all">世界和全部可读合集</option></select></label>'
      + '<label>搜索名称或粘贴完整 UUID<input name="query" type="search" autocomplete="off"></label>'
      + '<label>选择一项<select name="links" size="8" style="height:12rem;width:100%"></select></label>'
      + '<p data-link-status role="status" style="overflow-wrap:anywhere"></p>',
    render: (_event: unknown, app: any) => mountPicker(app.element, game, kind),
    buttons: [
      { action: 'choose', label: '使用此链接', disabled: true, default: true,
        callback: (_event: Event, button: HTMLButtonElement) => button.dataset.uuid ?? false },
      { action: 'cancel', label: '取消', callback: () => false },
    ],
  });
  if (typeof uuid !== 'string' || !uuid) return undefined;
  return (await resolveLink(game, kind, uuid)).link;
}

export async function verifyGearLinks(game: any, _foundry: any, draft: GearDraft): Promise<string[]> {
  assertGm(game);
  assertExactRuntime(game);
  const labels: string[] = [];
  for (const activity of draft.activities) {
    if (activity.type !== 'cast' && activity.type !== 'summon') continue;
    const cast = activity.type === 'cast';
    const uuid = cast ? activity.spellUuid : activity.actorUuid;
    if (!uuid) throw new Error('请为“' + activity.name + '”选择' + (cast ? '法术。' : '召唤用 NPC。'));
    const { link, label } = await resolveLink(game, cast ? 'spell' : 'actor', uuid);
    const level = activity.level;
    if (cast && level !== undefined && (!validLevel(level) || level < link.level! || (link.level === 0 && level !== 0))) {
      throw new Error('“' + activity.name + '”的施法环阶与' + link.name + '不符。戏法只能用 0，其他法术不可低于原环阶。');
    }
    labels.push(activity.name + ' → ' + label);
  }
  return labels;
}

function validLevel(level: unknown): level is number {
  return typeof level === 'number' && Number.isInteger(level) && level >= 0 && level <= 9;
}

function parseLink(kind: LinkKind, uuid: string) {
  const match = /^(?:Compendium\.([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)\.)?(Item|Actor)\.([A-Za-z0-9]{16})$/u.exec(uuid);
  if (!match || match[2] !== (kind === 'spell' ? 'Item' : 'Actor')) return undefined;
  return { packId: match[1], id: match[3]!, documentName: match[2] };
}

function readable(document: any, user: any): boolean {
  if (!document || document.visible === false) return false;
  return typeof document.testUserPermission === 'function'
    ? document.testUserPermission(user, 'OBSERVER') === true : document.visible === true;
}

function describe(doc: any, pack?: any): string {
  const source = doc.system?.source;
  const level = doc.system?.level;
  const version = source?.rules ? String(source.rules) : '版本未标明';
  return [doc.name, doc.type === 'spell' ? validLevel(level) ? level ? level + ' 环' : '戏法' : '环阶未标明' : 'NPC',
    version, source?.book, pack ? (pack.title || pack.collection) : '当前世界'].filter(Boolean).join(' · ');
}

async function resolveLink(game: any, kind: LinkKind, uuid: string): Promise<{ link: GearLink; label: string }> {
  assertGm(game);
  assertExactRuntime(game);
  const identity = parseLink(kind, uuid);
  if (!identity) throw new Error('仅支持世界或合集中的' + (kind === 'spell' ? '法术' : 'NPC') + '完整 UUID。');
  const { packId, id, documentName } = identity;
  const pack = packId ? game.packs?.get(packId) : undefined;
  if (packId && (pack?.documentName !== documentName || pack.collection !== packId || !readable(pack, game.user))) {
    throw new Error('当前合集不可读，或合集类型与选择不符。');
  }
  const collection = kind === 'spell' ? game.items : game.actors;
  // Never fetchExisting: using the summon itself may create an Actor in the world.
  const doc = pack ? await pack.getDocument(id) : collection?.get(id);
  assertGm(game);
  assertExactRuntime(game);
  if (pack && (game.packs.get(packId) !== pack || !readable(pack, game.user))) throw new Error('合集已更改，请重新选择。');
  if (!doc || doc.uuid !== uuid || doc.id !== id || doc.parent || !readable(doc, game.user) || doc.type !== (kind === 'spell' ? 'spell' : 'npc')) {
    throw new Error('找不到可读取的' + (kind === 'spell' ? '法术' : '召唤用 NPC') + '，请核对链接或重新选择。');
  }
  const link: GearLink = { uuid, name: doc.name };
  if (kind === 'spell') {
    if (!validLevel(doc.system?.level)) throw new Error('关联法术的环阶无效，请重新选择。');
    link.level = doc.system.level;
  }
  const updated = doc._stats?.modifiedTime;
  return { link, label: describe(doc, pack) + ' · ' + uuid + (updated ? ' · 修订 ' + updated : '') };
}

function mountPicker(root: HTMLElement, game: any, kind: LinkKind): void {
  const source = root.querySelector<HTMLSelectElement>('[name=source]')!;
  const query = root.querySelector<HTMLInputElement>('[name=query]')!;
  const rows = root.querySelector<HTMLSelectElement>('[name=links]')!;
  const choose = root.querySelector<HTMLButtonElement>('[data-action=choose]')!;
  const status = root.querySelector<HTMLElement>('[data-link-status]')!;
  const type = kind === 'spell' ? 'spell' : 'npc';
  const documentName = kind === 'spell' ? 'Item' : 'Actor';
  const world = kind === 'spell' ? game.items : game.actors;
  const packs = Array.from<any>(game.packs?.values() ?? []).filter(pack =>
    pack.documentName === documentName && readable(pack, game.user));
  function option(label: string, value: string) {
    const node = root.ownerDocument.createElement('option');
    node.value = value;
    node.textContent = label;
    return node;
  }
  for (const pack of packs) source.append(option((pack.title || pack.collection) + ' · ' + pack.collection, pack.collection));
  let entries: OptionRow[] = [];
  let loadId = 0;
  let notice = '';
  const select = (uuid: string) => {
    choose.disabled = !uuid;
    choose.dataset.uuid = uuid;
    status.textContent = uuid || notice;
  };
  const filter = () => {
    const raw = query.value.trim();
    const exact = parseLink(kind, raw);
    const term = raw.toLowerCase();
    const matching = entries.filter(entry => !term || entry.label.toLowerCase().includes(term) || entry.uuid.toLowerCase().includes(term));
    rows.replaceChildren(...matching.slice(0, 100).map(row => option(row.label + ' · ' + row.uuid, row.uuid)));
    rows.selectedIndex = -1;
    select(exact ? raw : '');
    if (!exact) status.textContent = [notice, matching.length > 100 ? '仅列出前 100 项，请继续输入关键词。'
      : matching.length ? '请明确选择一项。' : '没有匹配项，可切换来源或输入完整 UUID。'].filter(Boolean).join(' ');
  };
  const update = async () => {
    const request = ++loadId;
    const requested = packs.filter(pack => source.value === 'all' || source.value === pack.collection);
    entries = [];
    if (source.value === 'world' || source.value === 'all') {
      for (const doc of world?.values() ?? []) {
        if (doc.type === type && readable(doc, game.user)) entries.push({ uuid: doc.uuid, label: describe(doc) });
      }
    }
    notice = requested.length ? '正在读取合集…' : '';
    filter();
    const failed: string[] = [];
    for (const pack of requested) {
      try {
        // dnd5e may already index system.source. Requesting its children again conflicts on Core 14.
        const fields = ['system.source.rules', 'system.source.book', ...(kind === 'spell' ? ['system.level'] : [])]
          .filter(field => !Array.from<string>(pack.indexFields ?? []).some(parent => field.startsWith(parent + '.')));
        const index = await pack.getIndex({ fields });
        if (request !== loadId || !root.isConnected) return;
        if (!readable(pack, game.user)) throw new Error('合集不可读');
        for (const entry of index.contents ?? index.values()) {
          if (entry.type !== type) continue;
          const uuid = entry.uuid ?? pack.getUuid(entry._id);
          if (parseLink(kind, uuid)?.packId === pack.collection) entries.push({ uuid, label: describe(entry, pack) });
        }
      } catch {
        if (request !== loadId || !root.isConnected) return;
        failed.push(pack.title || pack.collection);
      }
    }
    if (!requested.length) return;
    notice = failed.length ? '未能读取合集：' + failed.join('、') + '。' : '';
    const selected = rows.value;
    filter();
    if (selected) {
      rows.value = selected;
      select(rows.value);
    }
  };
  query.oninput = filter;
  rows.onchange = () => select(rows.value);
  source.onchange = () => void update();
  void update();
}
