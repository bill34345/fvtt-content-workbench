import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { createForgeActorApplicationClass } from '../src/application';
import { createForgeItemApplicationClass } from '../src/itemApplication';

function setup(kind: 'actor' | 'item') {
  const dom = new JSDOM(readFileSync('foundry-modules/fvtt-json-forge/src/templates/forge-' + kind + '.hbs', 'utf8'));
  const root = dom.window.document.querySelector<HTMLElement>('[data-forge-pane]')!;
  const errors: string[] = [];
  const state = { replace: false, saves: 0, accepts: true, prompts: 0 };
  const environment = {
    game: { version: '14.370', system: { id: 'dnd5e', version: '6.0.6' }, user: { id: 'gm', isGM: true }, world: { id: 'world' } },
    foundry: { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base: any) => base,
      DialogV2: { confirm: async () => { state.prompts++; return state.replace; } } } } },
    ui: { notifications: { info() {}, error: (message: string) => errors.push(message) } },
    window: dom.window as any,
    pane: { active: () => true, changed() {}, saveStandardSource: async () => {
      state.saves++;
      if (!state.accepts) throw new Error('测试保存失败');
    } },
  };
  const Application = kind === 'actor' ? createForgeActorApplicationClass(environment) : createForgeItemApplicationClass(environment);
  const app = new Application();
  app.mount(root);
  const input = root.querySelector<HTMLTextAreaElement>('[name="source"]')!;
  const edit = (content: string) => {
    input.value = content;
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  };
  const changeMode = (value: string) => {
    const mode = root.querySelector<HTMLSelectElement>('[name="mode"]')!;
    mode.value = value;
    mode.dispatchEvent(new dom.window.Event('change'));
  };
  const clear = async () => {
    root.querySelector<HTMLButtonElement>('[data-action="clear"]')!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const loadFile = async () => app.readSourceFile(root, { files: [{ name: 'new.md', type: 'text/markdown', text: async () => 'fresh text' }] });
  return { app, input, edit, changeMode, clear, loadFile, state, root, errors, close: async () => { await app.dispose(); dom.window.close(); } };
}

test.each(['actor', 'item'] as const)('%s protects standard edits through preview, suspension, file replacement and clear', async kind => {
  const { app, input, edit, changeMode, clear, loadFile, state, root, errors, close } = setup(kind);
  try {
    const content = readFileSync(kind === 'actor' ? 'tests/fixtures/plaintext/forge-standard-aboleth.md'
      : 'obsidian/dnd数据转fvttjson/input/items/骑士之盾.md', 'utf8');
    expect(app.hasUnsavedStandard()).toBe(false);
    edit('   ');
    expect(app.hasUnsavedStandard()).toBe(false);
    edit(content);
    await app.generate(root);
    expect(app.response?.result.artifact, errors.join(' ')).toBeDefined();
    expect(app.hasUnsavedStandard()).toBe(true);
    if (kind === 'actor') {
      const warning = root.querySelector<HTMLElement>('[data-blueprint-draft-warning]')!;
      expect(warning.hidden).toBe(true);
      edit(content + '\n另一段规则');
      expect(warning.hidden).toBe(false);
      edit(content);
      expect(warning.hidden).toBe(true);
    }
    const prior = input.value;
    if (kind === 'actor') {
      changeMode('blueprint');
      expect(app.hasUnsavedStandard()).toBe(true);
      changeMode('structured');
    }
    app.suspend();
    expect(input.value).toBe(prior);
    expect(app.hasUnsavedStandard()).toBe(true);
    await loadFile();
    expect(input.value).toBe(prior);
    await clear();
    expect(input.value).toBe(prior);
    expect(state.prompts).toBe(2);
    state.replace = true;
    await loadFile();
    expect(input.value).toBe('fresh text');
    expect(app.hasUnsavedStandard()).toBe(false);
    expect(app.loadStandardSource(content, '已保存')).toBe(true);
    expect(app.hasUnsavedStandard()).toBe(false);
    expect(app.loadStandardSource(content, '编辑副本', false, true)).toBe(true);
    expect(app.hasUnsavedStandard()).toBe(true);
    state.accepts = false;
    await app.saveStandardSource(root);
    expect(errors).toContain('测试保存失败');
    expect(app.hasUnsavedStandard()).toBe(true);
    state.accepts = true;
    await app.saveStandardSource(root);
    expect(app.hasUnsavedStandard()).toBe(false);
    edit('新编辑');
    await clear();
    expect(input.value).toBe('');
    expect(app.hasUnsavedStandard()).toBe(false);
  } finally { await close(); }
});

test('clearing a standard actor never clears an unsaved blueprint', async () => {
  const { app, changeMode, root, clear, close } = setup('actor');
  try {
    changeMode('blueprint');
    const name = root.querySelector<HTMLInputElement>('[name="displayName"]')!;
    name.value = '旧蓝图';
    name.dispatchEvent(new name.ownerDocument.defaultView!.Event('input'));
    changeMode('structured');
    await clear();
    expect(app.hasUnsavedBlueprint()).toBe(true);
    changeMode('blueprint');
    expect(name.value).toBe('旧蓝图');
  } finally { await close(); }
});
