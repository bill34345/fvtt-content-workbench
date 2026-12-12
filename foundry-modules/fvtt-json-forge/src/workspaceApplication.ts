import { createForgeActorApplicationClass, type ForgeApplicationEnvironment } from './application';
import { createForgeItemApplicationClass, type ForgeItemApplicationEnvironment } from './itemApplication';
import { createForgeIntakeApplicationClass, type ForgeIntakeApplicationEnvironment } from './intakeApplication';
import { assertExactRuntime, assertGm } from './runtime';
import { forgeConnectionSetupMessage, isForgeSessionConnectionReady, readForgeSessionSettings, subscribeForgeSessionSettings } from './settings';
import type { ForgeWorkspacePane } from './workspacePane';
import { ForgeSpellPane } from './spellPane';
import { ForgeGearPane } from './gearPane';
import { openForgeArchiveSettings } from './archiveSettings';
import { describeForgeWorldFolder } from './worldFolder';
import type { ForgeSourceLibrarySourceV1 } from '@fvtt-json-generator/forge-browser-runtime/source-library';
import type { BrowserAiProviderOptions } from '@fvtt-json-generator/forge-browser-runtime/ai';
import { checkDuplicate } from './duplicateReview';
import { connectCandidateEditor } from './candidateEditor';
import { FORGE_PROVIDER_PRESETS } from '@fvtt-json-generator/forge-browser-runtime/provider-connections';
import { attachForgeSourceId, attachForgeItemSourceId } from '@fvtt-json-generator/forge-gateway-protocol';

export type ForgeWorkspaceMode = 'blueprint' | 'structured' | 'ai' | 'spell' | 'gear' | 'modify';
type Directory = 'Actor' | 'Item';
type ForgeObject = Directory | 'Spell';
type PaneKey = 'actor' | 'item' | 'actorIntake' | 'itemIntake';
type RecordsPane = ForgeWorkspacePane & {
  documentAiOptions(controller: AbortController): BrowserAiProviderOptions;
  saveDocument(mode: 'structured-actor' | 'structured-item' | 'spell', source: string, name: string, original?: string): Promise<void>;
  showRecords(view: 'editor' | 'saved' | 'batch'): void;
  openEncounter(): void;
  openSavedSource(id: string): Promise<boolean>;
};
type StandardPane = ForgeWorkspacePane & {
  hasUnsavedBlueprint?(): boolean;
  hasUnsavedStandard(): boolean;
  hasStandardDraft(blueprint?: boolean): boolean;
  loadStandardSource(source: string, name: string, blueprint?: boolean, edited?: boolean): boolean;
};
const directories = ['Actor', 'Item'] as const;
const paneKeys = ['actor', 'item', 'actorIntake', 'itemIntake'] as const;
export interface ForgeWorkspaceEnvironment {
  game: any;
  foundry?: any;
  ui?: any;
  window?: ForgeApplicationEnvironment['window'];
  hooks?: ForgeApplicationEnvironment['hooks'];
  directoryKind: 'Actor' | 'Item';
  initialMode?: ForgeWorkspaceMode;
  openConnectionSettings?: () => unknown;
  openGuide?: () => unknown;
  actor?: Partial<ForgeApplicationEnvironment>;
  item?: Partial<ForgeItemApplicationEnvironment>;
  intake?: Partial<ForgeIntakeApplicationEnvironment>;
}

