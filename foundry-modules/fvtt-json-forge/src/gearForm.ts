import { CREATURE_BLUEPRINT_FAILURE_LABELS } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import {
  gearId, type GearActivity, type GearActivityType, type GearDraft, type GearEffect, type GearRecord,
} from '@fvtt-json-generator/forge-browser-runtime/gear';
import { abilityLabels, damageLabels } from './itemPreview';

export type GearFormServices = { template: true; pickLink?: never } | {
  template?: false;
  pickLink(kind: 'spell' | 'actor'): Promise<{ uuid: string; name: string; level?: number } | undefined>;
};

const activities = {
  save: '豁免', attack: '攻击', damage: '伤害', heal: '治疗', utility: '通用', cast: '施法', summon: '召唤', forward: '联动',
};
const effects = { ac: '护甲等级加值', saves: '全部豁免加值', resistance: '伤害抗性', speed: '步行速度加值', status: '状态' };
const timing = { action: '动作', bonus: '附赠动作', reaction: '反应', special: '特殊' };
const periods = { '': '不自动恢复', dawn: '黎明', dusk: '黄昏', sr: '短休', lr: '长休', day: '每日' };
const areas = { '': '无模板', sphere: '球形', radius: '光环', cone: '锥形', cube: '立方体', line: '线形', cylinder: '圆柱形' };
const durations = { '': '不指定', round: '轮', minute: '分钟', hour: '小时' };
type Controls = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type Numeric = { min?: number; max?: number; optional?: boolean };
type Entry = GearActivity | GearEffect;

export function mountGearForm(root: HTMLElement, draft: GearDraft, before: GearRecord | undefined,
  changed: () => void, services: GearFormServices): void {
  new GearForm(root, draft, before, changed, services).render();
}

function blankActivity(type: GearActivityType): GearActivity {
  const result: GearActivity = { type, id: gearId(), name: '', activation: 'action' };
  if (type === 'save') Object.assign(result, { ability: 'dex', dc: 15, onSave: 'half' });
  if (type === 'attack') Object.assign(result, { attackType: 'melee', attackBonus: 0 });
  if (type === 'attack' || type === 'damage' || type === 'save') result.damage = [{ formula: '', type: 'force' }];
  if (type === 'heal') result.healing = { formula: '', type: 'healing' };
  if (type === 'summon') result.summonCount = 1;
  return result;
}

function canBind(effect: GearRecord): boolean {
  return effect.transfer === false && (!effect.type || effect.type === 'base');
}

class GearForm {
  private readonly names = new Map<string, string>();

  constructor(private readonly root: HTMLElement, private readonly draft: GearDraft,
    private readonly before: GearRecord | undefined, private readonly changed: () => void,
    private readonly services: GearFormServices) {}

  render(openEntry?: string): void {
    const focused = this.root.ownerDocument.activeElement as Controls | null;
    const current = focused && this.root.contains(focused) ? focused : null;
    const field = openEntry ? 'name' : current?.dataset.gearField;
    const entryId = openEntry ?? current?.closest<HTMLElement>('[data-gear-entry]')?.dataset.gearEntry;
    const selection = current && 'selectionStart' in current ? current.selectionStart : null;
    const end = current && 'selectionEnd' in current ? current.selectionEnd : null;
    const scroll = this.root.scrollTop;
    const opened = new Map([...this.root.querySelectorAll<HTMLDetailsElement>('details[data-gear-key]')]
      .map(el => [el.dataset.gearKey, el.open]));
    const activityButtons = this.node('div', 'forge-gear-actions');
    for (const key of Object.keys(activities) as GearActivityType[]) {
      if (this.services.template && (key === 'cast' || key === 'summon')) continue;
      activityButtons.append(this.button('add', '+ ' + activities[key], () => {
        const item = blankActivity(key);
        this.draft.activities.push(item);
        this.update(item.id);
      }, key));
    }
    const addEffect = this.button('add-effect', '+ 添加效果', () => {
      const item: GearEffect = { id: gearId(), name: '', kind: 'ac', value: '1', transfer: true };
      this.draft.effects.push(item);
      this.update(item.id);
    });

    const cards = this.draft.activities.map((a, i) => this.activity(a, i));
    const effectCards = this.draft.effects.map((e, i) => this.effect(e, i));
    this.root.replaceChildren(this.node('h3', '', '活动 · ' + cards.length), activityButtons, ...cards,
      this.node('h3', '', '效果 · ' + effectCards.length), addEffect, ...effectCards);
    for (const el of this.root.querySelectorAll<HTMLDetailsElement>('details[data-gear-key]')) {
      const key = el.dataset.gearKey;
      if (openEntry && key === openEntry) el.open = true;
      else if (opened.has(key)) el.open = opened.get(key)!;
    }
    if (field && entryId) {
      const card = [...this.root.querySelectorAll<HTMLElement>('[data-gear-entry]')].find(el => el.dataset.gearEntry === entryId);
      const target = [...card?.querySelectorAll<Controls>('[data-gear-field]') ?? []].find(el => el.dataset.gearField === field);
      target?.focus({ preventScroll: !openEntry });
      if (!openEntry && target && 'setSelectionRange' in target && selection != null && end != null && target.selectionStart !== null) {
        target.setSelectionRange(selection, end);
      }
    }
    if (!openEntry) this.root.scrollTop = scroll;
  }

