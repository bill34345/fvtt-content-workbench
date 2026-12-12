import type { CreatureBlueprintComponent as Ability } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { CreatureWorldLibrary, type CreatureWorldTemplate, type WorldTemplate } from './gearWorldLibrary';
import { GearLibrary, gearTemplateNameKey } from './gearLibrary';
import { decodeAbilityGroup, describeAbilityGroup } from './creatureAbilityData';
import { gearToCreature } from './creatureGearBridge';
import { npcAbilities } from './creatureActorSource';
import {
  bindBlueprintComponents, componentMarkup, componentToCore, coreComponentToDraft,
  changeComponentList, COMPONENT_LABELS, type BlueprintComponentDraft as Draft,
} from './creatureBlueprintEditor';
import { assertExactRuntime, assertGm } from './runtime';
import { escapeHtml } from './itemPreview';

type Choice = {
  key: string;
  name: string;
  category: string;
  origin: '生物' | '物品' | '示例';
  components?: Ability[];
  saved?: CreatureWorldTemplate;
  note?: string;
};
type Edit = { name: string; category: string; cards: Draft[]; original?: CreatureWorldTemplate; dirty: boolean };
type Host = {
  active(): boolean;
  components(): Draft[];
  insert(cards: Draft[]): void;
  changed(): void;
};

const examples: Choice[] = [
  { key: 'example-frost', name: '寒霜迸发 Frost Burst', origin: '示例', category: '范围豁免',
    components: [{ type: 'save', name: '寒霜迸发 Frost Burst', range: 60, template: { type: 'sphere', size: 10 },
      dc: 15, ability: 'dex', damage: { formula: '4d6', type: 'cold' }, success: 'half', failureStatus: 'prone', recharge: 5 }] },
  { key: 'example-sense', name: '敏锐嗅觉 Keen Smell', origin: '示例', category: '感知',
    components: [{ type: 'trait', name: '敏锐嗅觉 Keen Smell', description: '该生物进行依赖嗅觉的感知（察觉）检定时具有优势。' }] },
];

function gearChoice(entry: Pick<WorldTemplate, 'id' | 'name' | 'category' | 'draft'>, builtin = false): Choice {
  const { id, name, category, draft } = entry;
  const base = { key: 'gear:' + id, name, category, origin: builtin ? '示例' as const : '物品' as const };
  try {
    const components = gearToCreature(draft);
    const note = [
      draft.activities.some(a => a.cost) && '此物品的共用充能将转为该能力的独立次数。',
      draft.effects.length && '失败状态会保留，效果名称由系统生成。',
    ].filter(Boolean).join('');
    return { ...base, components, note };
  } catch (error) { return { ...base, note: '无法完整转为生物能力。' + message(error) }; }
}

