import { hashArtifact } from '@fvtt-json-generator/forge-gateway-protocol';
import { compileGearDraft, emptyGearBasics, gearItemName, type GearDraft, type GearBasics, type GearRecord, type GearResource } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { analyzeGearRule } from '@fvtt-json-generator/forge-browser-runtime/gear-ai';
import type { BrowserAiProviderOptions } from '@fvtt-json-generator/forge-browser-runtime/ai';
import { claimForgeAiJob, releaseForgeAiJob } from './aiJobGate';
import { mountGearForm } from './gearForm';
import { importGearActivity, importGearEffect, readPool } from './gearLibrary';
import { GearLibraryPanel } from './gearLibraryPanel';
import { pickGearLink, verifyGearLinks } from './gearLinks';
import { renderGearInventory, renderGearDiff } from './gearPreview';
import { commitGearPlan, prepareGearPlan, undoGearPlan, type GearPlan, type GearReceipt } from './gearRuntime';
import { assertExactRuntime, assertGm } from './runtime';
import { describeForgeWorldFolder } from './worldFolder';
import { escapeHtml } from './itemPreview';

type Mode = 'gear' | 'modify';
type Services = {
  changed(): void;
  getAiOptions(controller: AbortController): BrowserAiProviderOptions;
  openConnectionSettings?: () => unknown;
};
type Preview = { plan: GearPlan; links: string[]; destination: string };
type Page = {
  draft: GearDraft;
  library?: GearLibraryPanel;
  targetId?: string;
  before?: GearRecord;
  edits: Set<string>;
  rule: string;
  dirty: boolean;
  copy: boolean;
  copyName: string;
  preview?: Preview;
  saved?: GearReceipt;
  status: string;
  error: string;
};

function blank(mode: Mode): Page {
  return {
    draft: { ...(mode === 'gear' ? { basics: emptyGearBasics() } : {}), activities: [], effects: [] },
    edits: new Set(), dirty: false, rule: '', copy: false, copyName: '', status: '', error: '',
  };
}

const supported = new Set(['equipment', 'weapon', 'consumable', 'tool']);

export class ForgeGearPane {
  private root?: HTMLElement;
  private mode: Mode = 'gear';
  private pages: Record<Mode, Page> = { gear: blank('gear'), modify: blank('modify') };
  private history: GearReceipt[] = [];
  private busy = false;
  private controller?: AbortController;
  private scope?: string;
  private mountedLibrary?: GearLibraryPanel;
  private get page(): Page { return this.pages[this.mode]; }
  get locked(): boolean { return this.busy; }
  get hasDraft(): boolean { return Object.values(this.pages).some(page => page.dirty || page.library?.dirty); }

  constructor(private readonly game: any, private readonly foundry: any, private readonly services: Services) {}

