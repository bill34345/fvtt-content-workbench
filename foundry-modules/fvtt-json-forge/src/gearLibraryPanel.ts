import type { GearDraft, GearRecord, GearResource } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { GearLibrary, gearTemplateNameKey, remap, type Template } from './gearLibrary';
import { GearWorldLibrary, type CreatureWorldTemplate, type WorldTemplate } from './gearWorldLibrary';
import { creatureToGear } from './creatureGearBridge';
import { describeAbilityGroup } from './creatureAbilityData';
import { extractGearTemplate } from './gearTemplateDraft';
import { mountGearForm } from './gearForm';

type ItemChoice = Template & { key: string; origin: '内置' | '本机' | '世界'; category: string; saved?: WorldTemplate };
type Choice = ItemChoice | (CreatureWorldTemplate & { key: string; origin: '生物'; summary: string; saved?: never });
type Editing = Omit<Template, 'id'> & { category: string; original?: WorldTemplate; changed: boolean };

export class GearLibraryPanel {
  private root?: HTMLElement;
  private world?: GearWorldLibrary;
  private choices: Choice[] = [];
  private editing?: Editing;
  private readId = 0;
  private localError = '';
  private worldError = '';
  private selected = '';
  private search = '';
  private filter = '';
  private name = '';
  private category = '';
  private source = 'all';
  private notice = '';

  constructor(
    private readonly game: any, private readonly foundry: any, private readonly scope: string,
    private readonly draft: GearDraft, private readonly before: GearRecord | undefined,
    private readonly confirm: (title: string, body: string) => Promise<boolean>,
    private readonly append: (value: GearDraft) => void,
  ) {}

  get dirty(): boolean { return !!this.editing?.changed; }

  private get store(): GearWorldLibrary { return this.world ??= new GearWorldLibrary(this.game, this.foundry); }

  private el<T extends HTMLElement = HTMLElement>(name: string): T {
    return this.root!.querySelector<T>('[data-gear-' + name + ']')!;
  }

  private field(name: string) { return this.el<HTMLInputElement | HTMLSelectElement>(name); }

  mount(root: HTMLElement): void {
    this.root = root;
    const panel = root.querySelector<HTMLDetailsElement>('[data-gear-tool="library"]')!;
    const bind = (key: string, value: string, update: (value: string) => void) => {
      const input = this.field(key);
      input.value = value;
      const apply = () => update(input.value);
      if (input.tagName === 'SELECT') input.onchange = apply;
      else input.oninput = apply;
    };
    this.readLocal();
    this.renderSources();
    this.renderChoices();
    bind('template-name', this.name, value => this.name = value);
    bind('template-category', this.category, value => this.category = value);
    bind('template-search', this.search, value => { this.search = value; this.renderChoices(); });
    bind('template-filter', this.filter, value => { this.filter = value; this.renderChoices(); });
    bind('template-source', this.source, value => this.source = value);
    bind('template', this.selected, value => { this.selected = value; this.describe(); });
    panel.ontoggle = () => { if (panel.open && root === this.root) void this.refresh(); };
    this.renderEditing();
    if (panel.open) void this.refresh();
  }

  unmount(): void {
    this.root = undefined;
    this.readId++;
  }

  private readLocal(): void {
    let entries = GearLibrary.builtins();
    this.localError = '';
    try {
      entries = new GearLibrary(this.scope, this.root!.ownerDocument.defaultView?.localStorage).list(count => {
        this.localError = '已跳过 ' + count + ' 条无效或重复的本机旧模板，原记录已保留。';
      });
    } catch (error) { this.localError = '旧模板读取失败：' + message(error); }
    const world = this.choices.filter(isWorld);
    this.choices = [...entries.map((item): Choice => ({
      ...item, key: item.builtin ? item.id : 'local:' + item.id,
      origin: item.builtin ? '内置' : '本机', category: '',
    })), ...world];
  }