  private update(openEntry?: string): void {
    this.render(openEntry);
    this.changed();
  }

  private node<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
    const el = this.root.ownerDocument.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  private button(key: string, label: string, run: () => void, value = ''): HTMLButtonElement {
    const button = this.node('button', '', label);
    button.type = 'button';
    button.setAttribute('data-gear-' + key, value);
    button.onclick = run;
    return button;
  }

  private label(key: string, text: string, input: Controls): HTMLLabelElement {
    const label = this.node('label');
    input.dataset.gearField = key;
    if (input.type === 'checkbox') {
      label.className = 'forge-gear-check';
      label.append(input, text);
    } else label.append(text, input);
    return label;
  }

  private text(key: string, caption: string, value: string | undefined, set: (value: string) => void, multiline = false): HTMLLabelElement {
    const input = multiline ? this.node('textarea') : this.node('input');
    input.value = value ?? '';
    input.required = ['name', 'healing.formula', 'spellUuid', 'actorUuid'].includes(key) || key.startsWith('damage.');
    input.oninput = () => {
      set(input.value);
      input.setAttribute('aria-invalid', String(!input.validity.valid));
      this.changed();
    };
    return this.label(key, caption, input);
  }

  private number(key: string, caption: string, value: number | undefined, set: (value: number) => void, options: Numeric = {}): HTMLLabelElement {
    const input = this.node('input');
    input.type = 'number';
    input.step = '1';
    input.required = !options.optional;
    input.min = String(options.min ?? 1);
    if (options.max !== undefined) input.max = String(options.max);
    if (value !== undefined && Number.isFinite(value)) input.value = String(value);
    input.oninput = () => {
      set(input.valueAsNumber);
      input.setAttribute('aria-invalid', String(!input.validity.valid));
      this.changed();
    };
    return this.label(key, caption, input);
  }

  private select<K extends string>(key: string, caption: string, labels: Record<K, string>, value: string | undefined,
    set: (value: K) => void, redraw = false): HTMLLabelElement {
    const input = this.node('select');
    input.required = !Object.hasOwn(labels, '');
    if (input.required && (value === undefined || !Object.hasOwn(labels, value))) {
      const placeholder = this.node('option', '', '请选择');
      placeholder.value = '';
      placeholder.disabled = true;
      input.append(placeholder);
    }
    for (const id of Object.keys(labels) as K[]) {
      const option = this.node('option', '', labels[id]);
      option.value = id;
      input.append(option);
    }
    input.value = value !== undefined && Object.hasOwn(labels, value) ? value : '';
    input.onchange = () => {
      set(input.value as K);
      if (redraw) this.update();
      else this.changed();
    };
    return this.label(key, caption, input);
  }

  private check(key: string, caption: string, checked: boolean, set: (value: boolean) => void, redraw = false): HTMLLabelElement {
    const input = this.node('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.onchange = () => {
      set(input.checked);
      if (redraw) this.update();
      else this.changed();
    };
    return this.label(key, caption, input);
  }

