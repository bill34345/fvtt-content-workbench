import { displayName } from '@fvtt-json-generator/models/display-name';
import { analyzePlaintextActorSource } from '@fvtt-json-generator/forge-browser-runtime/plaintext';
import { nativeProjectionForGame } from './nativeProjection';
import { downloadTextFile } from './downloadTextFile';
import { describeForgeWorldFolder } from './worldFolder';
import { checkDuplicate } from './duplicateReview';
import {
  BROWSER_MAX_CONCURRENT_ACTOR_JOBS,
  buildForgeActorRequest,
  convertFinalActorSource,
  prepareForgeFinalSource,
} from '@fvtt-json-generator/forge-browser-runtime';
import {
  convertRawActorSourceWithAi,
  createBrowserAiProvider,
  type BrowserActorIntakeResult,
  type BrowserActorIntakeStageResult,
} from '@fvtt-json-generator/forge-browser-runtime/ai';
import { normalizeForgeProviderConnection } from '@fvtt-json-generator/forge-browser-runtime/provider-connections';
import {
  decodeForgeActorResponse,
  readForgeSourceId,
  type ForgeActorResponse,
  type ForgeSourceId,
} from '@fvtt-json-generator/forge-gateway-protocol';
import {
  assertExactRuntime,
  assertGm,
  createAcceptedForgeActor,
  EXPECTED_FOUNDRY_VERSION,
  EXPECTED_SYSTEM_VERSION,
  type ForgeActorCreateResult,
} from './runtime';
import { readForgeSessionSettings, subscribeForgeSessionSettings } from './settings';
import { claimForgeAiJob, releaseForgeAiJob } from './aiJobGate';
import { confirmDiscardDraft, createForgePaneBase, type ForgePaneBinding, type ForgePaneState } from './workspacePane';
import { renderActorStatblock, renderBlueprintDraftStatblock } from './actorStatblock';
import { readWorldModuleSnapshot } from './moduleCompatibility';
import { CreatureAbilityPanel } from './creatureAbilityPanel';
import {
  bindBlueprintComponents,
  componentToCore, coreComponentToDraft, scalarString, parseBlueprintInteger, changeComponentList,
  createBlueprintComponent,
  DEFENSE_KEYS,
  DEFENSE_LABELS,
  createEmptyBlueprintDraft,
  describeBlueprintDiff,
  readBlueprintDraft,
  renderBlueprintComponents,
  writeBlueprintDraft,
  type BlueprintComponentDraft,
  type BlueprintComponentKind,
  type ComponentCommand,
  type BlueprintDraft,
} from './creatureBlueprintEditor';
import {
  ManagedForgeSourceLibrary,
  searchForgeSourceLibrary,
  type ForgeSourceLibrarySearchResult,
  type ForgeSourceLibraryV1,
} from '@fvtt-json-generator/forge-browser-runtime/source-library';
import { IndexedDbForgeSourceLibraryStore } from '@fvtt-json-generator/forge-browser-runtime/source-library-indexed-db';
import {
  createCreatureBlueprint,
  decodeCreatureBlueprint,
  deriveCreatureBlueprint,
  diffCreatureBlueprintFields,
  parseCreatureBlueprintSource,
  renderCreatureBlueprintSource,
  type CreatureBlueprintV1,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';

type ForgeActorMode = 'structured' | 'blueprint' | 'ai';

export interface ForgeApplicationEnvironment {
  game: any;
  ui?: any;
  foundry?: any;
  window?: { addEventListener?: (event: string, callback: (event: any) => void) => void; removeEventListener?: (event: string, callback: (event: any) => void) => void };
  hooks?: { on?: (event: string, callback: (...args: any[]) => void) => unknown; off?: (event: string, id: unknown) => void };
  sourceLibrary?: ManagedForgeSourceLibrary;
  pane?: ForgePaneBinding;
  services?: Partial<ForgeApplicationServices>;
}

export interface ForgeApplicationServices {
  convertFinalActorSource: typeof convertFinalActorSource;
  convertRawActorSourceWithAi: typeof convertRawActorSourceWithAi;
  createBrowserAiProvider: typeof createBrowserAiProvider;
  createAcceptedForgeActor: typeof createAcceptedForgeActor;
  /** Core browser-runtime blueprint contracts are injected to keep this UI testable. */
  createCreatureBlueprint: typeof createCreatureBlueprint;
  decodeCreatureBlueprint: typeof decodeCreatureBlueprint;
  renderCreatureBlueprintSource: typeof renderCreatureBlueprintSource;
  parseCreatureBlueprintSource: typeof parseCreatureBlueprintSource;
  deriveCreatureBlueprint: typeof deriveCreatureBlueprint;
  diffCreatureBlueprintFields: typeof diffCreatureBlueprintFields;
}

const DEFAULT_SERVICES: ForgeApplicationServices = {
  convertFinalActorSource,
  convertRawActorSourceWithAi,
  createBrowserAiProvider,
  createAcceptedForgeActor,
  createCreatureBlueprint,
  decodeCreatureBlueprint,
  renderCreatureBlueprintSource,
  parseCreatureBlueprintSource,
  deriveCreatureBlueprint,
  diffCreatureBlueprintFields,
};

const activeGenerationOwners = new Set<object>();

export function createForgeActorApplicationClass(environment: ForgeApplicationEnvironment): any {
  const foundryGlobal = environment.foundry ?? (globalThis as any).foundry;
  const ApplicationV2 = foundryGlobal?.applications?.api?.ApplicationV2;
  const HandlebarsApplicationMixin = foundryGlobal?.applications?.api?.HandlebarsApplicationMixin;
  if (!ApplicationV2 || typeof HandlebarsApplicationMixin !== 'function') {
    throw new Error('Foundry 14 ApplicationV2 and HandlebarsApplicationMixin are required.');
  }
  const Base = environment.pane ? createForgePaneBase() : HandlebarsApplicationMixin(ApplicationV2);
  return class ForgeActorApplication extends Base {
    static DEFAULT_OPTIONS = {
      id: 'fvtt-json-forge-actor',
      classes: ['fvtt-json-forge', 'forge-actor-window'],
      position: { width: 1440, height: 900 },
      window: { title: 'Forge · 生物工作台', resizable: true },
    };

    static PARTS = {
      form: { template: 'modules/fvtt-json-forge/templates/forge-actor.hbs' },
    };

    private response?: ForgeActorResponse;
    private intake?: BrowserActorIntakeResult;
    private stageProgress: BrowserActorIntakeStageResult[] = [];
    private controller?: AbortController;
    private generationRevision = 0;
    private sourceSnapshot?: string;
    private standardIdentity?: { text: string; id: ForgeSourceId };
    private standardDirty = false;
    private savingSource = false;
    private creating = false;
    private readingFile = false;
    private statusMessage = '';
    private errorMessage = '';
    private created?: ForgeActorCreateResult;
    private unsubscribeConnection?: () => void;
    private connectionSettingsIdentity = '';
    private blueprintDraft: BlueprintDraft = createEmptyBlueprintDraft();
    private blueprintCore?: CreatureBlueprintV1;
    private blueprintParentCore?: CreatureBlueprintV1;
    private blueprintInitialized = false;
    private blueprintSource = '';
    private blueprintGenerationSnapshot?: string;
    private blueprintDirty = false;
    private beforeAbilityInsert?: ForgeActorResponse;
    private readonly abilities = new CreatureAbilityPanel(environment.game, foundryGlobal, {
      active: () => this.activeMode === 'blueprint' && !this.creating && !this.blueprintLibraryMutation
        && environment.pane?.active() !== false,
      components: () => this.blueprintDraft.components,
      changed: () => environment.pane?.changed(),
      insert: cards => {
        const root = this.element as HTMLElement;
        this.beforeAbilityInsert = this.response;
        this.blueprintDraft.components.push(...cards);
        this.blueprintDirty = true;
        this.blueprintOperationRevision++;
        this.created = undefined;
        this.errorMessage = '';
        this.statusMessage = '能力已加入蓝图，请重新预览生物。';
        this.invalidateCurrentPreview(root);
        renderBlueprintComponents(root, this.blueprintDraft.components);
        this.abilities.renderSources();
        if (cards[0]) focusComponent(root, cards[0].id);
      },
    });
    private blueprintLibraryState?: Readonly<ForgeSourceLibraryV1>;
    private blueprintLibraryLoading = false;
    private blueprintLibraryMutation = false;
    private blueprintLibraryQuery = '';
    private blueprintLibraryUnsubscribe?: () => void;
    private readonly ownsSourceLibrary: boolean;
    private sourceLibrary?: ManagedForgeSourceLibrary;
    private boundSourceLibraryScope?: string;
    private blueprintOperationRevision = 0;
    private blueprintTab: 'basic' | 'abilities' | 'variant' = 'basic';
    private activeMode?: ForgeActorMode;
    private readonly modeDrafts: Record<'structured' | 'ai', { source: string; displayName: string }> = {
      structured: { source: '', displayName: '' },
      ai: { source: '', displayName: '' },
    };
    private readonly availabilityHooks: Array<{ event: string; id: unknown }> = [];
    private pageGuardRegistered = false;
    private readonly guardPageTeardown = (event: any) => {
      if (!this.creating) return;
      event?.preventDefault?.();
      if (event) event.returnValue = '';
    };
    private readonly services: ForgeApplicationServices = { ...DEFAULT_SERVICES, ...(environment.services ?? {}) };

    constructor(...args: any[]) {
      super(...args);
      this.sourceLibrary = environment.sourceLibrary;
      this.ownsSourceLibrary = environment.sourceLibrary === undefined;
    }

    async _prepareContext() {
      return {};
    }

    workspaceState(): ForgePaneState {
      return { stage: this.created ? 'created' : this.response ? 'review' : 'input',
        locked: this.creating || this.blueprintLibraryMutation || this.savingSource || this.abilities.busy };
    }

    hasUnsavedBlueprint(): boolean { return this.blueprintDirty || this.abilities.dirty; }
    hasUnsavedStandard(): boolean { return this.standardDirty; }

    hasStandardDraft(blueprint = false): boolean {
      if (blueprint) return this.blueprintDirty || Boolean(this.blueprintSource);
      return Boolean(this.modeDrafts.structured.source.trim() || this.modeDrafts.structured.displayName.trim());
    }

    loadStandardSource(source: string, name: string, blueprint = false, edited = false): boolean {
      const root = this.element as HTMLElement | undefined;
      const mode = root?.querySelector<HTMLSelectElement>('[name="mode"]');
      if (!root || !mode || this.workspaceState().locked) return false;
      assertGm(environment.game);
      assertExactRuntime(environment.game);
      const parsed = blueprint ? this.services.parseCreatureBlueprintSource(source) : undefined;
      this.cancel();
      this.response = undefined;
      this.intake = undefined;
      this.sourceSnapshot = undefined;
      this.created = undefined;
      this.stageProgress = [];
      mode.value = blueprint ? 'blueprint' : 'structured';
      const EventClass = mode.ownerDocument.defaultView?.Event ?? Event;
      mode.dispatchEvent(new EventClass('change'));
      if (parsed) this.applyBlueprint(root, parsed, source);
      else {
        this.standardDirty = edited;
        this.standardIdentity = undefined;
        this.modeDrafts.structured = { source, displayName: name };
        this.restoreModeDraft(root, 'structured');
      }
      this.statusMessage = edited ? '已载入编辑副本，请核对后预览或保存。' : '已从资料库载入，请重新预览。';
      this.errorMessage = '';
      this.renderResult(root);
      return true;
    }

    private async saveStandardSource(root: HTMLElement): Promise<void> {
      const save = environment.pane?.saveStandardSource;
      const input = root.querySelector<HTMLTextAreaElement>('[name="source"]');
      if (!save || !input?.value.trim() || this.activeMode !== 'structured' || this.workspaceState().locked
        || this.controller || this.readingFile || !environment.pane?.active()) return;
      try {
        assertGm(environment.game);
        assertExactRuntime(environment.game);
        const revision = this.generationRevision;
        const text = input.value.trim();
        const id = this.standardIdentity?.text === text ? this.standardIdentity.id : undefined;
        const source = prepareForgeFinalSource(input.value, id).content;
        const previewName = valueOf(root, 'displayName') || 'Forge Actor';
        if (this.sourceSnapshot === JSON.stringify({ mode: 'structured', source: text, displayName: previewName })) {
          this.sourceSnapshot = JSON.stringify({ mode: 'structured', source: source.trim(), displayName: previewName });
        }
        input.value = source;
        this.captureModeDraft(root);
        this.savingSource = true;
        this.renderResult(root);
        const name = valueOf(root, 'displayName') || /^(?:名称:|#+)\s*([^\r\n]+)/mu.exec(text)?.[1] || '未命名生物';
        await save(source, name);
        if (this.generationRevision === revision) this.standardDirty = false;
        this.notify('info', '生物资料已保存到资料库。');
      } catch (error) {
        this.notify('error', messageOf(error));
      } finally {
        this.savingSource = false;
        this.renderResult((this.element as HTMLElement | undefined) ?? root);
      }
    }

    invalidateWorkspaceCandidate(): boolean {
      if (this.workspaceState().locked) return false;
      this.cancel();
      this.created = undefined;
      this.statusMessage = this.response?'已保留此前生成的 Actor；编辑内容将用于下一次生成。':'';
      this.errorMessage = '';
      const root = this.element as HTMLElement | undefined;
      if (root) this.renderResult(root);
      return true;
    }

    private normalizeMode(value: string): ForgeActorMode {
      return value === 'blueprint' || value === 'ai' ? value : 'structured';
    }

    private captureModeDraft(root: HTMLElement, mode = this.activeMode): void {
      if (mode !== 'structured' && mode !== 'ai') return;
      this.modeDrafts[mode] = {
        source: inputValue(root, 'source'),
        displayName: inputValue(root, 'displayName'),
      };
    }

    private restoreModeDraft(root: HTMLElement, mode: 'structured' | 'ai'): void {
      const source = root.querySelector('[name="source"]') as HTMLTextAreaElement | null;
      const displayName = root.querySelector('[name="displayName"]') as HTMLInputElement | null;
      if (source) source.value = this.modeDrafts[mode].source;
      if (displayName) displayName.value = this.modeDrafts[mode].displayName;
    }

    private activateBlueprintDraft(root: HTMLElement): void {
      if (!this.blueprintInitialized) {
        this.abilities.resetSource();
        const displayName = valueOf(root, 'displayName');
        try {
          const initial = this.services.createCreatureBlueprint();
          this.blueprintCore = initial;
          this.blueprintDraft = coreToBlueprintDraft(initial);
          if (displayName) this.blueprintDraft.name = displayName;
        } catch {
          this.blueprintDraft = createEmptyBlueprintDraft();
          this.blueprintDraft.name = displayName;
        }
        this.blueprintInitialized = true;
        this.blueprintDirty = false;
        writeBlueprintDraft(root, this.blueprintDraft, false);
      }
      this.renderBlueprintEditor(root, true);
    }

    private bindBlueprintEditor(root: HTMLElement, invalidate: () => void): void {
      for (const name of [
        'blueprintSize', 'blueprintType', 'blueprintAlignment', 'blueprintArmorClass', 'blueprintHitPoints',
        'blueprintSpeed', 'blueprintCr', 'blueprintScore-str', 'blueprintScore-dex', 'blueprintScore-con',
        'blueprintScore-int', 'blueprintScore-wis', 'blueprintScore-cha', 'blueprintVariantName',
      ]) {
        const input = root.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
        if (!input) continue;
        const update = () => {
          if (valueOf(root, 'mode') !== 'blueprint') return;
          this.blueprintDirty = true;
          invalidate();
        };
        input.oninput = update;
        input.onchange = update;
      }
      const defenses = root.querySelector<HTMLElement>('[data-blueprint-defenses]');
      if (defenses) defenses.onchange = () => {
        if (this.activeMode !== 'blueprint' || this.creating) return;
        this.blueprintDirty = true;
        invalidate();
      };
      bindBlueprintComponents(root, (id, patch) => {
        if (this.activeMode !== 'blueprint' || this.creating) return;
        const component = this.blueprintDraft.components.find(entry => entry.id === id);
        if (!component) return;
        if (Object.entries(patch).every(([key, value]) => component[key as keyof BlueprintComponentDraft] === value)) return;
        Object.assign(component, patch);
        this.blueprintDirty = true;
        invalidate();
      }, (id, command) => this.editComponentList(root, id, command, invalidate));
    }

    private editComponentList(root: HTMLElement, id: string, command: ComponentCommand, invalidate: () => void): void {
      if (this.activeMode !== 'blueprint' || this.creating) return;
      const { components } = this.blueprintDraft;
      if (command === 'store') {
        const card = components.find(c => c.id === id);
        if (card) this.abilities.offerSave(card);
        return;
      }
      const next = changeComponentList(components, id, command);
      if (next === undefined) return;
      this.blueprintDirty = true;
      invalidate();
      renderBlueprintComponents(root, this.blueprintDraft.components);
      const focusId = (components[next] ?? components[next - 1])?.id;
      if (focusId) focusComponent(root, focusId);
      else root.querySelector<HTMLButtonElement>('[data-action="blueprint-add-attack"]')?.focus();
    }

    private renderBlueprintEditor(root: HTMLElement, rebuildComponents = false): void {
      if (valueOf(root, 'mode') !== 'blueprint') return;
      const editor = root.querySelector('[data-blueprint-editor]') as HTMLElement | null;
      if (!editor) return;
      writeBlueprintDraft(root, this.blueprintDraft);
      this.abilities.renderSources();
      if (rebuildComponents) renderBlueprintComponents(root, this.blueprintDraft.components);
      const parent = root.querySelector('[data-blueprint-parent]') as HTMLElement | null;
      const variant = root.querySelector('[data-blueprint-variant]') as HTMLElement | null;
      const variantUnavailable = !this.blueprintInitialized || !this.blueprintCore;
      if (variant) variant.hidden = variantUnavailable;
      const variantEmpty = root.querySelector('[data-blueprint-variant-empty]') as HTMLElement | null;
      if (variantEmpty) variantEmpty.hidden = !variantUnavailable;
      if (parent) {
        parent.hidden = !this.blueprintDraft.parent;
        parent.textContent = this.blueprintDraft.parent
          ? `原蓝图：${this.blueprintDraft.parent.name || "未命名蓝图"}`
          : '';
      }
      const diff = root.querySelector('[data-blueprint-diff]') as HTMLElement | null;
      if (diff) {
        diff.hidden = !this.blueprintDraft.parent;
        diff.textContent = describeBlueprintDiff(this.blueprintDraft);
      }
      this.renderBlueprintLibrary(root);
      this.renderResult(root);
    }

    private selectBlueprintTab(root: HTMLElement, tab: typeof this.blueprintTab, focus = false): void {
      this.blueprintTab = tab;
      if (typeof root.querySelectorAll !== 'function') return;
      for (const button of root.querySelectorAll<HTMLButtonElement>('[data-blueprint-tab]')) {
        const selected = button.dataset.blueprintTab === tab;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (selected && focus) button.focus();
      }
      for (const panel of root.querySelectorAll<HTMLElement>('[data-blueprint-panel]')) {
        panel.hidden = panel.dataset.blueprintPanel !== tab;
      }
    }

    private invalidateCurrentPreview(root: HTMLElement): void {
      if (this.creating) return;
      this.generationRevision += 1;
      this.blueprintGenerationSnapshot = undefined;
      this.controller?.abort();
      this.updateBlueprintSource(root);
      this.renderResult(root);
    }

    private addBlueprintComponent(root: HTMLElement, kind: BlueprintComponentKind, invalidate: () => void): void {
      if (valueOf(root, 'mode') !== 'blueprint' || this.creating) return;
      const component = createBlueprintComponent(kind);
      this.blueprintDraft.components.push(component);
      this.blueprintDirty = true;
      invalidate();
      renderBlueprintComponents(root, this.blueprintDraft.components);
      focusComponent(root, component.id);
    }

    private deriveBlueprint(root: HTMLElement): void {
      if (valueOf(root, 'mode') !== 'blueprint' || this.creating) return;
      const name = valueOf(root, 'blueprintVariantName') || valueOf(root, 'displayName');
      if (!name) return void this.notify('error', '请先填写新变体名称。');
      try {
        const parent = this.toCoreBlueprint(root);
        const derived = this.services.deriveCreatureBlueprint(parent, name);
        this.blueprintParentCore = parent;
        this.blueprintCore = derived;
        this.blueprintDraft = coreToBlueprintDraft(derived);
        this.abilities.resetSource();
        this.blueprintInitialized = true;
        this.blueprintDirty = true;
        writeBlueprintDraft(root, this.blueprintDraft, false);
        this.invalidateCurrentPreview(root);
        this.renderBlueprintEditor(root, true);
        this.notify('info', '已派生独立蓝图来源；请重新生成预览。');
      } catch (error) {
        this.showBlueprintError(root, error);
      }
    }

    private showBlueprintError(root: HTMLElement, error: unknown): void {
      const message = messageOf(error);
      const problem = locateBlueprintError(root, message);
      this.errorMessage = problem?.message ?? message;
      this.renderResult(root);
      this.notify('error', this.errorMessage);
      if (!problem?.field) return;
      this.selectBlueprintTab(root, problem.tab);
      problem.field.setAttribute('aria-invalid', 'true');
      problem.field.focus();
    }

    private updateBlueprintSource(root: HTMLElement): void {
      if (valueOf(root, 'mode') !== 'blueprint') return;
      try {
        this.prepareBlueprintSource(root);
      } catch {
        // Incomplete drafts can still be edited; explicit actions report validation errors.
      }
    }

    private toCoreBlueprint(root: HTMLElement): CreatureBlueprintV1 {
      const draft = readBlueprintDraft(root, this.blueprintDraft);
      this.blueprintDraft = draft;
      const current = asRecord(this.blueprintCore);
      let sourceId = typeof current.sourceId === 'string' ? current.sourceId : draft.sourceId;
      if (!sourceId) sourceId = asRecord(this.services.createCreatureBlueprint()).sourceId;
      const components = draft.components.map(componentToCore);
      const candidate: Record<string, unknown> = {
        schema: current.schema,
        version: current.version,
        sourceId,
        name: draft.name,
        size: draft.size,
        type: draft.type,
        alignment: draft.alignment,
        ac: parseBlueprintInteger(draft.armorClass),
        hp: parseBlueprintInteger(draft.hitPoints),
        speed: parseBlueprintInteger(draft.speed),
        abilities: Object.fromEntries(Object.entries(draft.abilities).map(([key, value]) => [key, parseBlueprintInteger(value)])),
        cr: parseChallengeRating(draft.challengeRating),
        ...Object.fromEntries(DEFENSE_KEYS.filter(key => draft.defenses[key].length).map(key => [key, draft.defenses[key]])),
        components,
      };
      const lineage = asRecord(current.lineage);
      if (Object.keys(lineage).length > 0) {
        const reconstructedParent = reconstructLineageParent(current);
        const parent = this.blueprintParentCore ?? (reconstructedParent ? this.services.decodeCreatureBlueprint(reconstructedParent) : undefined);
        if (parent) {
          const candidateCore = this.services.decodeCreatureBlueprint(candidate);
          const changes = this.services.diffCreatureBlueprintFields(parent, candidateCore);
          candidate.lineage = {
            parentSourceId: lineage.parentSourceId,
            parentSourceHash: lineage.parentSourceHash,
            changes,
          };
        } else throw new TypeError('无法安全恢复蓝图父来源差异；请从父来源重新派生。');
      }
      const decoded = this.services.decodeCreatureBlueprint(candidate);
      if (decoded.lineage) {
        this.blueprintDraft.parent = {
          sourceId: decoded.lineage.parentSourceId,
          sourceHash: decoded.lineage.parentSourceHash,
          name: this.blueprintDraft.parent?.name ?? '',
        };
        this.blueprintDraft.diff = formatLineageChanges(decoded.lineage.changes);
      } else {
        this.blueprintDraft.parent = undefined;
        this.blueprintDraft.diff = undefined;
      }
      return decoded;
    }

    private prepareBlueprintSource(root: HTMLElement): string {
      try {
        const core = this.toCoreBlueprint(root);
        const source = this.services.renderCreatureBlueprintSource(core);
        this.blueprintCore = core;
        this.blueprintSource = source;
        return source;
      } catch (error) {
        this.blueprintSource = '';
        this.blueprintGenerationSnapshot = undefined;
        throw error;
      }
    }

    _onRender(_context: unknown, _options: unknown) {
      const root = this.element as HTMLElement | undefined;
      if (!root) return;
      const mode = root.querySelector('[name="mode"]') as HTMLSelectElement | null;
      const blueprintEditor = root.querySelector('[data-blueprint-editor]') as HTMLElement | null;
      const hadActiveMode = this.activeMode !== undefined;
      const resolvedMode = this.normalizeMode(this.activeMode ?? mode?.value ?? 'structured');
      this.activeMode = resolvedMode;
      if (mode) mode.value = resolvedMode;
      const refreshModeVisibility = () => {
        if (blueprintEditor && mode) blueprintEditor.hidden = mode.value !== 'blueprint';
        root.setAttribute?.('data-mode', mode?.value ?? 'structured');
        const library = root.querySelector('[data-blueprint-library]') as HTMLElement | null;
        if (library) library.hidden = mode?.value !== 'blueprint';
        const tabs = root.querySelector('[data-blueprint-tabs]') as HTMLElement | null;
        if (tabs) tabs.hidden = mode?.value !== 'blueprint';
        const notes = root.querySelector('[data-nonblueprint-notes]') as HTMLElement | null;
        if (notes) notes.hidden = mode?.value === 'blueprint';
        const structuredSource = root.querySelector('[data-structured-source]') as HTMLElement | null;
        if (structuredSource && mode) structuredSource.hidden = mode.value === 'blueprint';
        const structuredFile = root.querySelector('[data-structured-file]') as HTMLElement | null;
        if (structuredFile && mode) structuredFile.hidden = mode.value === 'blueprint';
        this.selectBlueprintTab(root, this.blueprintTab);
      };
      const invalidatePreview = () => {
        if (this.creating) return;
        this.generationRevision += 1;
        this.blueprintOperationRevision += 1;
        this.blueprintGenerationSnapshot = undefined;
        root.querySelector('[aria-invalid="true"]')?.removeAttribute('aria-invalid');
        this.controller?.abort();
        this.created = undefined;
        this.readingFile = false;
        this.statusMessage = this.response?'已保留此前生成的 Actor；编辑内容将用于下一次生成。':'';
        this.errorMessage = '';
        if (valueOf(root, 'mode') === 'blueprint') {
          this.updateBlueprintSource(root);
          this.abilities.renderSources();
          const diff = root.querySelector<HTMLElement>('[data-blueprint-diff]');
          if (diff && this.blueprintDraft.parent) diff.textContent = describeBlueprintDiff(this.blueprintDraft);
        }
        this.renderResult(root);
      };
      const editSource = () => {
        this.captureModeDraft(root, this.activeMode);
        if (this.activeMode === 'structured') this.standardDirty = this.hasStandardDraft();
      };
      if (mode) mode.onchange = () => {
        const previousMode = this.activeMode;
        if (previousMode) this.captureModeDraft(root, previousMode);
        this.activeMode = this.normalizeMode(mode.value);
        if (this.activeMode === 'blueprint') this.activateBlueprintDraft(root);
        else if (this.activeMode === 'structured' || this.activeMode === 'ai') this.restoreModeDraft(root, this.activeMode);
        refreshModeVisibility();
        invalidatePreview();
      };
      const source = root.querySelector('[name="source"]') as HTMLTextAreaElement | null;
      const displayName = root.querySelector('[name="displayName"]') as HTMLInputElement | null;
      if (source) source.oninput = () => {
        if (mode?.value !== 'blueprint') editSource();
        invalidatePreview();
      };
      if (displayName) displayName.oninput = () => {
        if (mode?.value === 'blueprint') {
          this.blueprintDraft.name = displayName.value;
          this.blueprintDirty = true;
        } else editSource();
        invalidatePreview();
      };
      this.bindBlueprintEditor(root, invalidatePreview);
      this.abilities.mount(root);
      refreshModeVisibility();
      if (mode?.value === 'blueprint') this.activateBlueprintDraft(root);
      else if (hadActiveMode && (resolvedMode === 'structured' || resolvedMode === 'ai')) this.restoreModeDraft(root, resolvedMode);
      else this.captureModeDraft(root, resolvedMode);
      const sourceFile = root.querySelector('[name="sourceFile"]') as HTMLInputElement | null;
      if (sourceFile) sourceFile.onchange = () => this.readSourceFile(root, sourceFile);
      this.registerAvailabilityHooks();
      this.registerPageGuard();
      this.connectionSettingsIdentity = workspaceConnectionIdentity(readForgeSessionSettings());
      if (!this.unsubscribeConnection) this.unsubscribeConnection = subscribeForgeSessionSettings(() => {
        const activeRoot = this.element as HTMLElement | undefined;
        const nextIdentity = workspaceConnectionIdentity(readForgeSessionSettings());
        if (nextIdentity === this.connectionSettingsIdentity) return;
        this.connectionSettingsIdentity = nextIdentity;
        if (activeRoot) this.invalidateWorkspaceCandidate();
      });
      this.bind(root, '[data-action="generate"]', () => void this.generate(root));
      this.bind(root, '[data-action="cancel"]', () => this.cancel());
      this.bind(root, '[data-action="clear"]', async () => {
        const revision = this.generationRevision;
        const label = this.activeMode === 'blueprint' && this.blueprintDirty ? '生物蓝图'
          : this.activeMode === 'structured' && this.standardDirty ? '标准生物资料' : undefined;
        if (label && !await confirmDiscardDraft(foundryGlobal, label, '清空', message => this.notify('error', message))) return;
        if (revision === this.generationRevision && !this.workspaceState().locked) this.clear(root);
      });
      this.bind(root, '[data-action="create"]', () => void this.create());
      this.bind(root, '[data-action="save-standard"]', () => void this.saveStandardSource(root));
      this.bind(root, '[data-action="open-created"]', () => void this.openCreated());
      this.bind(root, '[data-action="blueprint-add-attack"]', () => this.addBlueprintComponent(root, 'attack', invalidatePreview));
      this.bind(root, '[data-action="blueprint-add-save"]', () => this.addBlueprintComponent(root, 'save', invalidatePreview));
      this.bind(root, '[data-action="blueprint-add-trait"]', () => this.addBlueprintComponent(root, 'trait', invalidatePreview));
      this.bind(root, '[data-action="blueprint-add-utility"]', () => this.addBlueprintComponent(root, 'utility', invalidatePreview));
      this.bind(root, '[data-action="blueprint-derive"]', () => this.deriveBlueprint(root));
      this.bind(root, '[data-action="blueprint-library-refresh"]', () => void this.refreshBlueprintLibrary(root, true));
      this.bind(root, '[data-action="blueprint-library-load"]', () => void this.loadBlueprintFromLibrary(root));
      this.bind(root, '[data-action="blueprint-library-save"]', () => void this.saveBlueprintToLibrary(root));
      this.bind(root, '[data-action="blueprint-download"]', () => this.downloadBlueprintSource(root));
      this.bind(root, '[data-action="blueprint-new"]', () => {
        if (this.blueprintWorkspaceDirty(root)) {
          this.notify('error', '新建蓝图前请先保存或点击底部“清除”，避免覆盖未保存编辑。');
          return;
        }
        this.clear(root);
        this.selectBlueprintTab(root, 'basic', true);
      });
      const tabOrder = ['basic', 'abilities', 'variant'] as const;
      for (const tab of tabOrder) {
        const button = root.querySelector(`[data-blueprint-tab="${tab}"]`) as HTMLButtonElement | null;
        if (!button) continue;
        button.onclick = () => this.selectBlueprintTab(root, tab);
        button.onkeydown = (event) => {
          const current = tabOrder.indexOf(tab);
          const next = event.key === 'ArrowRight' ? (current + 1) % tabOrder.length
            : event.key === 'ArrowLeft' ? (current + tabOrder.length - 1) % tabOrder.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? tabOrder.length - 1 : -1;
          if (next < 0) return;
          event.preventDefault();
          this.selectBlueprintTab(root, tabOrder[next]!, true);
        };
      }
      const librarySearch = root.querySelector('[name="blueprintLibrarySearch"]') as HTMLInputElement | null;
      if (librarySearch) librarySearch.oninput = () => {
        this.blueprintLibraryQuery = librarySearch.value;
        this.renderBlueprintLibrary(root);
      };
      const librarySelect = root.querySelector('[name="blueprintLibrarySelect"]') as HTMLSelectElement | null;
      if (librarySelect) librarySelect.onchange = () => this.renderBlueprintLibrary(root);
      this.renderResult(root);
      if (mode?.value === 'blueprint') this.renderBlueprintEditor(root);
      if (mode?.value === 'blueprint' && !this.blueprintLibraryState) void this.refreshBlueprintLibrary(root, false);
    }

    async close(options?: unknown) {
      if (this.abilities.busy) return this;
      if (this.creating) {
        this.notify('error', 'Actor 正在提交并回读；完成前不能关闭 Forge 窗口。');
        return this;
      }
      this.cancel();
      this.unregisterAvailabilityHooks();
      this.abilities.dispose();
      this.unregisterPageGuard();
      this.unsubscribeConnection?.();
      this.unsubscribeConnection = undefined;
      this.blueprintLibraryUnsubscribe?.();
      this.blueprintLibraryUnsubscribe = undefined;
      if (this.ownsSourceLibrary) this.sourceLibrary?.close();
      return super.close(options);
    }

    private async readSourceFile(root: HTMLElement, input: HTMLInputElement): Promise<void> {
      if (this.creating) return;
      const file = input.files?.[0];
      if (!file) return;
      input.value = '';
      const before = this.generationRevision;
      if (this.activeMode === 'structured' && this.standardDirty
        && !await confirmDiscardDraft(foundryGlobal, '标准生物资料', '载入文件', message => this.notify('error', message))) return;
      if (before !== this.generationRevision || this.workspaceState().locked) return;
      this.generationRevision += 1;
      const revision = this.generationRevision;
      this.controller?.abort();
      this.created = undefined;
      this.errorMessage = '';
      this.statusMessage = `正在读取 ${file.name || '资料文件'}…`;
      this.readingFile = true;
      this.renderResult(root);
      try {
        if (!isSupportedSourceFile(file)) throw new Error('请选择 Markdown（.md）或 TXT（.txt）文件。');
        if (typeof file.text !== 'function') throw new Error('当前浏览器不能读取所选来源文件。');
        const sourceText = await file.text();
        if (this.generationRevision !== revision || this.creating) return;
        root = (this.element as HTMLElement | undefined) ?? root;
        const source = root.querySelector('[name="source"]') as HTMLTextAreaElement | null;
        const displayName = root.querySelector('[name="displayName"]') as HTMLInputElement | null;
        if (source) {
          source.value = sourceText;
        }
        if (displayName && (!displayName.value.trim() || this.standardDirty)) displayName.value = sourceFileBaseName(file.name);
        if (this.activeMode === 'structured') {
          this.standardDirty = false;
          this.standardIdentity = undefined;
        }
        this.captureModeDraft(root);
        this.errorMessage = '';
        this.statusMessage = `已读取 ${file.name || '来源文件'}，请检查内容后生成预览。`;
      } catch (error) {
        if (this.generationRevision !== revision || this.creating) return;
        this.errorMessage = messageOf(error);
        this.statusMessage = '文件读取失败，请重新选择来源文件。';
        this.notify('error', this.errorMessage);
      } finally {
        if (this.generationRevision === revision) this.readingFile = false;
        if (this.generationRevision === revision && !this.creating) this.renderResult(root);
      }
    }

    private async generate(root: HTMLElement): Promise<void> {
      if (this.controller || this.creating || this.readingFile || environment.pane?.active() === false) return;
      const mode = valueOf(root, 'mode');
      if (mode === 'ai' && environment.pane) {
        this.notify('error', '普通文本 AI 请从 Actor 工作台运行；候选生成不会自动请求付费审核。');
        return;
      }
      let source = valueOf(root, 'source');
      const displayName = valueOf(root, 'displayName') || 'Forge Actor';
      if (mode === 'blueprint') {
        try {
          source = this.prepareBlueprintSource(root);
        } catch (error) {
          this.showBlueprintError(root, error);
          return;
        }
      }
      if (!source.trim()) {
        this.notify('error', '来源文本不能为空。');
        return;
      }
      if (!claimGeneration(this)) {
        this.notify('error', `已有 Forge Actor 生成任务正在运行；当前模块最多允许 ${BROWSER_MAX_CONCURRENT_ACTOR_JOBS} 个活动任务。`);
        return;
      }
      if (mode === 'ai' && !claimForgeAiJob(this)) {
        releaseGeneration(this);
        this.notify('error', '已有 Forge AI Intake 任务正在运行；Actor 与 Item AI 共用一个活动任务上限。');
        return;
      }
      const priorResponse=this.response,priorIntake=this.intake,priorSnapshot=this.sourceSnapshot;
      this.stageProgress = [];
      this.created = undefined;
      this.statusMessage = '正在生成预览…';
      this.errorMessage = '';
      const controller = new AbortController();
      const revision = ++this.generationRevision;
      this.controller = controller;
      try {
        setBusy(root, true);
        if (mode === 'ai') {
          assertGm(environment.game);
          assertExactRuntime(environment.game);
          const settings = readForgeSessionSettings();
          if (!settings.model || (settings.authScheme !== 'none' && !settings.apiKey)) {
            throw new Error('请先在 AI 连接设置中配置模型和所需凭据。');
          }
          const connection = normalizeForgeProviderConnection({ ...settings, baseUrl: settings.endpoint });
          const provider = this.services.createBrowserAiProvider(connection, controller.signal);
          const intake = await this.services.convertRawActorSourceWithAi({
            source,
            sourceName: displayName,
            displayName,
            requestId: randomRequestId(),
            fvttVersion: environment.game.version,
            systemVersion: environment.game.system.version,
            onStage: (stage) => {
              if (!this.isCurrentGeneration(controller, revision)) return;
              const index = this.stageProgress.findIndex((entry) => entry.stage === stage.stage);
              if (index >= 0) this.stageProgress[index] = stage;
              else this.stageProgress.push(stage);
              this.renderResult(root);
            },
          }, provider, controller.signal);
          if (controller.signal.aborted) return;
          if (!this.isCurrentGeneration(controller, revision)) return;
          const response = intake.response;
          if (response && 'result' in response && response.result.artifact) {
            this.intake = intake;
            this.response = response;
            this.sourceSnapshot = JSON.stringify({ mode, source, displayName });
          } else if (priorResponse) {
            this.intake = priorIntake;
            this.response = priorResponse;
            this.sourceSnapshot = priorSnapshot;
            this.errorMessage = '本次未产生新的 Actor；此前完整产物保留。';
          } else {
            this.intake = intake;
            this.response = response;
          }
          this.statusMessage = '';
        } else {
          const request = buildForgeActorRequest({
            content: mode === 'structured' ? standardActorSource(source) : source,
            sourceId: mode === 'structured' && this.standardIdentity?.text === source ? this.standardIdentity.id : undefined,
            displayName,
            requestId: randomRequestId(),
            fvttVersion: environment.game.version,
            systemVersion: environment.game.system.version,
          });
          if (mode === 'structured') this.standardIdentity = { text: source, id: request.source.sourceId };
          const response = await this.services.convertFinalActorSource(request,{nativeProjection:nativeProjectionForGame(environment.game)});
          if (!this.isCurrentGeneration(controller, revision)) return;
          if('result'in response&&response.result.artifact){
            this.response=response;this.intake=undefined;this.sourceSnapshot=JSON.stringify({mode,source,displayName});
          }else if(priorResponse){
            this.response=priorResponse;this.intake=priorIntake;this.sourceSnapshot=priorSnapshot;
            this.errorMessage='本次未产生新的 Actor；此前完整产物保留。';
          }else this.response=response;
          this.statusMessage = '';
          if (mode === 'blueprint' && 'result' in response && response.result.artifact) {
            this.blueprintGenerationSnapshot = source;
          }
        }
        if (!this.isCurrentGeneration(controller, revision)) return;
        this.renderResult(root);
      } catch (error) {
        if (this.isCurrentGeneration(controller, revision) && !controller.signal.aborted) {
          this.errorMessage = messageOf(error);
          this.statusMessage = '生成未完成，请检查来源后重试。';
          this.notify('error', this.errorMessage);
        }
      } finally {
        const ownsController = this.controller === controller;
        if (ownsController) {
          this.controller = undefined;
          setBusy(root, false);
          this.renderResult(root);
        }
        releaseGeneration(this);
        if (mode === 'ai') releaseForgeAiJob(this);
      }
    }

    private cancel(): void {
      this.controller?.abort();
      this.generationRevision += 1;
      this.readingFile = false;
      this.blueprintGenerationSnapshot = undefined;
      this.blueprintOperationRevision += 1;
    }

    private isCurrentGeneration(controller: AbortController, revision: number): boolean {
      return this.controller === controller && this.generationRevision === revision;
    }

    private clear(root: HTMLElement): void {
      if (this.creating) return;
      this.cancel();
      const source = root.querySelector('[name="source"]') as HTMLTextAreaElement | null;
      const displayName = root.querySelector('[name="displayName"]') as HTMLInputElement | null;
      if (source) source.value = '';
      if (displayName) displayName.value = '';
      const sourceFile = root.querySelector('[name="sourceFile"]') as HTMLInputElement | null;
      if (sourceFile) sourceFile.value = '';
      this.created = undefined;
      this.statusMessage = '';
      this.errorMessage = '';
      const currentMode = this.normalizeMode(valueOf(root, 'mode'));
      if (currentMode === 'structured') {
        this.standardIdentity = undefined;
        this.standardDirty = false;
      }
      if (currentMode === 'structured' || currentMode === 'ai') this.modeDrafts[currentMode] = { source: '', displayName: '' };
      this.blueprintGenerationSnapshot = undefined;
      if (currentMode === 'blueprint') {
        this.blueprintDraft = createEmptyBlueprintDraft();
        this.abilities.resetSource();
        this.blueprintParentCore = undefined;
        this.blueprintSource = '';
        this.blueprintDirty = false;
        try {
          this.blueprintCore = this.services.createCreatureBlueprint();
          const defaults = coreToBlueprintDraft(this.blueprintCore);
          this.blueprintDraft.sourceId = defaults.sourceId;
          this.blueprintDraft.components = defaults.components;
          this.blueprintInitialized = true;
        } catch {
          this.blueprintCore = undefined;
          this.blueprintInitialized = false;
        }
        writeBlueprintDraft(root, this.blueprintDraft, false);
      }
      this.response = undefined;
      this.intake = undefined;
      this.stageProgress = [];
      this.renderResult(root);
      this.renderBlueprintEditor(root, true);
    }

    private async create(): Promise<void> {
      if (!this.response || this.creating || environment.pane?.active() === false) return;
      if (this.abilities.busy || this.beforeAbilityInsert === this.response) {
        this.notify('error', '请先完成能力编辑，重新预览生物后再创建。');
        return;
      }
      if (!isApplyable(this.response, this.intake)) {
        this.notify('error', '当前没有已生成的 Actor 产物。');
        return;
      }
      const root = this.element as HTMLElement | undefined;
      this.creating = true;
      if (root) this.renderResult(root);
      try {
        assertGm(environment.game);
        assertExactRuntime(environment.game);
        const response = this.response;
        if (!await checkDuplicate(environment.game, foundryGlobal, { kind: 'actor', response })) return;
        if (this.response !== response) throw new Error('生物预览已更新，请重新核对后创建。');
        const result = await this.services.createAcceptedForgeActor({
          game: environment.game,
          response,
          rawSourceHash: this.intake?.rawSourceHash,
        });
        this.created = result;
        this.errorMessage = '';
        this.statusMessage = result.readbackWarnings?.length?'Actor 已保留，部分录入值需要核对，请查看下方提示。':result.status === 'existing'
          ? '已找到相同来源和 artifact，可打开已有角色卡。'
          : 'Actor 已创建并完成回读核对，可打开角色卡。';
        this.notify('info', result.readbackWarnings?.length?`Actor 已保留，录入值存在差异：${result.uuid}`:result.status === 'existing'
          ? `已找到相同来源和 artifact 的 Actor：${result.uuid}`
          : `Actor 创建并重新读取核对成功：${result.uuid}`);
      } catch (error) {
        this.errorMessage = messageOf(error);
        this.statusMessage = '创建未完成，请根据错误检查后重试。';
        this.notify('error', messageOf(error));
      } finally {
        this.creating = false;
        const currentRoot = this.element as HTMLElement | undefined;
        if (currentRoot) {
          this.renderResult(currentRoot);
          this.renderBlueprintLibrary(currentRoot);
        }
      }
    }

    private ensureBlueprintSourceLibrary(): ManagedForgeSourceLibrary {
      this.assertBlueprintLibraryAuthority();
      if (this.sourceLibrary) return this.sourceLibrary;
      this.sourceLibrary = new ManagedForgeSourceLibrary(new IndexedDbForgeSourceLibraryStore(sourceLibraryScope(environment.game)));
      this.blueprintLibraryUnsubscribe = this.sourceLibrary.subscribe(() => {
        const activeRoot = this.element as HTMLElement | undefined;
        if (activeRoot && !this.blueprintLibraryMutation && valueOf(activeRoot, 'mode') === 'blueprint') {
          void this.refreshBlueprintLibrary(activeRoot, false);
        }
      });
      return this.sourceLibrary;
    }

    private async refreshBlueprintLibrary(root: HTMLElement, notify: boolean): Promise<void> {
      if (this.blueprintLibraryLoading || this.blueprintLibraryMutation) return;
      try { this.assertBlueprintLibraryAuthority(); }
      catch (error) { if (notify) this.notify('error', messageOf(error)); return; }
      const operation = ++this.blueprintOperationRevision;
      this.blueprintLibraryLoading = true;
      this.renderBlueprintLibrary(root);
      try {
        const state = await this.ensureBlueprintSourceLibrary().load();
        this.assertBlueprintLibraryAuthority();
        if (operation !== this.blueprintOperationRevision) return;
        this.blueprintLibraryState = state;
        if (notify) this.notify('info', '蓝图来源库已刷新。');
      } catch (error) {
        if (operation === this.blueprintOperationRevision) this.notify('error', messageOf(error));
      } finally {
        if (operation === this.blueprintOperationRevision) {
          this.blueprintLibraryLoading = false;
          this.renderBlueprintLibrary(root);
        } else this.blueprintLibraryLoading = false;
      }
    }

    private renderBlueprintLibrary(root: HTMLElement): void {
      const status = root.querySelector('[data-blueprint-library-status]') as HTMLElement | null;
      const select = root.querySelector('[name="blueprintLibrarySelect"]') as HTMLSelectElement | null;
      if (!status || !select) return;
      if (this.blueprintLibraryLoading) status.textContent = '蓝图来源库加载中…';
      else if (!this.blueprintLibraryState) status.textContent = '点击刷新，读取已保存的蓝图。';
      else status.textContent = `已加载 ${this.blueprintLibraryEntries().length} 个可用蓝图来源。`;
      const entries = this.blueprintLibraryEntries();
      const selected = select.value;
      select.innerHTML = entries.map(({ source, blueprint }) => `<option value="${escapeHtml(source.id)}">${escapeHtml(blueprint.name)} · ${escapeHtml(source.updatedAt)}</option>`).join('');
      if (entries.some(({ source }) => source.id === selected)) select.value = selected;
      const disabled = this.creating || this.blueprintLibraryLoading || this.blueprintLibraryMutation || !isCurrentGmRuntime(environment.game);
      select.disabled = disabled;
      const search = root.querySelector('[name="blueprintLibrarySearch"]') as HTMLInputElement | null;
      if (search) search.disabled = disabled;
      const cards = root.querySelector('[data-blueprint-library-cards]') as HTMLElement | null;
      if (cards) {
        cards.innerHTML = entries.length
          ? entries.map(({ source, blueprint }) => {
            const active = source.id === select.value;
            return `<button type="button" class="forge-library-card" data-blueprint-library-card="${escapeHtml(source.id)}" aria-pressed="${active}"${active ? ' data-selected="true"' : ''}><strong>${escapeHtml(blueprint.name)}</strong><small>${escapeHtml(String(blueprint.type ?? '生物'))} · CR ${escapeHtml(String(blueprint.cr ?? '—'))}</small></button>`;
          }).join('')
          : '<p class="forge-library-empty">尚无匹配的蓝图。保存当前来源后即可在这里重新载入。</p>';
        for (const card of cards.querySelectorAll<HTMLButtonElement>('[data-blueprint-library-card]')) {
          card.disabled = disabled;
          card.onclick = () => {
            select.value = card.dataset.blueprintLibraryCard ?? '';
            for (const other of cards.querySelectorAll<HTMLButtonElement>('[data-blueprint-library-card]')) {
              const active = other === card;
              other.setAttribute('aria-pressed', String(active));
              if (active) other.setAttribute('data-selected', 'true');
              else other.removeAttribute('data-selected');
            }
            const load = root.querySelector('[data-action="blueprint-library-load"]') as HTMLButtonElement | null;
            if (load) load.disabled = !select.value;
          };
        }
      }
      const newButton = root.querySelector('[data-action="blueprint-new"]') as HTMLButtonElement | null;
      if (newButton) newButton.disabled = this.creating || !isCurrentGmRuntime(environment.game);
      for (const action of ['blueprint-library-refresh', 'blueprint-library-load', 'blueprint-library-save', 'blueprint-download']) {
        const button = root.querySelector(`[data-action="${action}"]`) as HTMLButtonElement | null;
        if (button) button.disabled = disabled || (action === 'blueprint-library-load' && !select.value);
      }
    }

    private blueprintLibraryEntries(): Array<{ source: ForgeSourceLibrarySearchResult['source']; blueprint: any }> {
      if (!this.blueprintLibraryState) return [];
      return searchForgeSourceLibrary(this.blueprintLibraryState, this.blueprintLibraryQuery)
        .filter(({ source }) => source.objectKind === 'actor' && source.mode === 'plaintext-actor')
        .flatMap(({ source }) => {
          try {
            return [{ source, blueprint: this.services.parseCreatureBlueprintSource(source.rawSource) }];
          } catch {
            return [];
          }
        });
    }

    private async loadBlueprintFromLibrary(root: HTMLElement): Promise<void> {
      if (this.blueprintLibraryMutation || this.blueprintLibraryLoading) return;
      if (this.blueprintWorkspaceDirty(root)) {
        this.notify('error', '载入蓝图前请先点击“清除”，避免覆盖未保存编辑。');
        return;
      }
      try { this.assertBlueprintLibraryAuthority(); }
      catch (error) { this.notify('error', messageOf(error)); return; }
      const select = root.querySelector('[name="blueprintLibrarySelect"]') as HTMLSelectElement | null;
      const selectedId = select?.value;
      const entry = this.blueprintLibraryEntries().find(({ source }) => source.id === selectedId);
      if (!entry) return void this.notify('error', '请选择一个可用的蓝图来源。');
      const operation = ++this.blueprintOperationRevision;
      try {
        const parsed = this.services.parseCreatureBlueprintSource(entry.source.rawSource);
        this.assertBlueprintLibraryAuthority();
        if (operation !== this.blueprintOperationRevision || this.blueprintWorkspaceDirty(root)) return;
        this.cancel();
        this.applyBlueprint(root, parsed, entry.source.rawSource);
        this.notify('info', '蓝图已载入；请重新生成预览。');
      } catch (error) {
        this.notify('error', messageOf(error));
      }
    }

    private applyBlueprint(root: HTMLElement, parsed: CreatureBlueprintV1, source: string): void {
      this.blueprintCore = parsed;
      this.blueprintParentCore = undefined;
      this.blueprintDraft = coreToBlueprintDraft(parsed);
      this.abilities.resetSource();
      this.blueprintInitialized = true;
      this.blueprintDirty = false;
      this.blueprintSource = source;
      writeBlueprintDraft(root, this.blueprintDraft, false);
      this.renderBlueprintEditor(root, true);
    }

    private async saveBlueprintToLibrary(root: HTMLElement): Promise<void> {
      if (this.blueprintLibraryMutation || this.blueprintLibraryLoading) return;
      try {
        this.assertBlueprintLibraryAuthority();
        const source = this.prepareBlueprintSource(root);
        this.services.parseCreatureBlueprintSource(source);
        const operation = ++this.blueprintOperationRevision;
        this.blueprintLibraryMutation = true;
        this.renderBlueprintLibrary(root);
        const state = await this.ensureBlueprintSourceLibrary().saveSource({
          objectKind: 'actor',
          mode: 'plaintext-actor',
          sourceLabel: this.blueprintDraft.name,
          rawSource: source,
          beforeCommit: () => {
            this.assertBlueprintLibraryAuthority();
            if (operation !== this.blueprintOperationRevision) throw new Error('蓝图编辑已变化；旧保存已取消，请重新保存当前草稿。');
            if (this.currentBlueprintSource(root) !== source) throw new Error('蓝图编辑已变化；旧保存已取消，请重新保存当前草稿。');
          },
        });
        if (operation === this.blueprintOperationRevision) {
          this.blueprintLibraryState = state;
          this.blueprintDirty = false;
          this.notify('info', '蓝图已保存。重新打开后可编辑并预览。');
        }
      } catch (error) {
        this.showBlueprintError(root, error);
      } finally {
        this.blueprintLibraryMutation = false;
        this.renderBlueprintLibrary(root);
      }
    }

    private downloadBlueprintSource(root: HTMLElement): void {
      try {
        const source = this.prepareBlueprintSource(root);
        this.services.parseCreatureBlueprintSource(source);
        downloadTextFile(`${safeDownloadName(this.blueprintDraft.name || 'creature-blueprint')}.md`, source, 'text/markdown;charset=utf-8');
      } catch (error) {
        this.blueprintSource = '';
        this.showBlueprintError(root, error);
      }
    }

    private assertBlueprintLibraryAuthority(): void {
      assertGm(environment.game);
      assertExactRuntime(environment.game);
      const scope = sourceLibraryScope(environment.game);
      if (this.boundSourceLibraryScope && this.boundSourceLibraryScope !== scope) {
        throw new Error('当前世界或登录用户已变化，请重新打开生物工作台。');
      }
      this.boundSourceLibraryScope ??= scope;
    }

    private currentBlueprintSource(root: HTMLElement): string {
      const core = this.toCoreBlueprint(root);
      return this.services.renderCreatureBlueprintSource(core);
    }

    private blueprintWorkspaceDirty(root: HTMLElement): boolean {
      if (this.blueprintDirty || this.response) return true;
      if (!this.blueprintSource) return false;
      try {
        return this.currentBlueprintSource(root) !== this.blueprintSource;
      } catch {
        return true;
      }
    }

    private async openCreated(): Promise<void> {
      const created = this.created;
      if (!created) return;
      try {
        assertGm(environment.game);
        assertExactRuntime(environment.game);
        await openDocumentSheet(created.actor, created.uuid, environment);
      } catch (error) {
        this.notify('error', messageOf(error));
      }
    }

    private renderResult(root: HTMLElement): void {
      root = (this.element as HTMLElement | undefined) ?? root;
      environment.pane?.changed();
      const status = root.querySelector('[data-status]') as HTMLElement | null;
      const diagnostics = root.querySelector('[data-diagnostics]') as HTMLElement | null;
      const diagnosticList = root.querySelector('[data-diagnostic-list]') as HTMLElement | null;
      const preview = root.querySelector('[data-preview]') as HTMLElement | null;
      const statblock = root.querySelector('[data-statblock]') as HTMLElement | null;
      const previewText = root.querySelector('[data-preview-text]') as HTMLElement | null;
      const json = root.querySelector('[data-json]') as HTMLElement | null;
      const intakeEvidence = root.querySelector('[data-intake-evidence]') as HTMLElement | null;
      const finalSource = root.querySelector('[data-final-source]') as HTMLElement | null;
      const create = root.querySelector('[data-action="create"]') as HTMLButtonElement | null;
      const openCreated = root.querySelector('[data-action="open-created"]') as HTMLButtonElement | null;
      const createdDocument = root.querySelector('[data-created-document]') as HTMLElement | null;
      const createdSummary = root.querySelector('[data-created-summary]') as HTMLElement | null;
      const error = root.querySelector('[data-error]') as HTMLElement | null;
      const result = this.response && 'result' in this.response ? this.response.result : undefined;
      const generate = root.querySelector('[data-action="generate"]') as HTMLButtonElement | null;
      const cancel = root.querySelector('[data-action="cancel"]') as HTMLButtonElement | null;
      const source = root.querySelector('[name="source"]') as HTMLTextAreaElement | null;
      const displayName = root.querySelector('[name="displayName"]') as HTMLInputElement | null;
      const mode = root.querySelector('[name="mode"]') as HTMLSelectElement | null;
      if (status) status.textContent = this.creating ? '正在创建生物…' : this.statusMessage;
      if (error) {
        error.hidden = !this.errorMessage;
        error.textContent = this.errorMessage;
      }
      const messages = [
        ...(this.created?.readbackWarnings??[]),
        ...(result?.diagnostics ?? []).filter(entry => entry.severity !== 'info').map(entry => entry.message),
        ...(this.intake?.findings ?? []).map(entry => entry.message),
      ];
      if (diagnostics) diagnostics.hidden = messages.length === 0;
      if (diagnosticList) diagnosticList.innerHTML = messages.map((message) => `<li>${escapeHtml(message)}</li>`).join('');
      const formalArtifact = Boolean(result && 'artifact' in result && result.artifact);
      const destination = root.querySelector<HTMLElement>('[data-forge-destination="Actor"]');
      if (destination) destination.textContent = result && 'artifact' in result && result.artifact
        ? describeForgeWorldFolder(environment.game, 'Actor', result.artifact.folder) : '';
      if (preview) preview.hidden = !formalArtifact;
      if (statblock) {
        if (formalArtifact && result && 'artifact' in result) statblock.innerHTML = renderActorStatblock(result.artifact, { modules: readWorldModuleSnapshot(environment.game) });
        else if (mode?.value === 'blueprint') statblock.innerHTML = renderBlueprintDraftStatblock(this.blueprintDraft);
        else statblock.innerHTML = '<p class="forge-preview-empty">填写来源并生成预览后，角色数据会显示在这里。</p>';
      }
      const previewHeading = root.querySelector('#forge-preview-heading') as HTMLElement | null;
      const previewBadge = root.querySelector('[data-preview-badge]') as HTMLElement | null;
      if (previewHeading) previewHeading.textContent = '生物预览';
      const draftWarning = root.querySelector<HTMLElement>('[data-blueprint-draft-warning]');
      if (draftWarning) {
        draftWarning.textContent = this.response && this.beforeAbilityInsert === this.response
          ? '右侧是加入能力前的生物，请重新点「预览生物」后再创建。'
          : '创建时会使用右侧已有的生物。要采用当前修改，请先重新点「预览生物」。';
        const draftSource = mode?.value === 'blueprint' ? this.blueprintSource : source?.value.trim();
        draftWarning.hidden = !formalArtifact || (this.beforeAbilityInsert !== this.response && this.sourceSnapshot === JSON.stringify({
          mode: mode?.value, source: draftSource, displayName: displayName?.value.trim() || 'Forge Actor',
        }));
      }
      if (previewBadge) {
        previewBadge.textContent = formalArtifact ? messages.length ? '需核对' : '' : mode?.value === 'blueprint' ? '草稿' : '';
        previewBadge.hidden = !previewBadge.textContent;
      }
      if (previewText && result && 'actorVerification' in result) previewText.textContent = JSON.stringify(buildSafePreview(result), null, 2);
      if (json && result && 'artifact' in result) json.textContent = JSON.stringify(result.artifact, null, 2);
      if (intakeEvidence) intakeEvidence.textContent = this.intake?.evidence
        ? JSON.stringify({
          rawSourceHash: this.intake.rawSourceHash,
          finalSourceHash: this.intake.finalSourceHash,
          evidence: this.intake.evidence,
        }, null, 2)
        : '';
      if (finalSource) finalSource.textContent = valueOf(root, 'mode') === 'blueprint'
        ? this.blueprintSource
        : this.intake?.finalSource ?? '';
      if (generate) generate.disabled = Boolean(this.controller || this.creating);
      if (cancel) cancel.disabled = this.creating || !this.controller;
      if (source) source.disabled = this.creating;
      if (displayName) displayName.disabled = this.creating;
      if (mode) mode.disabled = this.creating;
      const blueprintEditor = root.querySelector('[data-blueprint-editor]') as HTMLElement | null;
      if (blueprintEditor?.querySelectorAll && this.creating !== blueprintEditor.hasAttribute('data-committing')) {
        blueprintEditor.toggleAttribute('data-committing', this.creating);
        for (const input of blueprintEditor.querySelectorAll<HTMLInputElement>('input, select, textarea, button')) {
          input.disabled = this.creating || input.hasAttribute('data-at-edge');
        }
      }
      const blueprintLibrary = root.querySelector('[data-blueprint-library]') as HTMLElement | null;
      if (this.creating && blueprintLibrary && typeof blueprintLibrary.querySelectorAll === 'function') blueprintLibrary.querySelectorAll('input, select, button').forEach((element) => {
        (element as HTMLInputElement | HTMLSelectElement | HTMLButtonElement).disabled = true;
      });
      if (create) create.disabled = this.creating || (!!this.response && this.response === this.beforeAbilityInsert)
        || !isApplyable(this.response, this.intake)
        || !isCurrentGmRuntime(environment.game);
      if (createdDocument) createdDocument.hidden = !this.created;
      if (createdSummary && this.created) createdSummary.textContent = this.created.readbackWarnings?.length
        ? `角色已保留，以下录入值需要核对：${this.created.readbackWarnings.join('；')}`:this.created.status === 'existing'
        ? '这张生物卡已存在。'
        : '生物已创建。';
      if (openCreated) openCreated.disabled = !this.created || this.creating || !isCurrentGmRuntime(environment.game);
      const sourceFile = root.querySelector('[name="sourceFile"]') as HTMLInputElement | null;
      if (sourceFile) sourceFile.disabled = this.creating || this.readingFile;
      if (source) source.disabled = this.creating || this.readingFile;
      if (generate) generate.disabled = Boolean(this.controller || this.creating || this.readingFile);
      const save = root.querySelector<HTMLButtonElement>('[data-action="save-standard"]');
      if (save) {
        save.hidden = !environment.pane?.saveStandardSource || mode?.value !== 'structured';
        save.disabled = this.workspaceState().locked || this.readingFile || Boolean(this.controller) || !source?.value.trim();
      }
    }

    private registerAvailabilityHooks(): void {
      if (this.availabilityHooks.length > 0) return;
      const hooks = environment.hooks ?? (globalThis as any).Hooks;
      if (typeof hooks?.on !== 'function') return;
      const refresh = () => {
        const root = this.element as HTMLElement | undefined;
        if (root) this.renderResult(root);
      };
      for (const event of ['updateUser', 'updateSetting']) {
        this.availabilityHooks.push({ event, id: hooks.on(event, refresh) });
      }
    }

    private unregisterAvailabilityHooks(): void {
      const hooks = environment.hooks ?? (globalThis as any).Hooks;
      if (typeof hooks?.off === 'function') {
        for (const hook of this.availabilityHooks) hooks.off(hook.event, hook.id);
      }
      this.availabilityHooks.length = 0;
    }

    private registerPageGuard(): void {
      if (this.pageGuardRegistered) return;
      const browserWindow = environment.window ?? (globalThis as any).window;
      if (typeof browserWindow?.addEventListener !== 'function') return;
      browserWindow.addEventListener('beforeunload', this.guardPageTeardown);
      this.pageGuardRegistered = true;
    }

    private unregisterPageGuard(): void {
      if (!this.pageGuardRegistered) return;
      const browserWindow = environment.window ?? (globalThis as any).window;
      browserWindow?.removeEventListener?.('beforeunload', this.guardPageTeardown);
      this.pageGuardRegistered = false;
    }

    private bind(root: HTMLElement, selector: string, handler: () => void): void {
      const element = root.querySelector(selector) as HTMLElement | null;
      if (element) element.onclick = handler;
    }

    private notify(level: 'info' | 'error', message: string): void {
      environment.ui?.notifications?.[level]?.(message);
    }
  };
}

function claimGeneration(owner: object): boolean {
  if (activeGenerationOwners.has(owner)) return true;
  if (activeGenerationOwners.size >= BROWSER_MAX_CONCURRENT_ACTOR_JOBS) return false;
  activeGenerationOwners.add(owner);
  return true;
}

function releaseGeneration(owner: object): void {
  activeGenerationOwners.delete(owner);
}

function isCurrentGmRuntime(game: any): boolean {
  try {
    assertGm(game);
    assertExactRuntime(game);
    return true;
  } catch {
    return false;
  }
}

function isApplyable(response: ForgeActorResponse | undefined, _intake?: BrowserActorIntakeResult): boolean {
  return !!response&&'result'in response&&!!response.result.artifact;
}

function buildSafePreview(result: Extract<ForgeActorResponse, { result: unknown }>['result']): unknown {
  if (!result || !('actorVerification' in result)) return undefined;
  return {
    actor: {
      ...result.actorVerification.actor,
      abilities: safeAbilities('artifact' in result ? result.artifact : undefined),
    },
    items: result.actorVerification.items,
  };
}

function coreToBlueprintDraft(value: unknown): BlueprintDraft {
  const core = asRecord(value);
  const abilities = asRecord(core.abilities);
  const components = Array.isArray(core.components) ? core.components : [];
  const lineage = asRecord(core.lineage);
  return {
    sourceId: typeof core.sourceId === 'string' ? core.sourceId : undefined,
    name: typeof core.name === 'string' ? core.name : '',
    size: typeof core.size === 'string' ? core.size : 'medium',
    type: typeof core.type === 'string' ? core.type : 'humanoid',
    alignment: typeof core.alignment === 'string' ? core.alignment : 'neutral',
    armorClass: scalarString(core.ac),
    hitPoints: scalarString(core.hp),
    speed: scalarString(core.speed),
    challengeRating: formatChallengeRatingString(core.cr),
    abilities: {
      str: scalarString(abilities.str), dex: scalarString(abilities.dex), con: scalarString(abilities.con),
      int: scalarString(abilities.int), wis: scalarString(abilities.wis), cha: scalarString(abilities.cha),
    },
    components: components.map((entry, index) => coreComponentToDraft(entry, index)),
    defenses: { resistances: core.resistances ?? [], immunities: core.immunities ?? [], vulnerabilities: core.vulnerabilities ?? [] },
    parent: typeof lineage.parentSourceId === 'string'
      ? { sourceId: lineage.parentSourceId, sourceHash: typeof lineage.parentSourceHash === 'string' ? lineage.parentSourceHash : '', name: '' }
      : undefined,
    diff: Array.isArray(lineage.changes) ? formatLineageChanges(lineage.changes) : undefined,
  };
}

function parseChallengeRating(value: string): number {
  const normalized = value.trim();
  if (normalized === '1/8') return 0.125;
  if (normalized === '1/4') return 0.25;
  if (normalized === '1/2') return 0.5;
  return /^\d+(?:\.0+)?$/u.test(normalized) ? Number(normalized) : Number.NaN;
}

function focusComponent(root: HTMLElement, id: string): void {
  const input = root.querySelector<HTMLInputElement>(`[data-blueprint-component="${id}"] [data-blueprint-field="name"]`);
  input?.focus();
  input?.select();
}

function locateBlueprintError(root: HTMLElement, message: string) {
  const match = /^blueprint\.(?:components\[(\d+)\]\.)?([\w.]+)/u.exec(message);
  if (!match) return;
  const index = match[1];
  const key = match[2]!;
  const controls: Record<string, string> = index === undefined
    ? { name: 'displayName', size: 'blueprintSize', type: 'blueprintType', alignment: 'blueprintAlignment',
        ac: 'blueprintArmorClass', hp: 'blueprintHitPoints', speed: 'blueprintSpeed', cr: 'blueprintCr' }
    : { hitBonus: 'attackBonus', 'damage.type': 'damageType', 'damage.formula': 'damageFormula',
        'uses.max': 'usesMax', 'uses.period': 'recovery', success: 'onSave', 'template.type': 'area', 'template.size': 'areaSize' };
  const ability = /^abilities\.(str|dex|con|int|wis|cha)$/u.exec(key)?.[1];
  const control = ability ? 'blueprintScore-' + ability : controls[key] ?? key;
  const host = index === undefined ? root : root.querySelectorAll?.<HTMLElement>('[data-blueprint-components] [data-blueprint-component]')[Number(index)];
  const field = host?.querySelector<HTMLElement>(index === undefined ? `[name="${control}"]` : `[data-blueprint-field="${control}"]`);
  const title = field?.closest?.('label')?.firstChild?.textContent?.trim();
  if (!title) return;
  const name = index === undefined ? title : `第 ${Number(index) + 1} 项能力 · ${title}`;
  const bounds = /from (-?\d+) through (\d+)/u.exec(message);
  const hint = key === 'cr' ? '请填写 0、1/8、1/4、1/2 或 1 到 30 的整数。'
    : key === 'damage.formula' ? '请填写骰式，例如 1d6+2。'
    : bounds ? `请输入 ${bounds[1]} 到 ${bounds[2]} 之间的整数。`
    : key === 'name' ? '请填写单行名称，去掉首尾空格或句点后的空格。'
    : '请填写或选择有效内容。';
  const tab: 'basic' | 'abilities' = index === undefined && !ability ? 'basic' : 'abilities';
  return { field, message: `${name} · ${hint}`, tab };
}

function formatChallengeRatingString(value: unknown): string {
  if (value === 0.125) return '1/8';
  if (value === 0.25) return '1/4';
  if (value === 0.5) return '1/2';
  return scalarString(value);
}

function formatLineageChanges(value: unknown[]): string {
  const labels: Record<string, string> = {
    name: '名称', size: '体型', type: '类型', alignment: '阵营', ac: '护甲等级',
    hp: '生命值', speed: '速度', cr: '挑战等级', abilities: '属性', components: '能力',
    str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力',
    mode: '攻击方式', ability: '豁免属性', hitBonus: '命中加值', dc: '豁免 DC',
    range: '范围', success: '豁免成功', damage: '伤害', formula: '公式',
    ...DEFENSE_LABELS, activation: '使用时机', description: '规则说明', trigger: '触发条件', failureStatus: '失败状态',
    uses: '次数', max: '上限', period: '恢复', recharge: '掷骰充能',
  };
  return value.map((entry) => {
    const change = asRecord(entry);
    const field = String(change.path ?? '').split('/').filter(Boolean)
      .map((part, i, all) => all[i - 1] === 'template' ? (part === 'size' ? '尺寸' : '形状')
        : part === 'template' ? '目标范围' : /^\d+$/u.test(part) ? String(Number(part) + 1) : labels[part] ?? '资料').join(' · ');
    return `${field}　${blueprintChangeValue(change.before)} → ${blueprintChangeValue(change.after)}`;
  }).join('\n');
}

function blueprintChangeValue(value: unknown): string {
  if (value === undefined || value === null) return '未填写';
  if (Array.isArray(value)) return value.map(blueprintChangeValue).join('、') || '无';
  if (typeof value === 'object') {
    const named = asRecord(value);
    if (typeof named.name === 'string') return named.name;
    return Object.values(named).map(blueprintChangeValue).join('、');
  }
  const labels: Record<string, string> = {
    melee: '近战', ranged: '远程', attack: '攻击', save: '豁免', half: '伤害减半', none: '不受伤害', full: '承受全部伤害',
    trait: '被动特性', utility: '通用动作', action: '动作', bonus: '附赠动作', reaction: '反应',
    longRest: '长休', shortRest: '短休', day: '每日', dawn: '黎明',
  };
  return labels[String(value)] ?? String(value);
}

function reconstructLineageParent(current: Record<string, any>): Record<string, any> | undefined {
  const lineage = asRecord(current.lineage);
  if (typeof lineage.parentSourceId !== 'string' || !Array.isArray(lineage.changes)) return undefined;
  const parent = JSON.parse(JSON.stringify(current)) as Record<string, any>;
  delete parent.lineage;
  parent.sourceId = lineage.parentSourceId;
  for (const entry of lineage.changes) {
    const change = asRecord(entry);
    if (typeof change.path !== 'string' || !isSafeBlueprintPath(change.path)) return undefined;
    if (!setBlueprintPath(parent, change.path, change.before)) return undefined;
  }
  return parent;
}

function isSafeBlueprintPath(path: string): boolean {
  return /^\/(?:name|size|type|alignment|ac|hp|speed|cr|abilities(?:\/(?:str|dex|con|int|wis|cha))?|(?:resistances|immunities|vulnerabilities)(?:\/\d+)?|components(?:\/\d+(?:\/(?:type|name|mode|ability|hitBonus|dc|range|success|activation|trigger|uses(?:\/(?:period|max))?|recharge|description|failureStatus|template(?:\/(?:type|size))?|damage(?:\/(?:formula|type))?))?)?)$/u.test(path);
}

function setBlueprintPath(root: Record<string, any>, path: string, value: unknown): boolean {
  const parts = path.slice(1).split('/');
  let cursor: any = root;
  for (const part of parts.slice(0, -1)) {
    if (cursor === null || typeof cursor !== 'object' || !Object.hasOwn(cursor, part)) return false;
    cursor = cursor[part];
  }
  if (cursor === null || typeof cursor !== 'object') return false;
  const key = parts.at(-1);
  if (!key) return false;
  if (value === null) delete cursor[key];
  else cursor[key] = value;
  return true;
}

function safeAbilities(artifact: unknown): Record<string, Record<string, number>> {
  const actor = asRecord(artifact);
  const system = asRecord(actor.system);
  const abilities = asRecord(system.abilities);
  const result: Record<string, Record<string, number>> = {};
  for (const key of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
    const value = asRecord(abilities[key]);
    const summary: Record<string, number> = {};
    for (const field of ['value', 'mod', 'save'] as const) {
      if (typeof value[field] === 'number' && Number.isFinite(value[field])) summary[field] = value[field];
    }
    result[key] = summary;
  }
  return result;
}

function standardActorSource(source: string): string {
  // The library stamps otherwise unstructured Markdown without replacing the user's text.
  const body = source.replace(/^---\r?\nforge-source-id:[^\r\n]+\r?\n---\r?\n/u, '');
  if (!/^#{1,6}[ \t]/u.test(body.trimStart())) return source;
  const analysis = analyzePlaintextActorSource(body);
  if (analysis.canonicalSource && analysis.creature) {
    const name = displayName(analysis.creature.chineseName, analysis.creature.englishName);
    const canonical = analysis.canonicalSource.replace(/^(---\r?\n名称:[ \t]*)[^\r\n]+/u,
      (_line, key: string) => key + JSON.stringify(name));
    const identity = readForgeSourceId(source);
    return identity.status === 'valid' ? prepareForgeFinalSource(canonical, identity.sourceId).content : canonical;
  }
  throw new Error(analysis.candidates.length > 1
    ? '资料中有多只生物，请在此处保留一只，或使用「生物与召唤物」。'
    : '无法从这份 Markdown 读取生物，请提供完整的生物规则块或标准资料文件。');
}

function valueOf(root: HTMLElement, name: string): string {
  return inputValue(root, name).trim();
}

function inputValue(root: HTMLElement, name: string): string {
  const element = root.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return element?.value ?? '';
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

function isSupportedSourceFile(file: File): boolean {
  const name = typeof file.name === 'string' ? file.name.trim() : '';
  if (/\.(?:md|txt)$/iu.test(name)) return true;
  return !name.includes('.') && ['text/plain', 'text/markdown'].includes(file.type);
}

function sourceFileBaseName(name: string): string {
  const base = name.replace(/\.(?:md|txt)$/iu, '').trim();
  return base || '未命名生物';
}

async function openDocumentSheet(document: unknown, uuid: string, environment: ForgeApplicationEnvironment): Promise<void> {
  const directSheet = (document as { sheet?: { render?: (force?: boolean) => unknown } } | undefined)?.sheet;
  if (typeof directSheet?.render === 'function') {
    await directSheet.render(true);
    return;
  }
  const fromUuid = (environment as any).fromUuid ?? (environment.game as any)?.fromUuid ?? (globalThis as any).fromUuid;
  if (typeof fromUuid === 'function') {
    const resolved = await fromUuid(uuid);
    const resolvedSheet = resolved?.sheet;
    if (typeof resolvedSheet?.render === 'function') {
      await resolvedSheet.render(true);
      return;
    }
  }
  throw new Error('创建成功，但无法打开 Actor 角色卡。');
}

function setBusy(root: HTMLElement, busy: boolean): void {
  const generate = root.querySelector('[data-action="generate"]') as HTMLButtonElement | null;
  const cancel = root.querySelector('[data-action="cancel"]') as HTMLButtonElement | null;
  if (generate) generate.disabled = busy;
  if (cancel) cancel.disabled = !busy;
}

function randomRequestId(): string {
  return `forge-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!));
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError');
}

function sourceLibraryScope(game: any): string {
  const worldId = typeof game?.world?.id === 'string' ? game.world.id.trim() : '';
  const userId = typeof game?.user?.id === 'string' ? game.user.id.trim() : '';
  if (!worldId || !userId) throw new Error('蓝图来源库需要当前 world ID 和 GM user ID。');
  return `${worldId}:${userId}`;
}

function workspaceConnectionIdentity(settings: ReturnType<typeof readForgeSessionSettings>): string {
  return JSON.stringify({
    providerId: settings.providerId,
    endpoint: settings.endpoint.trim(),
    protocol: settings.protocol,
    authScheme: settings.authScheme,
    region: settings.region,
    model: settings.model,
    reviewModel: settings.reviewModel,
    useSeparateReviewModel: settings.useSeparateReviewModel,
    reasoning: settings.reasoning,
    structuredOutput: settings.structuredOutput,
  });
}

function safeDownloadName(value: string): string {
  const normalized = value.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/gu, '').slice(0, 80);
  return normalized || 'creature-blueprint';
}