  private async refresh(): Promise<void> {
    const id = ++this.readId;
    this.readLocal();
    this.el('library-status').textContent = '正在读取世界能力库…';
    let entries: Choice[] = [];
    let error = '';
    try {
      const { gear, creature } = await this.store.listAll();
      entries = [...gear.map(worldChoice), ...creature.map((item): Choice => ({
        ...item, key: 'creature:' + item.id, origin: '生物', summary: describeAbilityGroup(item.draft),
      }))];
    }
    catch (cause) { error = '世界能力库读取失败：' + message(cause); }
    if (id !== this.readId || !this.root) return;
    this.worldError = error || this.store.warning;
    this.choices = [...this.choices.filter(item => !isWorld(item)), ...entries];
    this.renderChoices();
  }

  private options(key: string, items: Map<string, string>, preferred: string): string {
    const select = this.el<HTMLSelectElement>(key);
    select.replaceChildren();
    for (const [value, label] of items) {
      const option = select.ownerDocument.createElement('option');
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    if (items.has(preferred)) select.value = preferred;
    return select.value;
  }

  renderSources(): void {
    const items = new Map([['all', '草稿中的全部活动和效果']]);
    for (const a of this.draft.activities) items.set('a:' + a.id, '草稿活动 · ' + (a.name || '未命名'));
    for (const e of this.draft.effects) if (e.transfer) items.set('e:' + e.id, '被动效果 · ' + (e.name || '未命名'));
    for (const a of Object.values<GearRecord>(this.before?.system?.activities ?? {})) {
      if (!items.has('a:' + a._id)) items.set('a:' + a._id, '原卡活动 · ' + (a.name || a.type));
    }
    for (const e of this.before?.effects ?? []) {
      if (e.transfer && !this.draft.effects.some(d => d.id === e._id)) items.set('e:' + e._id, '原卡被动 · ' + e.name);
    }
    // Removing one ability must not expand a shared save to the entire draft.
    if (!items.has(this.source)) {
      this.source = '';
      items.set('', '原选择已失效，请重新选择保存内容');
    }
    this.source = this.options('template-source', items, this.source);
  }

  private renderChoices(): void {
    const categories = new Map([['', '全部分类']]);
    for (const entry of this.choices) if (entry.category) categories.set(entry.category, entry.category);
    this.filter = this.options('template-filter', categories, this.filter);
    const query = gearTemplateNameKey(this.search);
    const visible = new Map<string, string>();
    for (const entry of this.choices) {
      if (this.filter && entry.category !== this.filter) continue;
      const parts = [entry.name, entry.category, ...abilityDetails(entry)];
      if (query && !parts.some(part => gearTemplateNameKey(part).includes(query))) continue;
      visible.set(entry.key, [entry.origin, entry.category, entry.name].filter(Boolean).join(' · '));
    }
    if (!visible.size) visible.set('', '没有匹配的能力');
    this.selected = this.options('template', visible, this.selected);
    this.el('migrate').hidden = !this.choices.some(c => c.origin === '本机');
    const error = this.el('library-error');
    error.textContent = [this.localError, this.worldError].filter(Boolean).join(' ');
    error.hidden = !error.textContent;
    this.el('library-status').textContent = this.notice || (this.worldError ? '' :
      '世界模板 ' + this.choices.filter(isWorld).length + ' 条 · 加入后可独立修改。');
    this.describe();
  }

  private describe(): void {
    const entry = this.choices.find(c => c.key === this.selected);
    this.el('edit-template').hidden = this.el('remove-template').hidden = !entry?.saved;
    const info = this.el('template-info');
    const copy = this.el<HTMLButtonElement>('copy-template');
    copy.textContent = entry?.origin === '生物' ? '另存为物品模板' : '另存模板';
    const summary = entry ? abilityDetails(entry) : [];
    let unavailable = '';
    if (entry?.origin === '生物') {
      try {
        creatureToGear(entry.draft);
        summary.unshift('生物能力可加入物品，修改副本不影响原模板');
      } catch (error) {
        unavailable = message(error);
        summary.unshift(unavailable + ' 请在生物的手工蓝图中使用。');
      }
    } else if (entry) {
      if (entry.origin === '本机') summary.unshift('仅此浏览器可见');
      if (entry.draft.pool) summary.push('共用上限 ' + entry.draft.pool.max);
    }
    info.textContent = summary.join(entry?.origin === '生物' ? '\n' : ' · ');
    info.classList.toggle('forge-gear-notice', !!unavailable);
    this.el<HTMLButtonElement>('insert').disabled = copy.disabled = !entry || !!unavailable;
  }

  private selectSaved(saved: WorldTemplate, notice: string): string {
    this.readId++;
    this.choices = [...this.choices.filter(t => t.saved?.id !== saved.id), worldChoice(saved)];
    this.selected = 'world:' + saved.id;
    this.search = this.filter = this.field('template-search').value = '';
    this.notice = notice;
    this.renderChoices();
    return notice;
  }

  async run(action: DOMStringMap): Promise<string | undefined> {
    if ('gearRefreshLibrary' in action) {
      this.notice = '';
      await this.refresh();
      return;
    }
    if ('gearMigrate' in action) return this.migrate();
    if ('gearTemplateSave' in action) return this.saveEdit();
    if ('gearTemplateCancel' in action) {
      if (this.dirty && !await this.confirm('放弃模板修改？', '未保存的模板修改会丢失，物品草稿保持不变。')) return;
      this.editing = undefined;
      this.renderEditing();
      return '已返回物品草稿。';
    }
    if ('gearStore' in action) {
      if (!this.field('template-source').value) throw new Error('原选择已失效，请重新选择保存内容。');
      const draft = extractGearTemplate(this.draft, this.before, this.field('template-source').value);
      if (!draft.activities.length && !draft.effects.length) throw new Error('请先添加能力，或在「保存内容」中选择一条原卡活动或被动效果。');
      const saved = await this.store.create(this.field('template-name').value.trim(), this.field('template-category').value.trim(), draft);
      this.name = this.field('template-name').value = '';
      return this.selectSaved(saved, '已保存“' + saved.name + '”到当前世界的「Forge 能力库」。物品草稿尚未提交。');
    }
    const entry = this.choices.find(c => c.key === this.field('template').value);
    if (!entry) throw new Error('请选择要使用的能力。');
    if ('gearRemoveTemplate' in action) {
      if (!entry.saved) throw new Error('只能删除当前世界的自定义模板。');
      if (!await this.confirm('从世界能力库删除模板？', '将删除“' + entry.name + '”，其他 GM 也将无法再使用这个模板。已有物品不受影响。')) return;
      await this.store.remove(entry.saved);
      this.readId++;
      this.choices = this.choices.filter(c => c.key !== entry.key);
      this.notice = '已从世界能力库删除“' + entry.name + '”。';
      this.renderChoices();
      return this.notice;
    }
    if ('gearInsert' in action) {
      this.append(await this.copyDraft(entry));
      return;
    }
    if ('gearCopyTemplate' in action || 'gearEditTemplate' in action) {
      const copying = 'gearCopyTemplate' in action;
      if (!copying && !entry.saved) throw new Error('这里只能直接编辑世界中的物品模板。');
      this.editing = { name: copying ? entry.name + ' · 副本' : entry.name, category: entry.category,
        draft: await this.copyDraft(entry), original: copying ? undefined : entry.saved, changed: false };
      this.renderEditing();
      return copying ? '另存为独立的世界模板。' : '正在编辑世界模板，物品草稿已保留。';
    }
  }

  private async copyDraft(entry: Choice): Promise<GearDraft> {
    if (isWorld(entry)) {
      const { gear, creature } = await this.store.listAll();
      const current = (entry.origin === '生物' ? creature : gear).find(t => t.id === entry.id);
      if (!current || current.name !== entry.name || current.category !== entry.category
        || JSON.stringify(current.draft) !== JSON.stringify(entry.draft)) {
        throw new Error('这个模板已改变，请刷新能力库后重新选择。');
      }
    }
    // The bridge allocates fresh activity and effect IDs as one linked group.
    return entry.origin === '生物' ? creatureToGear(entry.draft) : remap(entry.draft);
  }

  private async migrate(): Promise<string | undefined> {
    this.readLocal();
    const local = this.choices.filter((c): c is ItemChoice => c.origin === '本机');
    if (!local.length) throw new Error(this.localError || '此浏览器没有可导入的旧模板。');
    if (!await this.confirm('将旧模板导入当前世界？',
      '将把本机的 ' + local.length + ' 条旧模板复制到「Forge 能力库」，有权限的 GM 可见。同名跳过，浏览器原件全部保留。')) return;
    const { gear, creature } = await this.store.listAll();
    const names = new Set([...gear, ...creature].map(t => gearTemplateNameKey(t.name)));
    let count = 0;
    const skipped: string[] = [];
    for (const entry of local) {
      const key = gearTemplateNameKey(entry.name);
      if (names.has(key)) { skipped.push(entry.name); continue; }
      try { await this.store.create(entry.name.trim(), '本机导入', remap(entry.draft)); }
      catch (error) {
        this.notice = '已导入 ' + count + ' 条，原件仍在本机。';
        await this.refresh();
        throw new Error(this.notice + '导入“' + entry.name + '”时停止：' + message(error));
      }
      names.add(key);
      count++;
    }
    this.notice = '已导入 ' + count + ' 条，本机模板保留。' + (skipped.length ? '同名跳过 ' + skipped.length + ' 条：' + skipped.join('、') : '');
    this.search = this.filter = this.field('template-search').value = '';
    await this.refresh();
    return this.notice;
  }

  private renderEditing(): void {
    const edit = this.editing;
    this.el('item-editor').hidden = this.el('item-actions').hidden = !!edit;
    this.el('template-editor').hidden = this.el('template-actions').hidden = !edit;
    const container = this.el('edit-form');
    container.replaceChildren();
    if (!edit) return;
    this.el('edit-title').textContent = edit.original ? '编辑世界模板' : '另存到世界能力库';
    this.el('template-save').textContent = edit.original ? '保存模板修改' : '保存新模板';
    this.field('edit-name').value = edit.name;
    this.field('edit-category').value = edit.category;
    const summary = () => {
      this.el('edit-summary').textContent = [edit.name, edit.category, edit.draft.activities.length + ' 项活动',
        edit.draft.effects.length + ' 项效果'].filter(Boolean).join(' · ');
    };
    const changed = () => { edit.changed = true; summary(); };
    this.field('edit-name').oninput = () => { edit.name = this.field('edit-name').value; changed(); };
    this.field('edit-category').oninput = () => { edit.category = this.field('edit-category').value; changed(); };
    const enable = this.el<HTMLInputElement>('edit-enable');
    const max = this.el<HTMLInputElement>('edit-max');
    const period = this.el<HTMLSelectElement>('edit-period');
    const formula = this.field('edit-formula');
    const periods = this.root!.querySelector<HTMLSelectElement>('[data-pool="period"]')!;
    period.replaceChildren(...[...periods.options].map(opt => opt.cloneNode(true)));
    const pool = edit.draft.pool;
    enable.checked = !!pool;
    max.value = String(pool?.max ?? 3);
    period.value = pool?.period ?? 'dawn';
    formula.value = pool?.formula ?? '';
    const toggle = () => {
      this.el('edit-pool').hidden = !enable.checked;
      this.el('edit-recovery').hidden = !period.value;
    };
    enable.onchange = max.oninput = period.onchange = formula.oninput = () => {
      toggle();
      edit.draft.pool = enable.checked ? { max: max.valueAsNumber, period: period.value as GearResource['period'],
        ...(period.value && formula.value.trim() ? { formula: formula.value.trim() } : {}) } : undefined;
      changed();
    };
    toggle();
    mountGearForm(container, edit.draft, undefined, changed, { template: true });
    summary();
  }

  private async saveEdit(): Promise<string> {
    const edit = this.editing;
    if (!edit) throw new Error('请先选择模板。');
    const name = edit.name.trim(), category = edit.category.trim();
    const saved = edit.original
      ? await this.store.update(edit.original, name, category, edit.draft)
      : await this.store.create(name, category, edit.draft);
    this.editing = undefined;
    this.renderEditing();
    return this.selectSaved(saved, '世界能力库已保存“' + saved.name + '”。已有物品和当前草稿未改变。');
  }
}

function isWorld(entry: Choice): boolean {
  return entry.origin === '世界' || entry.origin === '生物';
}

function abilityDetails(entry: Choice): string[] {
  if (entry.origin === '生物') return [entry.summary];
  return [...entry.draft.activities.map(a => a.name), ...entry.draft.effects.map(e => e.name)];
}

function worldChoice(saved: WorldTemplate): Choice {
  return { ...saved, saved, key: 'world:' + saved.id, origin: '世界' };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