  private details(key: string, title: string, open = false): HTMLDetailsElement {
    const details = this.node('details', 'forge-gear-advanced');
    details.dataset.gearKey = key;
    details.open = open;
    details.append(this.node('summary', '', title));
    return details;
  }

  private entry<T extends Entry>(item: T, list: T[], index: number, label: string, original: boolean): HTMLDetailsElement {
    const kind = 'kind' in item ? 'effect' : 'activity';
    const title = (original ? '修改原' + (kind === 'activity' ? '活动' : '效果') + ' · ' : '') + label;
    const card = this.details(item.id, title, index === 0);
    card.className = 'forge-gear-entry';
    card.dataset.gearEntry = item.id;
    card.setAttribute('data-gear-' + kind, item.id);
    const summary = card.querySelector('summary')!;
    const describe = () => {
      summary.textContent = title + ' · ' + (item.name || '未命名');
      for (const name of this.root.querySelectorAll<HTMLElement>('[data-gear-linked-name]')) {
        if (name.dataset.gearLinkedName === item.id) name.textContent = item.name || '未命名';
      }
    };
    const move = (offset: number) => {
      list.splice(index, 1);
      list.splice(index + offset, 0, item);
      this.update();
    };
    const up = this.button('up', '上移', () => move(-1));
    const down = this.button('down', '下移', () => move(1));
    up.disabled = index === 0;
    down.disabled = index === list.length - 1;
    const actions = this.node('div', 'forge-gear-actions');
    actions.append(up, down, this.button('copy', '复制', () => {
      const copy = structuredClone(item);
      copy.id = gearId();
      copy.name = (copy.name || label) + ' 副本';
      list.splice(index + 1, 0, copy);
      this.update(copy.id);
    }), this.button('remove', original ? '取消修改' : '移除', () => {
      list.splice(index, 1);
      const restored = original && (kind === 'activity'
        || this.before?.effects?.some((entry: GearRecord) => entry._id === item.id && canBind(entry)));
      if (!restored) for (const other of this.draft.activities) {
        if (kind === 'activity' && other.forwardId === item.id) delete other.forwardId;
        if (kind === 'effect') this.detach(other, item.id);
      }
      this.update();
    }));
    const name = this.text('name', '名称', item.name, value => { item.name = value; describe(); });
    summary.textContent = title + ' · ' + (item.name || '未命名');
    card.append(actions, name);
    return card;
  }

  private detach(activity: GearActivity, id: string): void {
    if (!activity.effectIds?.includes(id)) return;
    activity.effectIds = activity.effectIds.filter(link => link !== id);
    if (!activity.effectIds.length) delete activity.effectIds;
  }

  private activity(a: GearActivity, index: number): HTMLDetailsElement {
    const original = Object.hasOwn(this.before?.system?.activities ?? {}, a.id);
    const card = this.entry(a, this.draft.activities, index, activities[a.type], original);
    if (a.requireMagic) card.append(this.node('p', 'forge-gear-hint', '保留原活动的魔法可用性要求。物品的魔法生效时才可使用。'));
    const fields = this.node('div', 'forge-gear-fields');
    fields.append(this.select('activation', '使用时机', timing, a.activation, value => { a.activation = value; }, true));
    const condition = this.text('condition', a.activation === 'reaction' ? '触发条件' : '触发条件（可选）',
      a.condition, v => { a.condition = v; });
    condition.querySelector('input')!.required = a.activation === 'reaction';
    fields.append(condition);
    if (a.type === 'save') {
      fields.append(
        this.select('ability', '豁免属性', abilityLabels, a.ability, v => { a.ability = v as GearActivity['ability']; }),
        this.number('dc', '固定 DC', a.dc, v => { a.dc = v; }),
      );
      if (a.damage?.length) fields.append(this.select('onSave', '豁免成功',
        { none: '无伤害', half: '伤害减半', full: '全部伤害' }, a.onSave, v => { a.onSave = v; }));
    } else if (a.type === 'attack') {
      fields.append(
        this.select('attackType', '攻击方式', { melee: '近战', ranged: '远程' }, a.attackType, v => { a.attackType = v; }),
        this.select('ability', '命中计算', { '': '固定命中加值', ...abilityLabels }, a.ability ?? '', v => {
          if (v) { a.ability = v as GearActivity['ability']; delete a.attackBonus; }
          else { delete a.ability; a.attackBonus = 0; }
        }, true),
      );
      if (!a.ability) fields.append(this.number('attackBonus', '固定命中加值', a.attackBonus, v => { a.attackBonus = v; }, { min: Number.MIN_SAFE_INTEGER }));
    } else if (a.type === 'heal') {
      const healing = a.healing ?? { type: 'healing', formula: '' };
      fields.append(
        this.text('healing.formula', '治疗公式', healing.formula, v => { a.healing = { ...a.healing ?? healing, formula: v }; }),
        this.select('healing.type', '恢复类型', { healing: '生命值', temphp: '临时生命值' }, healing.type,
          v => { a.healing = { ...a.healing ?? healing, type: v }; }),
      );
    } else if (a.type === 'forward') {
      this.forward(fields, a);
    } else if (a.type === 'summon' || a.type === 'cast') {
      this.link(fields, a);
    }
    card.append(fields);
    if (['save', 'attack', 'damage'].includes(a.type)) this.damage(card, a);
    if (a.type !== 'forward') {
      this.target(card, a);
      this.duration(card, a);
    }
    this.resources(card, a);
    if (a.type !== 'cast' && a.type !== 'forward') this.bindings(card, a);
    card.append(this.text('description', '规则说明', a.description, v => { a.description = v; }, true));
    return card;
  }