  mount(root: HTMLElement, mode: Mode): void {
    if (root === this.root && this.mode === mode) return;
    this.root = root;
    this.mode = mode;
    root.onclick = event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button || !root.contains(button) || button.disabled || button.closest('[data-gear-form], [data-gear-edit-form]')) return;
      if (button.hasAttribute('data-gear-stop')) { this.controller?.abort(); return; }
      void this.run(button);
    };
    root.oninput = event => {
      const field = event.target as HTMLInputElement;
      if (this.busy || field.closest('[data-gear-form]')) return;
      const page = this.page;
      if (field.dataset.basic && page.draft.basics) {
        const value = field.type === 'checkbox' ? field.checked : field.type === 'number' ? field.valueAsNumber : field.value;
        Object.assign(page.draft.basics, { [field.dataset.basic]: value });
      } else if (field.hasAttribute('data-gear-rule')) page.rule = field.value;
      else if (field.hasAttribute('data-gear-copy-name')) page.copyName = field.value;
      else if (field.dataset.pool && page.draft.pool) {
        if (field.dataset.pool === 'max') page.draft.pool.max = field.valueAsNumber;
        if (field.dataset.pool === 'period') {
          page.draft.pool.period = field.value as GearResource['period'];
          if (!field.value) delete page.draft.pool.formula;
        }
        if (field.dataset.pool === 'formula') page.draft.pool.formula = field.value.trim() || undefined;
        this.renderPool(false);
      } else return;
      this.invalidate();
    };
    root.onchange = event => {
      const field = event.target as HTMLInputElement;
      if (this.busy || field.closest('[data-gear-form]')) return;
      if (field.hasAttribute('data-gear-copy-item')) this.renderCopyList();
      if (field.hasAttribute('data-gear-as-copy')) {
        this.page.copy = field.checked;
        this.el('copy-label').hidden = !field.checked;
        this.invalidate();
      }
      if (field.hasAttribute('data-gear-pool-enable')) {
        this.page.draft.pool = field.checked ? readPool(this.page.before) ?? { max: 3, period: 'dawn' } : undefined;
        this.renderPool(true);
        this.invalidate();
      }
    };
    const drop = this.el('drop');
    drop.ondragover = event => { event.preventDefault(); };
    drop.ondrop = event => {
      event.preventDefault();
      event.stopPropagation();
      if (mode !== 'modify' || this.busy) return;
      const raw = event.dataTransfer?.getData('text/plain') ?? '';
      void this.run(undefined, raw);
    };
    try {
      this.assertSession();
      this.renderEditor();
    } catch (error) { this.fail(error); }
  }

  connectionChanged(): void { this.controller?.abort(); }
  dispose(): void { this.controller?.abort(); this.mountedLibrary?.unmount(); this.root = undefined; this.history = []; }

  private assertSession(): void {
    assertGm(this.game);
    assertExactRuntime(this.game);
    const world = this.game.world?.id, user = this.game.user?.id;
    if (!world || !user) throw new Error('无法核对世界和 GM，请重新打开工作台。');
    const scope = world + ':' + user;
    if (this.scope && scope !== this.scope) throw new Error('世界或 GM 已改变，请重新打开工作台。');
    this.scope = scope;
  }

  private el<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.root!.querySelector<T>('[data-gear-' + name + ']')!;
  }

  private worldItems(): any[] {
    return (this.game.items?.contents ?? Array.from(this.game.items?.values?.() ?? []))
      .filter((entry: any) => !entry.parent && !entry.pack && supported.has(entry.type) && entry.uuid === 'Item.' + entry.id)
      .sort((a: any, b: any) => a.name.localeCompare(b.name, 'zh-CN'));
  }

  private item(id?: string): any {
    const item = id && (this.game.items?.get?.(id) ?? this.worldItems().find(entry => entry.id === id));
    if (!item || item.parent || item.pack || item.uuid !== 'Item.' + id || !supported.has(item.type)) {
      throw new Error('请从世界物品目录选择装备、武器、消耗品或工具。角色背包、合集和法术不在此入口编辑。');
    }
    return item;
  }

  private renderLists(): void {
    const cards = this.worldItems();
    for (const key of ['target', 'copy-item']) {
      const select = this.el<HTMLSelectElement>(key);
      const previous = key === 'target' ? this.page.targetId : select.value;
      this.options(select, cards.map(card => [card.id, card.name + ' · ' + (card.folder?.name ?? '世界') + ' · ' + card.id.slice(-5)]),
        cards.length ? '选择世界物品' : '没有可选的物品');
      if (previous && cards.some(card => card.id === previous)) select.value = previous;
    }
    this.renderCopyList();
  }

  private options(select: HTMLSelectElement, pairs: string[][], placeholder?: string): void {
    select.replaceChildren();
    for (const [id, label] of placeholder ? [['', placeholder], ...pairs] : pairs) {
      const option = select.ownerDocument.createElement('option');
      option.value = id!;
      option.textContent = label!;
      select.append(option);
    }
  }

  private renderCopyList(): void {
    const id = this.el<HTMLSelectElement>('copy-item').value;
    const source = id ? this.item(id).toObject() : undefined;
    const activities = Object.values<GearRecord>(source?.system?.activities ?? {});
    const effects: GearRecord[] = source?.effects ?? [];
    const choices = [
      ...activities.map(a => ['a:' + a._id, '活动 · ' + (a.name || a.type)]),
      ...effects.map(e => ['e:' + e._id, '效果 · ' + e.name]),
    ];
    this.options(this.el('copy-entry'), choices, choices.length ? undefined : '没有可复制的能力');
    this.el<HTMLButtonElement>('insert-copy').disabled = !choices.length;
  }

  private renderPool(fill: boolean): void {
    const { before, draft: { pool } } = this.page;
    const uses = before?.system?.uses;
    const enabled = this.el<HTMLInputElement>('pool-enable');
    enabled.checked = !!pool;
    enabled.disabled = !!uses?.max && !readPool(before);
    this.el('pool-label').textContent = before ? '修改共用充能配置' : '设置物品充能';
    this.el('pool').hidden = !pool;
    this.el('formula').hidden = !pool?.period;
    this.el('pool-summary').textContent = pool ? '上限 ' + (pool.max || '待填') : uses?.max ? '保留原卡 · 已用 ' + uses.spent + '/' + uses.max : '未设置';
    this.el('pool-help').textContent = enabled.disabled ? '原有次数使用动态公式或复合恢复，将保留原设置。'
      : before ? '修改上限不会重置已用次数。不勾选则原样保留。' : '活动可从共用池扣费，也可设置独立次数。';
    if (fill) for (const field of this.root!.querySelectorAll<HTMLInputElement>('[data-pool]')) {
      field.value = String(pool?.[field.dataset.pool as keyof GearResource] ?? '');
    }
    if (!pool?.period) this.root!.querySelector<HTMLInputElement>('[data-pool="formula"]')!.value = '';
  }

  private renderEditor(): void {
    const { draft, before, copy, copyName, rule } = this.page;
    this.el('target-panel').hidden = this.mode !== 'modify';
    this.el('editable').hidden = this.mode === 'modify' && !before;
    this.el('current').hidden = !before;
    this.el('name').textContent = before?.name ?? '';
    this.el('basics').hidden = !draft.basics;
    this.el('copy-option').hidden = !before;
    this.el('copy-label').hidden = !copy;
    this.el<HTMLInputElement>('as-copy').checked = copy;
    this.el<HTMLInputElement>('copy-name').value = copyName;
    this.el<HTMLTextAreaElement>('rule').value = rule;
    this.el<HTMLButtonElement>('connection').hidden = !this.services.openConnectionSettings;
    if (draft.basics) for (const input of this.root!.querySelectorAll<HTMLInputElement>('[data-basic]')) {
      const value = draft.basics[input.dataset.basic as keyof GearBasics];
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else input.value = String(value ?? '');
    }
    this.renderPool(true);
    this.renderLists();
    this.renderForm();
    this.renderHistory();
    this.mountedLibrary?.unmount();
    this.mountedLibrary = this.page.library ??= new GearLibraryPanel(this.game, this.foundry, this.scope!,
      draft, before, (title, body) => this.confirm(title, body), incoming => this.append(incoming));
    this.mountedLibrary.mount(this.root!);
    this.renderReview();
  }

  private renderForm(): void {
    const page = this.page;
    mountGearForm(this.el('form'), page.draft, page.before, () => this.invalidate(), {
      pickLink: kind => pickGearLink(this.game, this.foundry, kind),
    });
  }

  private invalidate(): void {
    this.page.library?.renderSources();
    const refreshReview = !!this.page.preview || !this.page.dirty;
    this.page.preview = undefined;
    this.page.dirty = true;
    this.page.error = '';
    this.page.status = '草稿已修改，请重新检查并预览。';
    if (refreshReview) this.renderReview();
    else this.syncBusy();
  }

  private renderReview(): void {
    const page = this.page;
    const { before, preview, saved } = page;
    const existing = this.mode === 'modify';
    const ready = !existing || !!before;
    this.el('heading').textContent = preview ? '核对变更' : saved ? '保存结果' : before ? '原物品' : '预览';
    this.el('state').textContent = preview ? '等待确认' : saved ? '已读回' : page.dirty ? '草稿' : '';
    this.el('before').innerHTML = before && !preview && !saved ? renderGearInventory(before, { editable: true }) : '';
    const result = this.el('result');
    if (preview) {
      result.innerHTML = renderGearDiff(before, preview.plan.after, { asCopy: page.copy })
        + preview.links.map(label => '<p class="forge-gear-hint">' + escapeHtml(label) + '</p>').join('');
      if (preview.destination) {
        const destination = result.ownerDocument.createElement('p');
        destination.className = 'forge-gear-hint';
        destination.textContent = '保存位置 · ' + preview.destination;
        result.append(destination);
      }
      const abilities = Object.values<GearRecord>(preview.plan.after.system.activities ?? {});
      const repeated = abilities.filter(a => a.name && page.draft.activities.some(d => d.id === a._id)
        && abilities.some(other => other._id !== a._id && other.name?.trim() === a.name.trim()));
      if (repeated.length) {
        const warning = result.ownerDocument.createElement('p');
        warning.className = 'forge-gear-notice';
        warning.textContent = '卡片上有同名活动，请核对是否重复添加了“' + [...new Set(repeated.map(a => a.name))].join('”、“') + '”。';
        result.prepend(warning);
      }
    } else if (saved) {
      result.innerHTML = renderGearInventory(saved.after, { editable: false });
    } else if (!ready || !before) {
      result.textContent = existing ? '载入世界物品后，可在这里选择要修改的活动或效果。' : '填写左侧资料，添加活动或效果，再点“检查并预览”。';
    } else result.replaceChildren();
    this.el('open').hidden = !saved;
    this.el('editable').hidden = !ready || !!saved;
    this.el('clear').textContent = saved ? '继续制作' : '清空草稿';
    this.el('preview').hidden = !!saved;
    this.el('preview').textContent = preview ? '返回编辑' : '检查并预览';
    this.el('commit').hidden = !!saved;
    this.el('commit').textContent = page.copy ? '另存为新物品' : existing ? '应用到原物品' : '创建物品';
    this.syncBusy();
  }

  private renderHistory(): void {
    this.el('history').hidden = !this.history.length;
    const root = this.el('receipts');
    root.replaceChildren();
    this.history.forEach((receipt, index) => {
      const row = root.ownerDocument.createElement('div');
      row.className = 'forge-gear-actions';
      const button = root.ownerDocument.createElement('button');
      button.type = 'button';
      button.dataset.gearUndo = String(index);
      button.textContent = receipt.kind === 'updated' ? '撤销修改' : '撤销创建';
      row.append(receipt.name + ' · ' + receipt.id.slice(-5), button);
      root.append(row);
    });
  }

  private syncBusy(): void {
    if (!this.root) return;
    this.root.querySelector<HTMLElement>('.forge-gear-editor')!.inert = this.busy;
    this.el('template-editor').inert = this.busy;
    this.el('template-actions').inert = this.busy;
    this.el('before').inert = this.busy;
    this.el('history').inert = this.busy;
    this.el<HTMLButtonElement>('clear').disabled = this.busy;
    this.el<HTMLButtonElement>('open').disabled = this.busy;
    this.el<HTMLButtonElement>('preview').disabled = this.busy || (this.mode === 'modify' && !this.page.targetId);
    this.el<HTMLButtonElement>('commit').disabled = this.busy || !this.page.preview;
    this.el('stop').hidden = !this.controller;
    this.el('error').hidden = !this.page.error;
    this.el('error').textContent = this.page.error;
    this.el('status').textContent = this.page.status;
    this.services.changed();
  }

  private fail(error: unknown): void {
    this.page.error = message(error);
    this.page.status = '';
    this.syncBusy();
  }

  private async run(button?: HTMLButtonElement, drop?: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const page = this.page;
    page.error = '';
    this.syncBusy();
    try {
      this.assertSession();
      if (drop !== undefined) {
        let data;
        try { data = JSON.parse(drop); } catch { throw new Error('请拖入世界物品目录中的物品。'); }
        const match = data?.type === 'Item' && typeof data.uuid === 'string' && /^Item\.([a-zA-Z0-9]{16})$/u.exec(data.uuid);
        if (!match) throw new Error('只能拖入当前世界的物品，不能拖入角色背包或合集原件。');
        await this.load(match[1]);
        return;
      }
      if (!button) return;
      const d = button.dataset;
      if ('gearRefresh' in d) this.renderLists();
      else if ('gearLoad' in d) await this.load(this.el<HTMLSelectElement>('target').value);
      else if ('gearReload' in d) await this.load(page.targetId);
      else if ('gearClear' in d) {
        if (page.dirty && !await this.confirm('清空当前草稿？', '尚未提交的修改会丢失，已保存的世界物品不会改变。')) return;
        this.pages[this.mode] = blank(this.mode);
        this.renderEditor();
      } else if ('gearPreview' in d) {
        if (page.preview) {
          page.preview = undefined;
          page.status = '可继续修改，完成后请重新预览。';
          this.renderReview();
        } else await this.preview();
      } else if ('gearCommit' in d) await this.commit();
      else if ('gearUndo' in d) await this.undo(Number(d.gearUndo));
      else if ('gearOpen' in d) {
        const target = this.item(page.saved?.id);
        if (!target.sheet?.render) throw new Error('无法打开卡片，请在物品目录中查看。');
        await target.sheet.render(true);
      } else if ('gearConnection' in d) this.services.openConnectionSettings?.();
      else if ('gearAi' in d) await this.analyze();
      else if (button.closest('[data-gear-tool="library"], [data-gear-template-actions]')) {
        const status = await page.library!.run(d);
        if (status) page.status = status;
      } else if ('gearInsertCopy' in d) {
        const origin = this.item(this.el<HTMLSelectElement>('copy-item').value).toObject();
        const key = this.el<HTMLSelectElement>('copy-entry').value;
        this.copy(origin, key.slice(2), key.startsWith('a:'), false);
      } else if (d.gearEditActivity || d.gearEditEffect || d.gearCopyActivity) {
        if (!page.before) throw new Error('请先载入物品。');
        this.copy(page.before, (d.gearEditActivity ?? d.gearEditEffect ?? d.gearCopyActivity)!,
          !d.gearEditEffect, !d.gearCopyActivity);
      }
    } catch (error) { this.fail(error); }
    finally { this.busy = false; this.syncBusy(); }
  }

  private async confirm(title: string, text: string): Promise<boolean> {
    const dialog = this.foundry?.applications?.api?.DialogV2;
    if (!dialog?.confirm) throw new Error('确认窗口不可用，未进行修改。');
    return await dialog.confirm({ window: { title }, content: '<p>' + escapeHtml(text) + '</p>', modal: true, rejectClose: false }) === true;
  }

  private async load(id?: string): Promise<void> {
    this.item(id);
    if (this.page.dirty && !await this.confirm('重新载入原物品？', '将放弃本页尚未提交的修改，其他草稿保留。')) return;
    this.assertSession();
    const before = this.item(id).toObject();
    this.pages.modify = { ...blank('modify'), targetId: id, before, copyName: before.name + ' · 副本', status: '原卡已载入。可直接添加能力，或从右侧选择修改项。' };
    this.renderEditor();
  }

  private copy(source: GearRecord, id: string, activity: boolean, edit: boolean): void {
    const incoming = activity ? importGearActivity(source, id, edit) : importGearEffect(source, id, edit);
    if (edit) {
      this.page.edits.add((activity ? 'a:' : 'e:') + id);
    }
    this.append(incoming);
  }

  private append(incoming: GearDraft): void {
    const { draft, before } = this.page;
    if (incoming.activities.some(a => draft.activities.some(other => other.id === a.id))
      || incoming.effects.some(e => draft.effects.some(other => other.id === e.id))) throw new Error('该项目已在左侧编辑，请直接修改。');
    if (incoming.pool && !draft.pool && !before?.system?.uses?.max) {
      draft.pool = incoming.pool;
      this.el<HTMLDetailsElement>('pool-panel').open = true;
      this.renderPool(true);
    }
    draft.activities.push(...incoming.activities);
    draft.effects.push(...incoming.effects);
    this.renderForm();
    this.invalidate();
    this.page.status = incoming.activities.some(a => a.type === 'cast' || a.type === 'summon')
      ? '已加入草稿，请核对法术或召唤来源。' : '已加入草稿，请核对配置和资源。';
  }

  private async analyze(): Promise<void> {
    const text = this.page.rule.trim();
    if (!text) throw new Error('请先填写一条完整的能力说明。');
    const controller = new AbortController();
    const options = this.services.getAiOptions(controller);
    if (!claimForgeAiJob(controller)) throw new Error('已有 AI 任务运行中，请稍后重试。');
    this.controller = controller;
    this.page.status = '正在整理这一条规则…';
    this.syncBusy();
    try {
      const candidate = await analyzeGearRule(text, options, controller.signal);
      this.assertSession();
      if (controller.signal.aborted) return;
      this.append(candidate);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      if (controller.signal.aborted) this.page.status = '已停止整理，原文和已有能力保留。';
      this.controller = undefined;
      releaseForgeAiJob(controller);
    }
  }

  private async preview(): Promise<void> {
    const page = this.page;
    if (this.mode === 'modify' && !page.targetId) throw new Error('请先载入世界物品。');
    const invalid = [...this.root!.querySelectorAll<HTMLInputElement>('[data-basic]:invalid, [data-gear-field]:invalid, [data-pool]:invalid, [data-gear-copy-name]:invalid')]
      .find(field => !field.closest('[hidden]'));
    if (invalid) {
      for (let node: HTMLElement | null = invalid; node; node = node.parentElement) {
        if (node.tagName === 'DETAILS') (node as HTMLDetailsElement).open = true;
      }
      this.root!.querySelector<HTMLElement>('.forge-gear-editor')!.inert = false;
      invalid.focus();
      invalid.reportValidity();
      throw new Error('请检查表单中标出的必填项或数值范围。');
    }
    const draft = structuredClone(page.draft);
    const changes = compileGearDraft(draft, page.before);
    changes.replaceActivityIds = draft.activities.filter(a => page.edits.has('a:' + a.id)).map(a => a.id);
    changes.replaceEffectIds = draft.effects.filter(e => page.edits.has('e:' + e.id)).map(e => e.id);
    if (page.copy) changes.fields.name = gearItemName(page.copyName);
    const links = await verifyGearLinks(this.game, this.foundry, draft);
    const plan = await prepareGearPlan(this.game, page.targetId, changes, page.copy);
    if (page.before && hashArtifact(jsonData(page.before)) !== hashArtifact(jsonData(plan.before!))) {
      throw new Error('载入后原物品已改变，请先保存需要的能力模板，再重新读取原卡核对。');
    }
    if (JSON.stringify(draft) !== JSON.stringify(page.draft)) throw new Error('检查期间草稿已变化，请重新预览。');
    const destination = !page.targetId || page.copy ? describeForgeWorldFolder(this.game, 'Item') : '';
    page.preview = { plan, links, destination };
    page.status = '预检完成，尚未写入世界。请核对右侧变更。';
    this.renderReview();
    const review = this.root!.querySelector<HTMLElement>('.forge-gear-review')!;
    review.scrollTop = 0;
    review.scrollIntoView?.({ block: 'nearest' });
  }

  private async commit(): Promise<void> {
    const page = this.page;
    const preview = page.preview;
    if (!preview) throw new Error('请先检查并预览当前草稿。');
    const { plan } = preview;
    const update = !!plan.targetId && !plan.asCopy;
    const duplicate = !update && this.worldItems().some(item => item.name?.trim().toLowerCase() === plan.after.name.trim().toLowerCase());
    const title = update ? '确认修改原物品？' : plan.asCopy ? '确认另存为新物品？' : '确认创建物品？';
    const message = (duplicate ? '世界中已有同名物品，本次仍会创建独立的新卡。' : '')
      + (update ? '将修改世界物品“' + plan.before!.name + '”（' + plan.targetId + '）。'
          : '将创建“' + plan.after.name + '”。')
      + '请确认已核对预览。不会同步修改角色背包或合集。';
    if (!await this.confirm(title, message)) return;
    this.assertSession();
    if (!update && describeForgeWorldFolder(this.game, 'Item') !== preview.destination) {
      throw new Error('归档位置已改变，请返回编辑后重新预览。');
    }
    const links = await verifyGearLinks(this.game, this.foundry, page.draft);
    if (JSON.stringify(links) !== JSON.stringify(preview.links)) throw new Error('引用的法术或生物已改变，请返回编辑后重新预览。');
    if (page.preview !== preview) throw new Error('草稿已经改变，请重新预览。');
    page.preview = undefined;
    page.status = '正在写入并核对保存结果…';
    this.syncBusy();
    let receipt: GearReceipt;
    try { receipt = await commitGearPlan(this.game, plan); }
    catch (error) { this.renderReview(); throw error; }
    page.saved = receipt;
    page.dirty = false;
    this.history.unshift(receipt);
    page.status = (update ? '已更新' : '已创建') + '并核对“' + receipt.name + '”。可在本次修改记录中撤销。';
    this.renderEditor();
    this.el<HTMLDetailsElement>('history').open = true;
  }

  private async undo(index: number): Promise<void> {
    const receipt = this.history[index];
    if (!receipt) throw new Error('此记录已不可用。');
    const creating = receipt.kind === 'created';
    if (!await this.confirm(creating ? '撤销本次创建？' : '撤销本次修改？',
      (creating ? '将删除本次新建的世界物品“' : '将撤销对世界物品“') + receipt.name
      + (creating ? '”。' : '”的本次变更。') + '如果卡片后来有改动，将停止撤销。')) return;
    this.assertSession();
    await undoGearPlan(this.game, receipt);
    this.history.splice(index, 1);
    for (const key of ['gear', 'modify'] as const) {
      if (this.pages[key].saved === receipt) this.pages[key] = blank(key);
      if (this.pages[key].targetId === receipt.id) this.pages[key].preview = undefined;
    }
    this.page.status = '已撤销“' + receipt.name + '”的本次' + (creating ? '创建。' : '修改。');
    this.renderEditor();
  }
}

function jsonData(source: GearRecord) {
  return JSON.parse(JSON.stringify(source));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