/** One native window owns navigation; each pane retains its type-specific workflow. */
export function createForgeWorkspaceApplicationClass(environment: ForgeWorkspaceEnvironment): any {
  const foundryGlobal = environment.foundry ?? (globalThis as any).foundry;
  const api = foundryGlobal?.applications?.api;
  if (!api?.ApplicationV2 || typeof api.HandlebarsApplicationMixin !== 'function') {
    throw new Error('Foundry 14 ApplicationV2 and HandlebarsApplicationMixin are required.');
  }
  const Base = api.HandlebarsApplicationMixin(api.ApplicationV2);
  return class ForgeWorkspaceApplication extends Base {
    static DEFAULT_OPTIONS = {
      id: 'fvtt-json-forge-workspace',
      classes: ['fvtt-json-forge', 'forge-unified-window'],
      position: { width: 1040, height: 800 },
      window: { title: 'Forge · 工作台', resizable: true },
    };
    static PARTS = {
      navigation: { template: 'modules/fvtt-json-forge/templates/forge-workspace.hbs' },
      actor: { template: 'modules/fvtt-json-forge/templates/forge-actor.hbs' },
      item: { template: 'modules/fvtt-json-forge/templates/forge-item.hbs' },
      actorIntake: { template: 'modules/fvtt-json-forge/templates/forge-intake.hbs' },
      itemIntake: { template: 'modules/fvtt-json-forge/templates/forge-intake.hbs' },
      spell: { template: 'modules/fvtt-json-forge/templates/forge-spell.hbs' },
      gear: { template: 'modules/fvtt-json-forge/templates/forge-gear.hbs' },
    };

    private object: ForgeObject = environment.initialMode === 'spell' && environment.directoryKind === 'Item'
      ? 'Spell' : environment.directoryKind;
    private directory: Directory = environment.directoryKind;
    private modes: Record<Directory, Exclude<ForgeWorkspaceMode, 'spell'>> = { Actor: 'blueprint', Item: 'structured' };
    private records?: 'saved' | 'batch';
    private panes: Record<PaneKey, ForgeWorkspacePane>;
    private spell: ForgeSpellPane;
    private gear: ForgeGearPane;
    private unsubscribeSession?: () => void;
    private drafts = new Map<PaneKey, Record<string, string>>();
    private pendingFields?: HTMLElement;

    constructor(...args: any[]) {
      super(...args);
      const initial = environment.initialMode;
      if (initial === 'ai' || initial === 'structured' || (initial === 'blueprint' && this.directory === 'Actor')
        || ((initial === 'gear' || initial === 'modify') && this.directory === 'Item')) {
        this.modes[this.directory] = initial;
      }
      const common = { game: environment.game, ui: environment.ui, foundry: foundryGlobal,
        window: environment.window, hooks: environment.hooks };
      const pane = (key: PaneKey) => ({
        active: () => this.activePane === key,
        changed: () => this.refreshNavigation(),
        saveStandardSource: (source: string, name: string) => key === 'actor'
          ? (this.panes.actorIntake as RecordsPane).saveDocument('structured-actor', source, name)
          : (this.panes.itemIntake as RecordsPane).saveDocument('structured-item', source, name),
      });
      const Actor = createForgeActorApplicationClass({ ...common, ...environment.actor, pane: pane('actor') });
      const Item = createForgeItemApplicationClass({ ...common, ...environment.item, pane: pane('item') });
      const intake = (kind: Directory, key: PaneKey) => createForgeIntakeApplicationClass({
        ...common, ...environment.intake, directoryKind: kind, initialMode: kind === 'Actor' ? 'ai-monster' : 'ai-item',
        openConnectionSettings: environment.openConnectionSettings,
        openStructuredImport: () => this.selectObject(kind, 'structured'),
        editCandidate: (source, name) => this.editCandidate(kind, source, name),
        openOtherLibrarySource: (directory, id) => this.openOtherLibrarySource(directory, id),
        openLibraryDocument: (source, blueprint) => this.openLibraryDocument(source, blueprint),
        onRecordsViewChange: (view, returnToPrevious) => {
          if (!this.records || key !== this.intakeKey || view !== 'editor') return;
          this.records = undefined;
          if (!returnToPrevious) {
            this.object = this.directory;
            this.modes[this.directory] = 'ai';
          }
          this.refreshNavigation();
        },
        pane: pane(key),
      });
      const ActorIntake = intake('Actor', 'actorIntake');
      const ItemIntake = intake('Item', 'itemIntake');
      this.panes = { actor: new Actor(), item: new Item(), actorIntake: new ActorIntake(), itemIntake: new ItemIntake() };
      this.gear = new ForgeGearPane(environment.game, foundryGlobal, {
        changed: () => this.refreshNavigation(),
        getAiOptions: controller => (this.panes.itemIntake as RecordsPane).documentAiOptions(controller),
        openConnectionSettings: environment.openConnectionSettings,
      });
      this.spell = new ForgeSpellPane(environment.game, foundryGlobal, () => this.refreshNavigation(), {
        getAiOptions: controller => (this.panes.itemIntake as RecordsPane).documentAiOptions(controller),
        openConnectionSettings: environment.openConnectionSettings,
        saveSource: (source, name, original) => (this.panes.itemIntake as RecordsPane).saveDocument('spell', source, name, original),
        checkDuplicate: (_name, identifier, item) => checkDuplicate(environment.game, foundryGlobal, { kind: 'spell', identifier, item }),
      });
    }

    private get intakeKey(): 'actorIntake' | 'itemIntake' { return this.directory === 'Actor' ? 'actorIntake' : 'itemIntake'; }

    private get activePane(): PaneKey | 'spell' | 'gear' {
      if (this.records || (this.object !== 'Spell' && this.modes[this.directory] === 'ai')) return this.intakeKey;
      if (this.object === 'Spell') return 'spell';
      if (this.object === 'Item' && (this.modes.Item === 'gear' || this.modes.Item === 'modify')) return 'gear';
      return this.object === 'Actor' ? 'actor' : 'item';
    }

    private canOpenItems(): boolean {
      try { assertGm(environment.game); assertExactRuntime(environment.game); return true; }
      catch { return false; }
    }

    async _prepareContext() {
      this.pendingFields = this.pendingQuickEdit() ?? undefined;
      // ApplicationV2 can replace templates on rerender. Preserve inputs independently for each pane.
      for (const key of paneKeys) {
        const root = this.paneRoot(key);
        if (!root) continue;
        const draft: Record<string, string> = {};
        for (const name of ['source', 'displayName', 'mode', 'blueprintLibrarySearch']) {
          const input = root.querySelector(`[name="${name}"]`) as HTMLInputElement | null;
          if (input) draft[name] = input.value;
        }
        this.drafts.set(key, draft);
      }
      return { canOpenItems: this.canOpenItems() };
    }

    async _preparePartContext(partId: string, context: Record<string, unknown>, options: unknown) {
      const part = super._preparePartContext ? await super._preparePartContext(partId, { ...context }, options) : context;
      if (partId === 'actorIntake' || partId === 'itemIntake') return { ...part, ...(await this.panes[partId]._prepareContext()) };
      return part;
    }

    _onRender(_context: unknown, _options: unknown): void {
      const root = this.element as HTMLElement | undefined;
      if (!root) return;
      root.addEventListener('forge-quick-change', this.syncQuickEdit);
      root.addEventListener('click', this.guardQuickEdit, true);
      for (const key of paneKeys) {
        const pane = this.panes[key];
        const paneRoot = this.paneRoot(key);
        if (!paneRoot) continue;
        for (const [name, value] of Object.entries(this.drafts.get(key) ?? {})) {
          const input = paneRoot.querySelector(`[name="${name}"]`) as HTMLInputElement | null;
          if (input) input.value = value;
        }
        pane.mount(paneRoot);
      }
      const spellRoot = this.paneRoot('spell');
      if (spellRoot) this.spell?.mount(spellRoot);
      root.querySelectorAll<HTMLButtonElement>('[data-forge-mode]').forEach(button => {
        button.onclick = () => this.selectMode(button.dataset.forgeMode as ForgeWorkspaceMode);
      });
      root.querySelectorAll<HTMLButtonElement>('[data-workspace-object]').forEach(button => {
        button.onclick = () => this.selectObject(button.dataset.workspaceObject as ForgeObject);
      });
      const library = root.querySelector<HTMLButtonElement>('[data-workspace-library]');
      if (library) library.onclick = () => this.openRecords('saved');
      const batch = root.querySelector<HTMLButtonElement>('[data-workspace-batch]');
      if (batch) batch.onclick = () => this.openRecords('batch');
      const about = root.querySelector<HTMLButtonElement>('[data-workspace-about]');
      const identity = root.querySelector<HTMLElement>('[data-workspace-identity]');
      if (about && identity) {
        const game = environment.game;
        const variant = FORGE_PROVIDER_PRESETS.some(preset => String(preset.id) === 'local-codex') ? '本机 Codex 版' : '标准版';
        const version = game.modules?.get?.('fvtt-json-forge')?.version;
        const build = identity.dataset.forgeBuild === 'source' ? '开发源码' : '构建 ' + identity.dataset.forgeBuild;
        identity.querySelector<HTMLElement>('[data-workspace-build]')!.textContent =
          [version, variant, build, 'Foundry ' + game.version, 'dnd5e ' + game.system.version].filter(Boolean).join(' · ');
        about.onclick = () => {
          identity.hidden = !identity.hidden;
          about.setAttribute('aria-expanded', String(!identity.hidden));
          const menu = about.closest('details');
          if (menu) menu.open = false;
          if (!identity.hidden) identity.querySelector<HTMLButtonElement>('button')?.focus();
        };
        identity.querySelector<HTMLButtonElement>('[data-workspace-about-close]')!.onclick = () => {
          identity.hidden = true;
          about.setAttribute('aria-expanded', 'false');
          about.closest('details')?.querySelector('summary')?.focus();
        };
      }
      this.unsubscribeSession ??= subscribeForgeSessionSettings(() => {
        this.spell.connectionChanged();
        this.gear.connectionChanged();
        this.refreshNavigation();
      });
      root.querySelectorAll<HTMLButtonElement>('[data-workspace-connection]').forEach(button => button.onclick = () => {
        try { assertGm(environment.game); assertExactRuntime(environment.game); environment.openConnectionSettings?.(); }
        catch (error) { this.report(error); }
      });
      const archive = root.querySelector<HTMLButtonElement>('[data-workspace-archive]');
      if (archive) {
        archive.hidden = environment.game.user?.isGM !== true;
        archive.onclick = () => {
          if (this.locked()) return;
          void openForgeArchiveSettings(environment.game, foundryGlobal, root.ownerDocument)
            .then(() => this.refreshNavigation(), error => this.report(error));
        };
      }
      const encounter = root.querySelector<HTMLButtonElement>('[data-workspace-encounter]');
      if (encounter) encounter.onclick = () => {
        if (this.locked()) return;
        (this.panes.actorIntake as RecordsPane).openEncounter();
      };
      const guide = root.querySelector<HTMLButtonElement>('[data-workspace-guide]');
      if (guide) guide.onclick = () => {
        try {
          assertGm(environment.game); assertExactRuntime(environment.game);
          if (!environment.openGuide) throw new Error('图解手册入口尚未就绪。');
          environment.openGuide();
        } catch (error) { this.report(error); }
      };
      this.synchronizeFormalMode();
      // Child mounts may refresh navigation before the active source is restored.
      if (this.pendingFields) {
        this.paneRoot(this.activePane)?.querySelector('[data-candidate-editor]')?.replaceWith(this.pendingFields);
        this.pendingFields = undefined;
      }
      this.refreshNavigation();
      if (this.pendingQuickEdit()) this.syncQuickEdit();
    }

    /** Changing workflows never transfers source text, accepted responses or creation authority. */
    selectMode(mode: ForgeWorkspaceMode): boolean {
      if (mode === 'spell') return this.selectObject('Spell');
      return this.selectObject(this.directory, mode);
    }

    selectObject(object: ForgeObject, requested?: Exclude<ForgeWorkspaceMode, 'spell'>): boolean {
      if (object !== 'Spell' && !directories.includes(object)) return false;
      if (requested && !['blueprint', 'structured', 'ai', 'gear', 'modify'].includes(requested)) return false;
      if ((requested === 'gear' || requested === 'modify') && object !== 'Item') return false;
      if (requested === 'blueprint' && object !== 'Actor') return false;
      if (object !== 'Actor' && !this.canOpenItems()) {
        this.report(new Error('当前世界无法打开物品或法术创建。'));
        return false;
      }
      if (!this.records && object === this.object && (!requested || requested === this.modes[this.directory])) return true;
      if (!this.leavePane()) return false;
      this.records = undefined;
      this.object = object;
      this.directory = object === 'Actor' ? 'Actor' : 'Item';
      if (requested) this.modes[this.directory] = requested;
      if (this.activePane === this.intakeKey) (this.panes[this.intakeKey] as RecordsPane).showRecords('editor');
      this.synchronizeFormalMode();
      this.refreshNavigation();
      return true;
    }

    private openRecords(view: 'saved' | 'batch'): void {
      if (this.locked()) return;
      this.records = view;
      (this.panes[this.intakeKey] as RecordsPane).showRecords(view);
      this.refreshNavigation();
    }

    private async editCandidate(kind: Directory, source: string, name: string): Promise<void> {
      if (this.locked() || this.records || kind !== this.directory || this.activePane !== this.intakeKey) return;
      const pane = this.panes[kind === 'Actor' ? 'actor' : 'item'] as StandardPane;
      if (pane.hasStandardDraft()) {
        const dialog = foundryGlobal?.applications?.api?.DialogV2;
        if (!dialog?.confirm) throw new Error('无法确认替换，已保留标准资料。请先保存后清空该编辑器。');
        if (await dialog.confirm({ window: { title: '替换标准资料草稿？' }, modal: true,
          content: '<p>副本将替换当前标准资料。AI 原文和候选会保留，副本需重新预览后才能创建。</p>' }) !== true) return;
      }
      if (this.locked() || this.records || kind !== this.directory || this.activePane !== this.intakeKey) return;
      // A manual variation must not inherit approval, world identity or a staged item's family identifier.
      const header = /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?^---[ \t]*\r?$/mu.exec(source);
      if (!header || header.index !== 0) throw new Error('这份候选没有完整的标准资料头，请返回原文编辑。');
      const clean = header[0].replace(/^forge-(?:source-id|item-family-id):[^\r\n]*\r?\n/gmu, '') + source.slice(header[0].length);
      const copy = kind === 'Actor' ? attachForgeSourceId(clean) : attachForgeItemSourceId(clean);
      if (copy.content === clean) throw new Error('无法为副本建立独立标识，原候选已保留。');
      if (!pane.loadStandardSource(copy.content, name, false, true)) throw new Error('暂时无法打开标准资料，原候选已保留。');
      this.modes[kind] = 'structured';
      this.refreshNavigation();
      const root = this.paneRoot(kind === 'Actor' ? 'actor' : 'item');
      const editor = root?.querySelector<HTMLDetailsElement>('[data-document-source-editor]');
      if (editor) editor.open = true;
      root?.querySelector<HTMLTextAreaElement>('textarea[name="source"]')?.focus();
      environment.ui?.notifications?.info?.('已打开独立副本。修改后请重新预览，回到 AI 整理仍可查看原候选。');
    }

    private async openLibraryDocument(source: ForgeSourceLibrarySourceV1, blueprint: boolean): Promise<boolean> {
      if (this.locked()) return false;
      const kind = source.objectKind;
      const target = kind === 'actor' ? 'Actor' : 'Item';
      if (target === 'Item' && !this.canOpenItems()) {
        this.report(new Error('当前世界无法载入物品或法术。'));
        return false;
      }
      const pane = this.panes[target === 'Actor' ? 'actor' : 'item'] as StandardPane;
      const hasDraft = kind === 'spell'
        ? Boolean(this.spell.sourceText || this.spell.originalText)
        : pane.hasStandardDraft(blueprint);
      if (hasDraft) {
        const dialog = foundryGlobal?.applications?.api?.DialogV2;
        if (!dialog?.confirm) throw new Error('无法确认替换，已保留编辑器中的草稿。');
        if (!await dialog.confirm({ window: { title: '替换编辑器草稿？' }, modal: true,
          content: '<p>载入这份资料会替换目标编辑器中的草稿和预览。其他类型的草稿会保留。</p>' })) return false;
      }
      if (this.locked() || this.records !== 'saved') return false;
      const loaded = kind === 'spell'
        ? source.rawSource ? this.spell.loadSource(source.rawSource, source.sourceLabel, source.original)
          : this.spell.loadText(source.original!, source.sourceLabel)
        : pane.loadStandardSource(source.rawSource, source.sourceLabel, blueprint);
      if (!loaded) return false;
      this.records = undefined;
      this.directory = target;
      this.object = kind === 'spell' ? 'Spell' : target;
      if (kind !== 'spell') this.modes[target] = blueprint ? 'blueprint' : 'structured';
      this.refreshNavigation();
      return true;
    }

    private async openOtherLibrarySource(directory: Directory, id: string): Promise<boolean> {
      if (this.locked()) return false;
      if (directory === 'Item' && !this.canOpenItems()) {
        this.report(new Error('当前世界无法打开物品资料。'));
        return false;
      }
      const pane = this.panes[directory === 'Actor' ? 'actorIntake' : 'itemIntake'] as RecordsPane;
      if (!await pane.openSavedSource(id)) return false;
      this.records = undefined;
      this.object = this.directory = directory;
      this.modes[directory] = 'ai';
      this.refreshNavigation();
      return true;
    }

    private leavePane(): boolean {
      if (this.pendingQuickEdit()) return false;
      if (this.locked()) {
        this.report(new Error('当前资料正在保存或提交，请等回读完成后切换。'));
        return false;
      }
      const current = this.activePane;
      if (current === 'spell') { this.spell.suspend(); return true; }
      if (current === 'gear') return true;
      if (this.records) return true;
      return this.panes[current].suspend();
    }

    async close(options?: unknown) {
      if (this.locked()) {
        this.report(new Error('当前资料正在保存或提交，完成前不能关闭工作台。'));
        return this;
      }
      const dirty = [this.pendingQuickEdit() && '快速编辑', this.spell.hasUnsavedDraft && '法术', this.gear.hasDraft && '物品构建或编辑',
        (this.panes.actor as StandardPane).hasUnsavedBlueprint?.() && '生物蓝图',
        (this.panes.actor as StandardPane).hasUnsavedStandard() && '标准生物',
        (this.panes.item as StandardPane).hasUnsavedStandard() && '标准物品'].filter(Boolean).join('、');
      if (dirty) {
        const dialog = foundryGlobal?.applications?.api?.DialogV2;
        if (!dialog?.confirm) {
          this.report(new Error(dirty + '草稿尚未保存。请先保存或清空资料后再关闭。'));
          return this;
        }
        try {
          const close = await dialog.confirm({ window: { title: '放弃未保存的' + dirty + '草稿？' }, modal: true,
            content: '<p>关闭工作台会丢失尚未保存的' + dirty + '。取消后可回到编辑器保存。</p>' });
          if (close !== true || this.locked()) return this;
        } catch { return this; }
      }
      this.unsubscribeSession?.();
      this.element?.removeEventListener('forge-quick-change', this.syncQuickEdit);
      this.element?.removeEventListener('click', this.guardQuickEdit, true);
      this.unsubscribeSession = undefined;
      this.spell.dispose();
      this.gear.dispose();
      for (const pane of Object.values(this.panes)) await pane.dispose();
      return super.close(options);
    }

    private pendingQuickEdit(): HTMLElement | null {
      return this.paneRoot(this.activePane)?.querySelector<HTMLElement>('[data-quick-dirty="true"]') ?? null;
    }

    private readonly guardQuickEdit = (event: Event) => {
      const target = event.target as HTMLElement;
      if (!target.closest('button, input, textarea, select, summary') || target.closest('[data-candidate-editor]')) return;
      const pending = this.pendingQuickEdit();
      if (!pending) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      pending.querySelector<HTMLButtonElement>('[data-quick-apply]')?.focus();
      this.report(new Error('快速编辑里还有修改，请先应用或取消。'));
    };

    private readonly syncQuickEdit = () => {
      const pane = this.paneRoot(this.activePane);
      if (!pane) return;
      const dirty = Boolean(this.pendingQuickEdit());
      // Keep the quick-edit controls and the scrollable preview usable during editing.
      pane.querySelectorAll<HTMLElement>('textarea, input, select, button').forEach(control => {
        if (control.closest('[data-candidate-editor]')) return;
        if (dirty && !control.inert) {
          control.inert = true;
          control.dataset.quickInert = '';
        } else if (!dirty && control.dataset.quickInert !== undefined) {
          control.inert = false;
          delete control.dataset.quickInert;
        }
      });
    };

    private paneRoot(key: string): HTMLElement | null {
      return (this.element as HTMLElement | undefined)?.querySelector(`[data-application-part="${key}"]`) ?? null;
    }
    private locked(): boolean {
      return Boolean(this.spell?.locked || this.gear?.locked || Object.values(this.panes ?? {}).some(pane => pane.workspaceState().locked));
    }
    private synchronizeFormalMode(): void {
      if (this.activePane !== 'actor') return;
      const input = this.paneRoot('actor')?.querySelector<HTMLSelectElement>('[name="mode"]');
      if (!input || input.value === this.modes.Actor) return;
      input.value = this.modes.Actor;
      const EventClass = input.ownerDocument.defaultView?.Event ?? Event;
      input.dispatchEvent(new EventClass('change', { bubbles: true }));
    }
    private refreshNavigation(): void {
      const root = this.element as HTMLElement | undefined;
      if (!root) return;
      const locked = this.locked();
      const settings = readForgeSessionSettings();
      const ready = isForgeSessionConnectionReady();
      const notice = root.querySelector<HTMLElement>('[data-workspace-connection-notice]');
      const guidance = root.querySelector<HTMLElement>('[data-workspace-connection-guidance]');
      const connection = root.querySelector<HTMLElement>('[data-workspace-connection-summary]');
      const settingsButton = root.querySelector<HTMLButtonElement>('.forge-workspace-tools [data-workspace-connection]');
      const ai = !this.records && this.activePane === this.intakeKey;
      const help = root.querySelector<HTMLElement>('[data-workspace-help]');
      if (help) help.textContent = this.records === 'saved' ? '资料库按世界和用户保存。打开资料可查看版本，载入后再编辑。'
        : this.records === 'batch' ? '批量处理支持生物和物品。先核对各项预览，再勾选创建。'
        : this.object === 'Spell' ? '每次制作一条法术。粘贴原文用 AI 整理，或直接预览标准资料。'
        : this.activePane === 'gear' ? this.modes.Item === 'modify'
          ? '先载入世界物品。只添加或修改选中的活动与效果，可在预览后应用到原卡或另存。'
          : '填写物品资料，组合活动与效果。检查充能、目标和自动化范围后再创建。'
        : this.object === 'Item' ? ai ? '粘贴物品原文或读取文字 PDF。核对豁免、充能与施法后创建新卡。'
          : '用标准资料新建物品。核对豁免、充能和活动，不会覆盖已有物品。'
        : ai ? '单只生物用原文或文字 PDF。包含关联成员或需要导入文件时，打开“生物与召唤物”。'
          : this.modes.Actor === 'blueprint' ? '从基础数据开始，添加特性与动作。带召唤物的完整原文请用“生物与召唤物”。'
            : '粘贴或选择标准生物资料后预览。普通规则原文请用“AI 整理”。';
      if (notice) notice.hidden = ready || !ai;
      if (settingsButton) settingsButton.hidden = !ready || !ai;
      if (guidance) guidance.textContent = ready ? '' : forgeConnectionSetupMessage(settings);
      if (connection) {
        connection.hidden = !ready || !ai;
        connection.textContent = ready ? 'AI 已连接' : '';
        connection.title = connection.textContent;
      }
      root.querySelectorAll<HTMLButtonElement>('[data-workspace-object]').forEach(button => {
        button.setAttribute('aria-pressed', String(!this.records && button.dataset.workspaceObject === this.object));
        button.disabled = locked;
      });
      const library = root.querySelector<HTMLButtonElement>('[data-workspace-library]');
      if (library) { library.setAttribute('aria-pressed', String(this.records === 'saved')); library.disabled = locked; }
      const batch = root.querySelector<HTMLButtonElement>('[data-workspace-batch]');
      if (batch) { batch.setAttribute('aria-pressed', String(this.records === 'batch')); batch.disabled = locked; }
      const method = root.querySelector<HTMLElement>('[data-workspace-method]');
      if (method) method.hidden = Boolean(this.records) || this.object === 'Spell';
      root.querySelectorAll<HTMLButtonElement>('[data-forge-mode]:not([data-workspace-object])').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.forgeMode === this.modes[this.directory]));
        button.hidden = (button.dataset.forgeMode === 'blueprint' && this.object !== 'Actor')
          || (['gear', 'modify'].includes(button.dataset.forgeMode ?? '') && this.object !== 'Item');
        button.disabled = locked;
      });
      for (const key of [...paneKeys, 'spell', 'gear'] as const) {
        const pane = this.paneRoot(key);
        if (pane) pane.hidden = key !== this.activePane;
      }
      const key = this.activePane;
      const active = this.paneRoot(key);
      if (active && key === 'gear') this.gear.mount(active, this.modes.Item === 'modify' ? 'modify' : 'gear');
      if (active && (key === 'actor' || key === 'item' || key === 'spell')) {
        connectCandidateEditor(active, key, locked || (key === 'spell' && this.spell.processing));
        if (active.querySelector('[data-quick-inert]')) this.syncQuickEdit();
      }
      const destination = this.paneRoot(this.activePane)?.querySelector<HTMLElement>('[data-forge-destination="Spell"]');
      if (destination) destination.textContent = describeForgeWorldFolder(environment.game, 'Spell');
      const encounter = root.querySelector<HTMLButtonElement>('[data-workspace-encounter]');
      if (encounter) encounter.disabled = locked;
    }
    private report(error: unknown): void {
      environment.ui?.notifications?.error?.(error instanceof Error ? error.message : String(error));
    }
  };
}