  private damage(card: HTMLElement, a: GearActivity): void {
    const parts = a.damage ?? [];
    parts.forEach((part, i) => {
      const fields = this.node('div', 'forge-gear-fields forge-gear-damage');
      fields.append(
        this.text('damage.' + i + '.formula', '伤害公式 ' + (i + 1), part.formula, v => { part.formula = v; }),
        this.select('damage.' + i + '.type', '伤害类型', damageLabels, part.type, v => { part.type = v; }),
        this.button('remove-damage', '移除伤害 ' + (i + 1), () => {
          parts.splice(i, 1);
          if (a.type === 'save' && parts.length === 0) a.onSave = 'none';
          this.update();
        }),
      );
      card.append(fields);
    });
    card.append(this.button('add-damage', '+ 添加伤害', () => {
      (a.damage ??= []).push({ formula: '', type: 'force' });
      this.update();
    }));
  }

  private target(card: HTMLElement, a: GearActivity): void {
    const details = this.details(a.id + ':target', '射程与目标', Boolean(a.template || a.range !== undefined));
    if (a.type === 'utility') details.append(this.node('p', 'forge-gear-hint',
      '纯文字动作不指定射程、影响对象、目标数量或范围形状时，无需选择目标。'));
    const fields = this.node('div', 'forge-gear-fields');
    fields.append(
      this.number('range', '射程（尺，0 为自身）', a.range, v => { a.range = Number.isNaN(v) ? undefined : v; }, { min: 0, optional: true }),
      this.select('target', '影响对象', { '': a.type === 'cast' ? '沿用法术' : '默认', creature: '生物', self: '自己', object: '物件', creatureOrObject: '生物或物件' },
        a.target ?? '', v => { a.target = v || undefined; }),
      this.select('template.type', '范围形状', areas, a.template?.type ?? '', v => {
        if (!v) delete a.template;
        else {
          a.template = { type: v, size: a.template?.size ?? 5, ...(v === 'line' ? { width: 5 } : v === 'cylinder' ? { height: 5 } : {}) };
          delete a.count;
        }
      }, true),
    );
    const t = a.template;
    if (t) {
      fields.append(this.number('template.size', ['sphere', 'radius', 'cylinder'].includes(t.type) ? '半径（尺）' : '尺寸（尺）', t.size, v => { t.size = v; }));
      if (t.type === 'line') fields.append(this.number('template.width', '宽度（尺）', t.width, v => { t.width = v; }));
      if (t.type === 'cylinder') fields.append(this.number('template.height', '高度（尺）', t.height, v => { t.height = v; }));
    } else {
      fields.append(this.number('count', '目标数量', a.count, v => { a.count = Number.isNaN(v) ? undefined : v; }, { optional: true }));
    }
    details.append(fields);
    card.append(details);
  }

