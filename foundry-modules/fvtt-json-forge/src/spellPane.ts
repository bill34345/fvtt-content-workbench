
import { analyzeSpellText, generateSpellArtifact, type SpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import { renderDocumentSource } from './intakeReviewReader';
import { nativeProjectionForGame } from './nativeProjection';
import { assertExactRuntime, assertGm } from './runtime';
import type { ForgeItemGameLike } from './itemRuntime';
import { createVerifiedForgeSpell, type ForgeSpellDocument } from './spellRuntime';
import { renderForgeSpellPreview } from './spellPreview';
import type { ForgePaneState } from './workspacePane';
import { ItemIconEditor } from './itemIcon';
import type { BrowserAiProviderOptions } from '@fvtt-json-generator/forge-browser-runtime/ai';
import { claimForgeAiJob, releaseForgeAiJob } from './aiJobGate';

const EXAMPLE = `---
kind: spell
rules: 2024
name: 疗伤术 Cure Wounds
identifier: cure-wounds
source: SRD 5.2.1
level: 1
school: abj
activation: {type: action}
duration: {units: inst}
range: {units: touch}
components: [vocal, somatic]
target: {type: creature, count: 1}
activity:
  type: heal
  healing: {type: healing, dice: 2d8, bonus: '@mod', scaling: 2}
---
你触碰的一个生物恢复 2d8 加上你的施法属性调整值的生命值。

**使用更高环阶的法术位。** 法术位每比 1 环高一环，治疗量增加 2d8。
`;

export interface SpellPaneServices {
  getAiOptions?: (controller: AbortController) => BrowserAiProviderOptions | undefined;
  openConnectionSettings?: () => unknown;
  analyze?: typeof analyzeSpellText;
  saveSource?: (source: string, name: string, original?: string) => Promise<void>;
  checkDuplicate?: (name: string, identifier: string, item: SpellArtifact['item']) => Promise<boolean>;
}

export class ForgeSpellPane {
  private draft = '';
  private original = '';
  private fileName = '';
  private revision = 0;
  private artifact?: SpellArtifact;
  private sheet = '';
  private staleDraft = false;
  private unsaved = false;
  private readonly icon = new ItemIconEditor();
  private iconIdentifier?: string;
  private controller?: AbortController;
  private busy = false;
  private saving = false;
  private creating = false;
  private created?: ForgeSpellDocument;
  private status = '';
  private error = '';
  private root?: HTMLElement;

  constructor(private readonly game: ForgeItemGameLike, private readonly foundry: unknown,
    private readonly changed: () => void, private readonly services: SpellPaneServices = {}) {}

  get stage(): ForgePaneState['stage'] {
    return this.created ? 'created' : this.artifact ? 'review' : 'input';
  }

  get locked(): boolean { return this.creating || this.saving; }
  get processing(): boolean { return this.busy; }
  get sourceText(): string { return this.draft; }
  get originalText(): string { return this.original; }
  get hasUnsavedDraft(): boolean { return this.unsaved && !this.created; }

  loadSource(source: string, name = '', original = ''): boolean {
    if (this.locked) return false;
    if (source !== this.draft || original !== this.original) this.icon.reset();
    this.fileName = name;
    this.original = original;
    this.staleDraft = this.unsaved = false;
    this.reset(source);
    this.showEditor(!source && original ? 'original' : 'none');
    return true;
  }

  loadText(text: string, name = ''): boolean { return this.loadSource('', name, text); }

  connectionChanged(): void {
    if (this.controller) this.cancel('连接已变更，已停止整理。');
  }

  suspend(): void { this.reset(this.draft); }

  dispose(): void {
    this.root = undefined;
    this.render = () => {};
    this.icon.reset();
    this.reset('');
  }

  mount(root: HTMLElement): void {
    this.root = root;
    const source = root.querySelector<HTMLTextAreaElement>('[data-spell-source]')!;
    const original = root.querySelector<HTMLTextAreaElement>('[data-spell-text]')!;
    const file = root.querySelector<HTMLInputElement>('[data-spell-file]')!;
    const button = (key: string) => root.querySelector<HTMLButtonElement>('[data-spell-' + key + ']')!;
    const generate = button('generate');
    const example = button('example');
    const create = button('create');
    const open = button('open');
    const analyze = button('analyze');
    const cancel = button('cancel');
    const connection = button('connection');
    const save = button('save');
    const status = root.querySelector<HTMLElement>('[data-spell-status]')!;
    const fileName = root.querySelector<HTMLElement>('[data-spell-file-name]')!;
    const error = root.querySelector<HTMLElement>('[data-spell-error]')!;
    const previewState = root.querySelector<HTMLElement>('[data-spell-preview-state]')!;
    const preview = root.querySelector<HTMLElement>('[data-spell-preview]')!;
    const output = root.querySelector<HTMLElement>('[data-spell-sheet]')!;
    const empty = root.querySelector<HTMLElement>('[data-spell-empty]')!;
    const iconPanel = root.querySelector<HTMLElement>('[data-spell-icon]');
    this.render = () => {
      if (source.value !== this.draft) source.value = this.draft;
      if (original.value !== this.original) original.value = this.original;
      renderDocumentSource(root, this.original || this.draft);
      root.querySelector<HTMLElement>('[data-spell-original-label]')!.hidden = !this.original || !this.draft;
      fileName.textContent = this.fileName;
      status.textContent = this.status || (this.staleDraft ? '原文已改，请重新整理或同步编辑标准资料后再预览。' : '');
      error.textContent = this.error;
      error.hidden = !this.error;
      preview.hidden = !this.sheet;
      empty.hidden = Boolean(this.sheet) || this.busy || Boolean(this.error);
      previewState.textContent = this.created ? '已创建' : this.artifact ? '尚未创建' : this.sheet ? '资料已改 · 预览待更新' : '';
      this.icon.mountSelection(iconPanel, this.artifact ? {
        initialPath: this.artifact.item.img ?? 'systems/dnd5e/icons/svg/items/spell.svg',
      } : undefined, this.locked || this.busy || Boolean(this.created), this.foundry, () => this.render());
      if (output.innerHTML !== this.sheet) output.innerHTML = this.sheet;
      generate.disabled = this.busy || this.locked || !this.draft.trim() || this.staleDraft;
      create.disabled = !this.artifact || this.locked || this.busy || Boolean(this.created) || this.icon.busy;
      create.hidden = Boolean(this.created);
      open.hidden = !this.created;
      source.disabled = original.disabled = this.locked;
      file.disabled = example.disabled = this.locked || this.busy;
      connection.hidden = !this.services.openConnectionSettings;
      connection.disabled = this.locked;
      save.hidden = !this.services.saveSource;
      save.disabled = this.locked || this.busy || this.staleDraft || !(this.draft.trim() || this.original.trim());
      analyze.disabled = this.locked || this.busy || !this.original.trim();
      analyze.hidden = Boolean(this.controller);
      cancel.hidden = !this.controller;
      this.changed();
    };

    source.oninput = () => {
      this.staleDraft = false;
      this.unsaved = Boolean(this.original || source.value);
      this.reset(source.value, true);
    };
    original.oninput = () => {
      this.original = original.value;
      this.staleDraft = Boolean(this.draft && this.original.trim());
      this.unsaved = Boolean(this.draft || original.value);
      this.reset(this.draft, true);
    };
    example.onclick = async () => {
      if (!this.unsaved || await this.confirmReplace()) this.loadSource(EXAMPLE);
    };
    connection.onclick = () => {
      try {
        assertGm(this.game);
        assertExactRuntime(this.game);
        this.services.openConnectionSettings?.();
      } catch (cause) { this.showError(cause); }
    };
    save.onclick = () => void this.save();
    analyze.onclick = () => void this.analyze();
    cancel.onclick = () => this.cancel('已停止整理，原文和已有资料保留。');
    generate.onclick = () => void this.generate();
    file.onchange = () => {
      const selected = file.files?.[0];
      file.value = '';
      if (selected) void this.readFile(selected);
    };
    output.onclick = event => {
      const field = (event.target as HTMLElement).closest<HTMLElement>('[data-spell-finding]')?.dataset.spellFinding;
      if ((field !== 'scaling' && field !== 'onSave') || !this.artifact || this.locked) return;
      this.showEditor('draft');
      source.focus();
      const match = new RegExp('\\b' + field + '\\s*:[^,}\\n]+', 'u').exec(source.value)
        ?? /\b(?:dice|activity)\s*:/u.exec(source.value);
      if (match) source.setSelectionRange(match.index, match.index + match[0].length);
    };
    create.onclick = () => void this.create();
    open.onclick = () => {
      try { this.created?.sheet?.render(true); }
      catch (cause) { this.showError(cause); }
    };
    this.render();
    if (this.original && !this.draft) this.showEditor('original');
  }

  private render = () => {};

  private showEditor(mode: 'draft' | 'original' | 'none'): void {
    if (!this.root) return;
    this.root.querySelector<HTMLDetailsElement>('[data-spell-text-editor]')!.open = mode === 'original';
    this.root.querySelector<HTMLDetailsElement>('[data-document-source-editor]')!.open = mode === 'draft';
  }

  private reset(draft: string, keepPreview = false): void {
    this.controller?.abort();
    this.controller = undefined;
    this.draft = draft;
    this.revision++;
    this.artifact = undefined;
    if (!keepPreview) this.sheet = '';
    this.busy = false;
    this.created = undefined;
    this.status = '';
    this.error = '';
    this.render();
  }

  private async confirmReplace(): Promise<boolean> {
    const dialog = (this.foundry as any)?.applications?.api?.DialogV2;
    const revision = this.revision;
    try {
      if (!dialog?.confirm) throw new Error('无法确认替换，请先保存或清空当前资料。');
      const replace = await dialog.confirm({ window: { title: '替换法术资料' },
        content: '<p>当前有未保存的资料。要放弃这些修改并继续吗？</p>', modal: true });
      return replace === true && revision === this.revision && !this.locked && !this.busy;
    } catch (cause) { this.showError(cause); return false; }
  }

  private async readFile(file: File): Promise<void> {
    if (this.unsaved && !await this.confirmReplace()) return;
    const revision = ++this.revision;
    this.busy = true;
    this.status = '正在读取资料…';
    this.render();
    try {
      const content = await file.text();
      if (revision !== this.revision) return;
      if (!content.trim()) throw new Error('文件没有可读取的法术资料。');
      if (/^\uFEFF?---[ \t]*\r?\n/u.test(content)) this.loadSource(content, file.name);
      else this.loadText(content, file.name);
    } catch (cause) {
      if (revision === this.revision) {
        this.busy = false;
        this.showError(cause);
      }
    }
  }

  private async save(): Promise<void> {
    this.saving = true;
    this.status = '正在保存法术资料…';
    this.error = '';
    this.render();
    try {
      assertGm(this.game);
      assertExactRuntime(this.game);
      const name = this.artifact?.item.name || this.fileName || /^name:[ \t]*(.+)$/mu.exec(this.draft)?.[1]?.trim().slice(0, 80)
        || this.original.trim().split(/\r?\n/u)[0]?.slice(0, 80) || '法术资料';
      await this.services.saveSource!(this.draft, name, this.original || undefined);
      this.unsaved = false;
      this.status = '已保存到资料库。';
    } catch (cause) { this.showError(cause); }
    finally { this.saving = false; this.render(); }
  }

  private cancel(status: string): void {
    this.controller?.abort();
    this.controller = undefined;
    this.busy = false;
    this.status = status;
    this.render();
  }

  private async analyze(): Promise<void> {
    if (this.draft && this.unsaved && !await this.confirmReplace()) return;
    const controller = new AbortController();
    try {
      assertGm(this.game);
      assertExactRuntime(this.game);
      const options = this.services.getAiOptions?.(controller);
      if (!options) throw new Error('请先在 AI 连接设置中配置并测试当前模型。');
      if (!claimForgeAiJob(controller)) throw new Error('已有 Forge AI 任务运行中，请稍后再试。');
      this.controller = controller;
      this.busy = true;
      this.status = '正在整理法术原文…';
      this.error = '';
      this.render();
      const draft = await (this.services.analyze ?? analyzeSpellText)(this.original, options, controller.signal);
      if (controller.signal.aborted) return;
      assertGm(this.game);
      assertExactRuntime(this.game);
      this.controller = undefined;
      this.unsaved = true;
      this.staleDraft = false;
      this.reset(draft);
      this.showEditor('draft');
      this.status = '已整理为标准资料。请核对或编辑后点击预览法术。';
    } catch (cause) {
      if (!controller.signal.aborted) this.showError(cause);
    } finally {
      releaseForgeAiJob(controller);
      if (!controller.signal.aborted) {
        this.controller = undefined;
        this.busy = false;
        this.render();
      }
    }
  }

  private async generate(): Promise<void> {
    this.reset(this.draft);
    const revision = this.revision;
    this.busy = true;
    this.status = '正在准备预览…';
    this.render();
    try {
      assertGm(this.game);
      assertExactRuntime(this.game);
      const native = nativeProjectionForGame(this.game);
      if (!native) throw new Error('当前世界无法预览法术。刷新 Foundry 后再试。');
      const artifact = await generateSpellArtifact(this.draft, native);
      if (revision !== this.revision) return;
      const { verification } = artifact;
      const findings = verification.diagnostics.filter(entry => entry.path !== 'spell/gm').map(entry => entry.message).join('\n');
      if (verification.status === 'failed') throw new Error(findings);
      this.sheet = renderForgeSpellPreview(artifact, this.original);
      if (artifact.source.identifier !== this.iconIdentifier) this.icon.reset();
      this.iconIdentifier = artifact.source.identifier;
      this.artifact = artifact;
      this.showEditor('none');
      this.status = findings;
    } catch (cause) {
      if (revision === this.revision) this.showError(cause);
    } finally {
      if (revision === this.revision) {
        this.busy = false;
        this.render();
      }
    }
  }

  private async create(): Promise<void> {
    if (!this.artifact || this.locked || this.busy || this.created || this.icon.busy) return;
    this.creating = true;
    this.error = '';
    this.status = '正在创建法术…';
    this.render();
    try {
      assertGm(this.game);
      assertExactRuntime(this.game);
      const { item, source } = this.artifact;
      const icon = this.icon.selection;
      if (this.services.checkDuplicate && !await this.services.checkDuplicate(item.name, source.identifier, { ...item, img: icon.path })) {
        this.status = '未创建新法术。';
        return;
      }
      const result = await createVerifiedForgeSpell(this.game, this.artifact, icon, this.foundry);
      this.created = result.item;
      this.status = result.status === 'existing' ? '这张法术卡已存在。' : '法术已创建。';
    } catch (cause) {
      this.showError(cause);
    } finally {
      this.creating = false;
      this.render();
    }
  }

  private showError(cause: unknown): void {
    this.status = '';
    this.error = cause instanceof Error ? cause.message : String(cause);
    this.render();
  }
}