function creatureChoice(entry: CreatureWorldTemplate): Choice {
  return { key: 'creature:' + entry.id, name: entry.name, category: entry.category,
    components: entry.draft, saved: entry, origin: '生物' };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class CreatureAbilityPanel {
  private readonly store: CreatureWorldLibrary;
  private readonly scope: string;
  private panel?: HTMLDetailsElement;
  private choices: Choice[] = [];
  private selected = '';
  private source = 'all';
  private search = '';
  private category = '';
  private edit?: Edit;
  private revision = 0;
  private npcEntries: ReturnType<typeof npcAbilities> = [];
  private sourceName = '';
  private sourceCategory = '';
  busy = false;

  constructor(private readonly game: any, private readonly foundry: any, private readonly host: Host) {
    this.store = new CreatureWorldLibrary(game, foundry);
    this.scope = game.world?.id + ':' + game.user?.id;
  }

  get dirty() { return !!this.edit?.dirty; }

  private assertActive(): void {
    assertGm(this.game);
    assertExactRuntime(this.game);
    if (!this.panel || !this.host.active() || this.scope !== this.game.world?.id + ':' + this.game.user?.id) {
      throw new Error('世界、GM 或当前蓝图已改变，请重新打开工作台。');
    }
  }

  private el<T extends HTMLElement = HTMLElement>(key: string): T {
    return this.panel!.querySelector<T>('[data-ability-' + key + ']')!;
  }

  private input(key: string): HTMLInputElement { return this.el<HTMLInputElement>(key); }

  private options(key: string, values: Array<[string, string]>, selected: string, empty = '没有可用的能力'): string {
    const picker = this.el<HTMLSelectElement>(key);
    picker.replaceChildren();
    if (!values.length) values.push(['', empty]);
    for (const [value, label] of values) {
      const option = picker.ownerDocument.createElement('option');
      option.value = value;
      option.textContent = label;
      picker.append(option);
    }
    if (values.some(([id]) => id === selected)) picker.value = selected;
    return picker.value;
  }

  mount(root: HTMLElement): void {
    const panel = root.querySelector<HTMLDetailsElement>('[data-ability-library]');
    if (!panel || !panel.querySelector || this.panel === panel) return;
    const open = this.panel?.open;
    this.revision++;
    this.panel = panel;
    panel.ontoggle = () => {
      if (panel === this.panel && panel.open && this.host.active() && !this.busy) void this.refresh();
    };
    panel.onclick = event => {
      const button = (event.target as HTMLElement).closest('button');
      if (!button || button.disabled || !panel.contains(button) || button.hasAttribute('data-blueprint-command')) return;
      void this.run(button.dataset);
    };
    this.input('search').value = this.search;
    this.input('search').oninput = () => { this.search = this.input('search').value; this.renderChoices(); };
    this.input('filter').onchange = () => { this.category = this.input('filter').value; this.renderChoices(); };
    this.input('template').onchange = () => { this.selected = this.input('template').value; this.describe(); };
    this.input('name').value = this.sourceName;
    this.input('category').value = this.sourceCategory;
    this.input('name').oninput = () => this.sourceName = this.input('name').value;
    this.input('category').oninput = () => this.sourceCategory = this.input('category').value;
    this.input('source').onchange = () => this.source = this.input('source').value;
    this.input('npc').onchange = () => this.readNpc();
    this.input('npc-entry').onchange = () => this.showNpc();
    this.el('npc-panel').ontoggle = () => {
      if (panel === this.panel && this.el<HTMLDetailsElement>('npc-panel').open) this.listNpcs();
    };
    this.renderSources();
    this.renderEditor();
    this.renderChoices();
    if (open) panel.open = true;
  }

  dispose(): void { this.revision++; this.panel = undefined; }

  resetSource(): void {
    // Source component IDs can repeat when a different saved blueprint is opened.
    if (this.source !== 'all' || this.sourceName) this.source = '';
    this.sourceName = this.sourceCategory = '';
    if (!this.panel) return;
    this.input('name').value = this.input('category').value = '';
  }

  renderSources(): void {
    if (!this.panel) return;
    const items = this.host.components().map<[string, string]>((c, index) =>
      [c.id, (index + 1) + ' · ' + COMPONENT_LABELS[c.kind] + ' · ' + (c.name || '未命名')]);
    items.unshift(['all', '当前蓝图的全部能力']);
    if (!items.some(([id]) => id === this.source)) {
      this.source = '';
      items.unshift(['', '蓝图或能力已变化，请重新选择']);
    }
    this.source = this.options('source', items, this.source);
  }

  offerSave(card: Draft): void {
    if (!this.panel) return;
    if (this.edit) { this.fail('请先保存或取消当前模板编辑。'); return; }
    this.source = card.id;
    this.sourceName = this.input('name').value = card.name;
    this.renderSources();
    this.panel.open = true;
    this.el<HTMLDetailsElement>('store-panel').open = true;
    this.input('name').focus();
    this.input('name').select();
  }

  private fail(value: string): void {
    if (!this.panel) return;
    const error = this.el('error');
    error.hidden = !value;
    error.textContent = value;
    if (value) this.el('status').textContent = '';
  }

  private async refresh(): Promise<void> {
    const id = ++this.revision;
    this.fail('');
    this.el('status').textContent = '正在读取世界能力库…';
    const defaults = [...examples, ...GearLibrary.builtins().filter(e => e.id === 'builtin-thunder')
      .map(e => gearChoice({ ...e, category: '范围豁免' }, true))];
    try {
      this.assertActive();
      const { gear, creature } = await this.store.listAll();
      if (id !== this.revision) return;
      this.assertActive();
      this.choices = [...creature.map(creatureChoice), ...gear.map(t => gearChoice(t)), ...defaults];
      this.el('status').textContent = '本世界 · ' + creature.length + ' 个生物模板，' + gear.length + ' 个物品模板';
      this.fail(this.store.warning);
    } catch (error) {
      if (id !== this.revision) return;
      this.choices = defaults;
      this.fail(message(error));
    }
    if (id === this.revision && this.panel) this.renderChoices();
  }

  private renderChoices(): void {
    const categories = [...new Set(this.choices.map(t => t.category).filter(Boolean))];
    this.category = this.options('filter', [['', '全部分类'], ...categories.map<[string, string]>(c => [c, c])], this.category);
    const query = gearTemplateNameKey(this.search);
    const visible = this.choices.filter(t => (!this.category || t.category === this.category)
      && [t.name, t.category, ...(t.components ?? []).map(c => c.name)].some(s => gearTemplateNameKey(s).includes(query)));
    this.selected = this.options('template', visible.map(t => [t.key, [t.origin, t.category, t.name].filter(Boolean).join(' · ')]),
      this.selected, '没有匹配的模板');
    this.describe();
  }

  private describe(): void {
    const selected = this.choices.find(t => t.key === this.selected);
    this.el('manage').hidden = !selected?.saved;
    this.el<HTMLButtonElement>('insert').disabled = !selected?.components;
    this.el('info').textContent = selected
      ? [selected.note, selected.components && describeAbilityGroup(selected.components)].filter(Boolean).join('\n')
      : '可以添加新能力，也可以从已有生物复制。';
  }

  private actors(): any[] {
    const actors = this.game.actors;
    return (actors?.contents ?? Array.from(actors?.values?.() ?? []))
      .filter((a: any) => a.type === 'npc' && !a.parent && !a.pack && a.uuid === 'Actor.' + a.id
        && a.testUserPermission?.(this.game.user, 'OBSERVER') !== false)
      .sort((a: any, b: any) => a.name.localeCompare(b.name, 'zh-CN'));
  }

  private listNpcs(): void {
    try {
      this.assertActive();
      const actors = this.actors();
      this.options('npc', [['', actors.length ? '选择世界生物' : '未找到可读的世界生物'],
        ...actors.map<[string, string]>(a => [a.id, [a.name, a.folder?.name, a.id.slice(-5)].filter(Boolean).join(' · ')])],
      this.input('npc').value);
      this.readNpc();
    } catch (error) { this.fail(message(error)); }
  }

  private currentNpc() {
    this.assertActive();
    const id = this.input('npc').value;
    const actor = this.actors().find(a => a.id === id);
    if (!actor) throw new Error('原生物已不可用，请重新选择。');
    const source = actor.toObject();
    if (source._id !== id || source.type !== 'npc') throw new Error('生物身份不符，请重新选择。');
    return npcAbilities(source);
  }

  private readNpc(): void {
    this.npcEntries = [];
    try {
      if (this.input('npc').value) this.npcEntries = this.currentNpc();
      this.options('npc-entry', this.npcEntries.map(e => [e.id, (e.component ? '' : '不可复制 · ') + e.name]),
        this.npcEntries.find(e => e.component)?.id ?? '', '请选择含有能力的世界生物');
    } catch (error) { this.fail(message(error)); }
    this.showNpc();
  }

  private showNpc(): void {
    const item = this.npcEntries.find(e => e.id === this.input('npc-entry').value);
    this.el('npc-info').textContent = item?.component ? describeAbilityGroup([item.component])
      + (item.component.type === 'attack' ? '\n复制为固定命中和伤害，请按目标生物核对。' : '') : item?.reason ?? '';
    this.el<HTMLButtonElement>('npc-insert').disabled = !item?.component;
  }

  private async confirm(title: string, detail: string): Promise<boolean> {
    const api = this.foundry?.applications?.api?.DialogV2;
    if (!api?.confirm) throw new Error('确认窗口不可用，操作已停止。');
    return await api.confirm({ window: { title }, content: '<p>' + escapeHtml(detail) + '</p>',
      modal: true, rejectClose: false }) === true;
  }

  private async run(action: DOMStringMap): Promise<void> {
    if (this.busy || !this.panel) return;
    this.fail('');
    try {
      this.assertActive();
      if ('abilityRefresh' in action) { this.listNpcs(); await this.refresh(); return; }
      this.busy = true;
      this.panel.inert = true;
      this.host.changed();
      const result = await this.perform(action);
      if (this.panel && result) this.el('status').textContent = result;
    } catch (error) { this.fail(message(error)); }
    finally {
      this.busy = false;
      if (this.panel) this.panel.inert = false;
      this.host.changed();
    }
  }

  private async perform(action: DOMStringMap): Promise<string | undefined> {
    if ('abilityNpcInsert' in action) {
      const old = this.npcEntries.find(e => e.id === this.input('npc-entry').value);
      const current = this.currentNpc().find(e => e.id === old?.id);
      if (!current?.component || JSON.stringify(old?.component) !== JSON.stringify(current.component)) {
        throw new Error('原生物的能力已变化或不能完整复制，请重新载入。');
      }
      return this.insert([current.component]);
    }
    if ('abilityStore' in action) {
      const source = this.input('source').value;
      const cards = this.host.components().filter(c => source === 'all' || c.id === source);
      if (!cards.length) throw new Error('请选择要保存的能力。');
      const saved = await this.save(cards, this.sourceName, this.sourceCategory);
      this.sourceName = this.input('name').value = '';
      return saved;
    }
    if ('abilityCancelEdit' in action || 'abilitySaveEdit' in action) {
      const edit = this.edit;
      if (!edit) throw new Error('请重新选择模板。');
      let status = '已取消编辑，模板和蓝图均未改变。';
      if ('abilitySaveEdit' in action) status = await this.save(edit.cards, edit.name, edit.category, edit.original);
      else if (edit.dirty && !await this.confirm('放弃模板修改？', '未保存的模板变更将丢失，当前蓝图会保留。')) return;
      this.edit = undefined;
      this.renderEditor();
      return status;
    }
    const choice = this.choices.find(t => t.key === this.input('template').value);
    if (!choice?.components) throw new Error(choice?.note || '请先选择可以使用的模板。');
    if ('abilityInsert' in action) {
      if (choice.origin !== '示例') {
        const entries = await this.store.listAll();
        const current = choice.saved
          ? entries.creature.find(t => t.id === choice.saved!.id)
          : entries.gear.find(t => 'gear:' + t.id === choice.key);
        if (!current || current.name !== choice.name || current.category !== choice.category) {
          throw new Error('模板已改变，请刷新能力库再选择。');
        }
        const latest = Array.isArray(current.draft) ? current.draft : gearToCreature(current.draft);
        if (JSON.stringify(latest) !== JSON.stringify(choice.components)) throw new Error('能力已更新，请刷新能力库再选择。');
      }
      return this.insert(choice.components);
    }
    if (!choice.saved) throw new Error('示例或物品模板请先加入蓝图，再另存为生物能力。');
    if ('abilityRemove' in action) {
      if (!await this.confirm('删除世界能力模板？', '将删除“' + choice.name + '”。其他 GM 也将无法使用此模板，已有生物和蓝图不变。')) return;
      this.assertActive();
      await this.store.remove(choice.saved);
      this.revision++;
      this.choices = this.choices.filter(t => t.key !== choice.key);
      this.renderChoices();
      return '已删除“' + choice.name + '”。';
    }
    if ('abilityEdit' in action || 'abilityCopy' in action) {
      const copy = 'abilityCopy' in action;
      this.edit = { original: copy ? undefined : choice.saved, category: choice.category, dirty: false,
        name: choice.name + (copy ? ' · 副本' : ''), cards: choice.components.map(c => coreComponentToDraft(c)) };
      this.renderEditor();
      return '正在单独编辑模板。';
    }
  }

  private insert(components: Ability[]): string {
    this.assertActive();
    this.host.insert(components.map(c => coreComponentToDraft(c)));
    return '已加入 ' + components.length + ' 项能力。请核对数值并重新生成生物。';
  }

  private async save(cards: Draft[], name: string, category: string, original?: CreatureWorldTemplate): Promise<string> {
    name = name.trim();
    category = category.trim();
    const group = decodeAbilityGroup(cards.map(componentToCore), name, category);
    const saved = original ? await this.store.update(original, name, category, group)
      : await this.store.create(name, category, group);
    this.revision++;
    const choice = creatureChoice(saved);
    this.choices = [choice, ...this.choices.filter(t => t.key !== choice.key)];
    this.selected = choice.key;
    this.category = this.search = this.input('search').value = '';
    this.renderChoices();
    return '已保存“' + saved.name + '”到世界能力库。已有蓝图和生物未被修改。';
  }

  private renderEditor(): void {
    const edit = this.edit;
    this.el('editor').hidden = !edit;
    this.el('main').hidden = !!edit;
    const container = this.el('edit-cards');
    container.replaceChildren();
    if (!edit) return;
    this.el('editor-title').textContent = edit.original ? '编辑生物模板' : '另存生物模板';
    this.input('edit-name').value = edit.name;
    this.input('edit-category').value = edit.category;
    this.input('edit-name').oninput = () => { edit.name = this.input('edit-name').value; edit.dirty = true; };
    this.input('edit-category').oninput = () => { edit.category = this.input('edit-category').value; edit.dirty = true; };
    const draw = () => { container.innerHTML = edit.cards.map((card, index) => componentMarkup(card, index, edit.cards.length)).join(''); };
    draw();
    bindBlueprintComponents(this.panel!, (id, patch) => {
      const card = edit.cards.find(c => c.id === id);
      if (card) { Object.assign(card, patch); edit.dirty = true; }
    }, (id, command) => {
      if (changeComponentList(edit.cards, id, command) === undefined) return;
      edit.dirty = true;
      draw();
    }, '[data-ability-edit-cards]');
  }
}
