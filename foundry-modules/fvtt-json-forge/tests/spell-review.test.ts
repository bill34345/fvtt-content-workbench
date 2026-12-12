import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { analyzeSpellText, generateSpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import { renderForgeSpellPreview } from '../src/spellPreview';
import { ForgeSpellPane, type SpellPaneServices } from '../src/spellPane';
import { NativeDocumentFixture } from './native-document-fixture';

const fireball = readFileSync('tests/fixtures/forge-spells/fireball.md', 'utf8');
const bolt = readFileSync('tests/fixtures/forge-spells/fire-bolt.md', 'utf8');
const template = readFileSync('foundry-modules/fvtt-json-forge/src/templates/forge-spell.hbs', 'utf8');

describe('spell configuration review', () => {
  test('shows actual slot growth and links a contradictory statement to the editable field', async () => {
    const artifact = await generateSpellArtifact(fireball);
    const html = renderForgeSpellPreview(artifact);
    expect(html).toContain('每升 1 环 +1d6');
    expect(html).toContain('4 环 9d6');
    expect(html).not.toContain('data-spell-finding');
    const act = Object.values(artifact.item.system.activities)[0]!;
    if (act.type !== 'save') throw new Error('Expected a save activity');
    act.damage.parts[0]!.scaling.number = 2;
    act.damage.onSave = 'none';
    const changed = renderForgeSpellPreview(artifact);
    expect(changed).toContain('4 环 10d6');
    expect(changed).toContain('成功时不受伤害');
    expect(changed).toContain('data-spell-finding="scaling"');
    expect(changed).toContain('data-spell-finding="onSave"');
  });

  test('distinguishes cantrip growth from consuming a spell slot', async () => {
    const html = renderForgeSpellPreview(await generateSpellArtifact(bolt));
    for (const stage of ['5 级 2d10', '11 级 3d10', '17 级 4d10', '不消耗法术位']) expect(html).toContain(stage);
    expect(html).not.toContain('每升 1 环');
    expect(html).not.toContain('data-spell-finding');
  });

  test('renders separate named follow-ups, their activation and saves without a second slot cost', async () => {
    const multi = fireball.replace('gm:', [
      'followups:',
      '  - name: 后续灼烧',
      '    type: damage',
      '    activation: {type: bonus}',
      '    damage: [{type: fire, dice: 2d6}]',
      '  - name: 再次豁免',
      '    type: save',
      '    save: con',
      '    onSave: none',
      'gm:',
    ].join('\n'));
    const html = renderForgeSpellPreview(await generateSpellArtifact(multi));
    expect(html).toMatch(/后续灼烧[\s\S]*附赠动作[\s\S]*2d6/u);
    expect(html).toMatch(/再次豁免[\s\S]*手动[\s\S]*体质豁免/u);
    expect(html.match(/不消耗法术位/gu)).toHaveLength(2);
  });
});

function mounted(services: SpellPaneServices = {}, confirm = async () => false) {
  const dom = new JSDOM(template);
  const root = dom.window.document.querySelector<HTMLElement>('[data-forge-pane="spell"]')!;
  class Picker {
    constructor(private readonly options: { callback: (path: string) => void }) {}
    async browse() { this.options.callback('icons/custom.webp'); }
  }
  const game = {
    version: '14.370', system: { id: 'dnd5e', version: '6.0.6' }, user: { isGM: true },
    items: { documentClass: NativeDocumentFixture },
  };
  const pane = new ForgeSpellPane(game as any, { applications: { api: { DialogV2: { confirm } }, apps: { FilePicker: { implementation: Picker } } } }, () => {}, services);
  pane.mount(root);
  const button = (action: string) => root.querySelector<HTMLButtonElement>('[data-spell-' + action + ']')!;
  const input = (action: string, value: string) => {
    const text = root.querySelector<HTMLTextAreaElement>('[data-spell-' + action + ']')!;
    text.value = value;
    text.dispatchEvent(new dom.window.Event('input'));
  };
  return { pane, root, button, input, dispose() { pane.dispose(); dom.window.close(); } };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const configured = () => ({ model: 'offline', apiKey: 'fixture', baseUrl: 'https://example.invalid' });

describe('spell source lifecycle', () => {
  test('keeps selected artwork across same-spell re-preview and a pane switch, resetting for a different spell', async () => {
    const c = mounted();
    try {
      c.button('example').click();
      c.button('generate').click();
      await settle();
      expect(c.root.textContent).toContain('2 环 4d8 + 施法属性调整值');
      c.root.querySelector<HTMLButtonElement>('[data-icon-library]')!.click();
      const icon = () => c.root.querySelector('[data-icon-image]')!.getAttribute('src');
      expect(icon()).toBe('icons/custom.webp');
      c.pane.suspend();
      c.button('generate').click();
      await settle();
      expect(icon()).toBe('icons/custom.webp');
      c.input('source', c.pane.sourceText.replace('2d8', '3d8'));
      c.button('generate').click();
      await settle();
      expect(icon()).toBe('icons/custom.webp');
      c.pane.loadSource(fireball);
      c.button('generate').click();
      await settle();
      expect(icon()).not.toBe('icons/custom.webp');
    } finally { c.dispose(); }
  });

  test('text import waits for explicit AI and preview, preserves the original, and navigates to growth', async () => {
    const raw = '火球术。敏捷豁免，成功则伤害减半。每升一环伤害增加 1d6。';
    const events: string[] = [];
    const c = mounted({
      getAiOptions: configured,
      analyze: (text, options, signal) => analyzeSpellText(text, options, signal, async (_url, init) => {
        const request = JSON.parse(String(init.body));
        events.push(request.messages[1].content);
        const header = fireball.split(/\r?\n---\r?\n/u)[0]!.slice(3).trim().replace('scaling: 1', 'scaling: 2');
        return Response.json({ choices: [{ message: { content: JSON.stringify({ header, missing: [] }) } }] });
      }),
      saveSource: async (source, _name, original) => { events.push('save:' + source + original); },
      checkDuplicate: async (_name, identifier, item) => { events.push(identifier + '/' + item.type); return false; },
    });
    try {
      const file = c.root.querySelector<HTMLInputElement>('[data-spell-file]')!;
      Object.defineProperty(file, 'files', { value: [new File([raw], '火球术.txt')] });
      file.dispatchEvent(new c.root.ownerDocument.defaultView!.Event('change'));
      await settle();
      expect(c.pane.originalText).toBe(raw);
      expect(c.pane.sourceText).toBe('');
      expect(events).toEqual([]);
      c.button('save').click();
      await settle();
      expect(events).toEqual(['save:' + raw]);
      c.button('analyze').click();
      await settle();
      expect(events).toEqual(['save:' + raw, raw]);
      expect(c.pane.sourceText).toContain('scaling: 2');
      expect(c.pane.sourceText.endsWith(raw)).toBe(true);
      expect(c.pane.originalText).toBe(raw);
      expect(c.button('create').disabled).toBe(true);
      c.button('generate').click();
      await settle();
      expect(events).toEqual(['save:' + raw, raw]);
      expect(c.root.querySelector('[data-document-source]')!.textContent).toContain('每升一环');
      c.root.querySelector<HTMLButtonElement>('[data-spell-finding="scaling"]')!.click();
      const text = c.root.querySelector<HTMLTextAreaElement>('[data-spell-source]')!;
      expect(c.root.ownerDocument.activeElement).toBe(text);
      expect(text.value.slice(text.selectionStart, text.selectionEnd)).toContain('scaling');
      c.button('create').click();
      await settle();
      expect(events.at(-1)).toBe('fireball/spell');
      expect(c.button('create').disabled).toBe(false);
      c.input('text', raw + ' 已修改');
      expect(c.button('create').disabled).toBe(true);
      expect(c.button('generate').disabled).toBe(true);
    } finally { c.dispose(); }
  });

  test('declining replacement and failing connection checks both keep the GM draft', async () => {
    let calls = 0;
    const c = mounted({ analyze: async () => { calls++; return fireball; } });
    try {
      c.input('text', '未保存的法术原文');
      c.button('example').click();
      await settle();
      expect(c.pane.originalText).toBe('未保存的法术原文');
      expect(c.pane.sourceText).toBe('');
      c.button('analyze').click();
      await settle();
      expect(c.root.querySelector('[data-spell-error]')!.textContent).toContain('测试当前模型');
      expect(c.pane.originalText).toBe('未保存的法术原文');
      expect(calls).toBe(0);
    } finally { c.dispose(); }
  });

  test('cancellation, a changed connection, and newer text all discard late replies', async () => {
    let complete!: (source: string) => void;
    let signal: AbortSignal | undefined;
    const c = mounted({
      getAiOptions: configured,
      analyze: (_text, _options, abort) => {
        signal = abort;
        return new Promise(resolve => { complete = resolve; });
      },
    });
    try {
      c.pane.loadText('普通法术');
      for (const interrupt of [() => c.button('cancel').click(), () => c.pane.connectionChanged(), () => c.input('text', '新法术')]) {
        c.button('analyze').click();
        expect(signal?.aborted).toBe(false);
        interrupt();
        expect(signal?.aborted).toBe(true);
        complete(fireball);
        await settle();
        expect(c.pane.sourceText).toBe('');
        expect(c.button('create').disabled).toBe(true);
      }
    } finally { c.dispose(); }
  });
});