  private duration(card: HTMLElement, item: Entry): void {
    const fields = this.node('div', 'forge-gear-fields');
    fields.append(this.select('duration.units', '持续时间', durations, item.duration?.units ?? '', v => {
      if (v) item.duration = { ...item.duration, value: item.duration?.value ?? 1, units: v };
      else delete item.duration;
    }, true));
    if (item.duration) {
      const duration = item.duration;
      fields.append(this.number('duration.value', '持续数值', duration.value, v => { duration.value = v; }));
      if ('type' in item) fields.append(this.check('duration.concentration', '需要专注', item.duration.concentration ?? false,
        v => { if (item.duration) item.duration.concentration = v; }));
    }
    card.append(fields);
  }

  private resources(card: HTMLElement, a: GearActivity): void {
    const details = this.details(a.id + ':resource', '充能与独立次数', Boolean(a.uses || a.cost));
    const fields = this.node('div', 'forge-gear-fields');
    fields.append(
      this.number('cost', '消耗物品充能', a.cost ?? 0, v => { a.cost = v; }, { min: 0 }),
      this.check('hasUses', '设定独立次数', Boolean(a.uses), v => {
        if (v) { a.uses = { max: 1, period: 'lr' }; a.ownCost = 1; }
        else { delete a.uses; delete a.ownCost; }
      }, true),
    );
    const pool = a.uses;
    if (pool) {
      fields.append(
        this.number('uses.max', '次数上限', pool.max, v => { pool.max = v; }),
        this.number('ownCost', '每次消耗自身次数', a.ownCost ?? 1, v => { a.ownCost = v; }, { min: 0 }),
        this.select('uses.period', '恢复时点', periods, pool.period, v => {
          pool.period = v;
          if (!v) delete pool.formula;
        }, true),
      );
      if (pool.period) fields.append(this.text('uses.formula', '恢复公式（留空全满）', pool.formula, v => { pool.formula = v || undefined; }));
    }
    details.append(fields);
    if (a.uses) details.append(this.node('p', 'forge-gear-hint', '物品充能与活动次数分别扣除。若只消耗独立次数，物品充能请填 0。'));
    card.append(details);
  }

  private forward(fields: HTMLElement, a: GearActivity): void {
    const choices = new Map<string, string>();
    for (const [id, activity] of Object.entries<GearRecord>(this.before?.system?.activities ?? {})) {
      if (activity.type !== 'forward' && Object.hasOwn(activities, activity.type)) choices.set(id, activity.name || '已有活动');
    }
    for (const other of this.draft.activities) {
      if (other.type !== 'forward') choices.set(other.id, other.name || activities[other.type]);
    }
    const select = this.node('select');
    select.required = true;
    const empty = this.node('option', '', choices.size ? '请选择同一物品上的活动' : '请先添加可联动的活动');
    empty.value = '';
    select.append(empty);
    for (const [id, name] of choices) {
      const option = this.node('option', '', name);
      option.value = id;
      option.dataset.gearLinkedName = id;
      select.append(option);
    }
    select.value = a.forwardId ?? '';
    select.onchange = () => { a.forwardId = select.value || undefined; this.changed(); };
    fields.append(this.label('forwardId', '联动活动', select),
      this.node('p', 'forge-gear-wide forge-gear-hint', '联动只扣除本行设定的消耗。若目标活动指定了使用时机（如施法），将沿用目标的时机。'));
  }

