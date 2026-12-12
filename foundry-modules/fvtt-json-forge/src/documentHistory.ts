import type { ForgeSourceLibrarySourceV1 as Source } from '@fvtt-json-generator/forge-browser-runtime/source-library';
import { CREATURE_BLUEPRINT_COMMENT_PREFIX } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';

export function isBlueprintSource(source: Source): boolean {
  return source.mode === 'plaintext-actor' && source.rawSource.split(/\r?\n/u, 4)
    .some(line => line.startsWith(CREATURE_BLUEPRINT_COMMENT_PREFIX));
}

export function documentKindLabel(source: Source): string {
  if (source.mode === 'spell') return source.rawSource ? '法术' : '法术原文草稿';
  if (isBlueprintSource(source)) return '生物蓝图';
  if (source.mode === 'structured-actor') return '生物 · 标准资料';
  if (source.mode === 'structured-item') return '物品 · 标准资料';
  return source.objectKind === 'item' ? '物品' : '生物';
}

// Match only explicit frontmatter identities. Same-name homebrew variants can be unrelated.
function versionKey(source: Source): string | undefined {
  const header = /^(?:\uFEFF)?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/mu.exec(source.rawSource);
  if (!header || header.index !== 0) return;
  if (source.mode === 'spell') {
    return /^identifier:[ \t]*["']?([a-z0-9-]+)["']?[ \t]*(?:#.*)?\r?$/mu.exec(header[1]!)?.[1];
  }
  if (source.mode === 'structured-actor' || source.mode === 'structured-item' || isBlueprintSource(source)) {
    return /^forge-source-id:[ \t]*([\w:-]+)[ \t]*\r?$/mu.exec(header[1]!)?.[1];
  }
}

export function renderDocumentHistory(root: HTMLElement, source: Source, sources: readonly Source[], select: (id: string) => void) {
  const host = root.querySelector<HTMLElement>('[data-library-document-history]');
  if (!host) return;
  host.replaceChildren();
  const doc = root.ownerDocument;
  const key = versionKey(source);
  if (key) {
    const versions = sources.filter(entry => entry.mode === source.mode && versionKey(entry) === key)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    if (versions.length > 1) {
      const label = doc.createElement('label');
      label.textContent = '已保存版本';
      const picker = doc.createElement('select');
      picker.dataset.documentVersions = '';
      versions.forEach((entry, index) => {
        const option = doc.createElement('option');
        option.value = entry.id;
        option.textContent = `第 ${versions.length - index} 份 · ${new Date(entry.updatedAt).toLocaleString('zh-CN')} · ${entry.sourceLabel}`;
        option.selected = entry.id === source.id;
        picker.append(option);
      });
      picker.onchange = () => select(picker.value);
      label.append(picker);
      host.append(label);
    }
  }
  if (source.rawSource && (key || source.mode === 'spell')) {
    const detail = doc.createElement('details');
    const summary = doc.createElement('summary');
    summary.textContent = '查看完整结构化资料';
    const content = doc.createElement('pre');
    content.textContent = source.rawSource;
    detail.append(summary, content);
    host.append(detail);
  }
  host.hidden = !host.childElementCount;
}