  private link(fields: HTMLElement, a: GearActivity): void {
    const spell = a.type === 'cast';
    const key = spell ? 'spellUuid' : 'actorUuid';
    const caption = spell ? '法术' : '召唤生物';
    const value = a[key] ?? '';
    const row = this.node('div', 'forge-gear-wide forge-gear-links');
    const error = this.node('p', 'forge-gear-error');
    error.setAttribute('role', 'alert');
    const selected = this.node('p', 'forge-gear-hint', this.names.get(value) ?? '');
    const link = this.text(key, caption + ' UUID', value, v => {
      a[key] = v;
      selected.textContent = this.names.get(v) ?? '';
    });
    const pick = this.button('pick', '选择' + caption, async () => {
      error.textContent = '';
      pick.disabled = true;
      const selectedId = a[key];
      try {
        if (this.services.template) throw new Error('世界模板不能保存外部链接。');
        const result = await this.services.pickLink(spell ? 'spell' : 'actor');
        if (!result || !pick.isConnected || !this.root.contains(pick) || a[key] !== selectedId) return;
        this.names.set(result.uuid, result.name);
        a[key] = result.uuid;
        if (spell && a.level === undefined && result.level !== undefined) a.level = result.level;
        if (!a.name) a.name = result.name;
        this.update();
      } catch (cause) {
        error.textContent = cause instanceof Error ? cause.message : '无法读取链接。';
      } finally { pick.disabled = false; }
    });
    row.append(link, pick, selected, error);
    fields.append(row);
    if (spell) fields.append(
      this.number('level', '施法环阶（留空沿用）', a.level, v => { a.level = Number.isNaN(v) ? undefined : v; }, { min: 0, max: 9, optional: true }),
      this.number('dc', '指定豁免 DC（可选）', a.dc, v => { a.dc = Number.isNaN(v) ? undefined : v; }, { optional: true }),
    );
    else fields.append(this.number('summonCount', '召唤数量', a.summonCount ?? 1, v => { a.summonCount = v; }));
  }

  private bindings(card: HTMLElement, a: GearActivity): void {
    const available = new Map<string, string>();
    for (const entry of this.before?.effects ?? []) {
      if (canBind(entry)) available.set(entry._id, entry.name || '原有效果');
    }
    for (const effect of this.draft.effects) {
      if (effect.transfer) available.delete(effect.id);
      else available.set(effect.id, effect.name || effects[effect.kind]);
    }
    if (!available.size && !a.effectIds?.length) return;
    const details = this.details(a.id + ':effects', '关联效果', Boolean(a.effectIds?.length));
    if (a.type === 'save') details.append(this.node('p', 'forge-gear-hint', '关联效果在豁免失败时施加。'));
    for (const id of a.effectIds ?? []) {
      if (!available.has(id)) available.set(id, '找不到原效果，请取消绑定 · ' + id);
    }
    for (const [id, name] of available) {
      const label = this.check('effect.' + id, '', a.effectIds?.includes(id) ?? false, v => {
        if (v) (a.effectIds ??= []).push(id);
        else this.detach(a, id);
      });
      const title = this.node('span', '', name);
      title.dataset.gearLinkedName = id;
      label.append(title);
      details.append(label);
    }
    card.append(details);
  }

  private effect(effect: GearEffect, index: number): HTMLDetailsElement {
    const original = this.before?.effects?.some((entry: GearRecord) => entry._id === effect.id) ?? false;
    const card = this.entry(effect, this.draft.effects, index, effects[effect.kind], original);
    const fields = this.node('div', 'forge-gear-fields');
    fields.append(this.select('kind', '效果类型', effects, effect.kind, v => {
      effect.kind = v;
      effect.value = v === 'resistance' ? 'fire' : v === 'status' ? 'prone' : v === 'speed' ? '10' : '1';
      if (v === 'status') effect.transfer = false;
    }, true));
    if (effect.kind === 'status' || effect.kind === 'resistance') {
      fields.append(this.select('value', effect.kind === 'status' ? '施加状态' : '抗性类型',
        effect.kind === 'status' ? CREATURE_BLUEPRINT_FAILURE_LABELS : damageLabels,
        effect.value, v => { effect.value = v; }));
    } else {
      fields.append(this.number('value', effect.kind === 'speed' ? '加值（尺）' : '加值', effect.value ? Number(effect.value) : undefined,
        v => { effect.value = Number.isNaN(v) ? '' : String(v); }, { min: Number.MIN_SAFE_INTEGER }));
    }
    fields.append(this.check('transfer', '被动效果', effect.transfer, v => {
      effect.transfer = v;
      if (v) for (const activity of this.draft.activities) this.detach(activity, effect.id);
    }, true));
    card.append(fields);
    this.duration(card, effect);
    const hint = effect.transfer ? '被动效果随物品生效，无需绑定活动。'
      : '在上方活动的「关联效果」中选择此效果。改为被动将解除本次草稿中的关联。';
    card.append(this.node('p', 'forge-gear-hint', hint));
    return card;
  }
}
