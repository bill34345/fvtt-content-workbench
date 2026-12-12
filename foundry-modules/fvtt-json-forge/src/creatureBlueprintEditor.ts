/**
 * Small, DOM-facing editor model for the Forge Actor blueprint mode.
 *
 * The browser runtime owns the blueprint schema and canonical source renderer.
 * This file deliberately keeps only form state and event wiring so the Actor
 * application can preserve drafts while the Foundry template is re-rendered.
 */

import { CREATURE_BLUEPRINT_DAMAGE_TYPES, CREATURE_BLUEPRINT_FAILURE_LABELS } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { damageLabels } from './itemPreview';

export type BlueprintComponentKind = 'attack' | 'save' | 'trait' | 'utility';
export type ComponentCommand = 'copy' | 'up' | 'down' | 'remove' | 'store';
export const DEFENSE_LABELS = { resistances: '抗性', immunities: '免疫', vulnerabilities: '易伤' } as const;
export const DEFENSE_KEYS = Object.keys(DEFENSE_LABELS) as Array<keyof typeof DEFENSE_LABELS>;
export const COMPONENT_LABELS = { attack: '攻击', save: '豁免', trait: '被动特性', utility: '通用动作' };
export const AREA_LABELS: Record<string, string> = { sphere: '球形半径', cone: '锥形长度', cube: '立方体边长' };
const activationLabels = { action: '动作', bonus: '附赠动作', reaction: '反应' };
const recoveryLabels = { '': '不限次数', day: '每日', dawn: '黎明', shortRest: '短休', longRest: '长休', recharge: '掷骰充能' };

export interface BlueprintComponentDraft {
  id: string;
  kind: BlueprintComponentKind;
  name: string;
  mode: string;
  ability: string;
  attackBonus: string;
  range: string;
  damageFormula: string;
  damageType: string;
  dc: string;
  onSave: string;
  activation: string;
  trigger: string;
  description: string;
  failureStatus: string;
  area?: string;
  areaSize?: string;
  recovery: string;
  usesMax: string;
  recharge: string;
}

export interface BlueprintParentDraft {
  sourceId: string;
  sourceHash: string;
  name: string;
}

export interface BlueprintDraft {
  sourceId?: string;
  name: string;
  size: string;
  type: string;
  alignment: string;
  armorClass: string;
  hitPoints: string;
  speed: string;
  challengeRating: string;
  abilities: Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', string>;
  components: BlueprintComponentDraft[];
  defenses: Record<keyof typeof DEFENSE_LABELS, string[]>;
  parent?: BlueprintParentDraft;
  variantName?: string;
  diff?: string;
}

const ABILITY_KEYS = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const ABILITY_LABELS: Record<(typeof ABILITY_KEYS)[number], string> = {
  str: '力量',
  dex: '敏捷',
  con: '体质',
  int: '智力',
  wis: '感知',
  cha: '魅力',
};

export function createEmptyBlueprintDraft(): BlueprintDraft {
  return {
    sourceId: undefined,
    name: '',
    size: 'medium',
    type: '',
    alignment: 'neutral',
    armorClass: '',
    hitPoints: '',
    speed: '30',
    challengeRating: '',
    abilities: { str: '10', dex: '10', con: '10', int: '10', wis: '10', cha: '10' },
    components: [],
    defenses: { resistances: [], immunities: [], vulnerabilities: [] },
  };
}

export function cloneBlueprintDraft(value: BlueprintDraft): BlueprintDraft {
  return {
    ...value,
    abilities: { ...value.abilities },
    components: value.components.map((component) => ({ ...component })),
    parent: value.parent ? { ...value.parent } : undefined,
  };
}

export function createBlueprintComponent(kind: BlueprintComponentKind, id = randomComponentId()): BlueprintComponentDraft {
  return {
    id,
    kind,
    name: '新' + COMPONENT_LABELS[kind],
    mode: 'melee',
    ability: kind === 'attack' ? 'str' : 'con',
    attackBonus: '',
    range: kind === 'attack' ? '5' : '30',
    damageFormula: '',
    damageType: '',
    dc: '',
    onSave: 'half',
    activation: 'action', trigger: '', description: '', failureStatus: '',
    recovery: '', usesMax: '1', recharge: '5',
  };
}

/** Read static fields from the current form without touching dynamic component state. */
export function readBlueprintDraft(root: HTMLElement, previous: BlueprintDraft): BlueprintDraft {
  const draft = cloneBlueprintDraft(previous);
  draft.name = valueOf(root, 'displayName');
  draft.size = valueOf(root, 'blueprintSize') || draft.size;
  draft.type = valueOf(root, 'blueprintType');
  draft.alignment = valueOf(root, 'blueprintAlignment') || draft.alignment;
  draft.armorClass = valueOf(root, 'blueprintArmorClass');
  draft.hitPoints = valueOf(root, 'blueprintHitPoints');
  draft.speed = valueOf(root, 'blueprintSpeed');
  draft.challengeRating = valueOf(root, 'blueprintCr');
  for (const key of ABILITY_KEYS) draft.abilities[key] = valueOf(root, `blueprintScore-${key}`);
  draft.variantName = valueOf(root, 'blueprintVariantName') || undefined;
  const defenses = root.querySelector<HTMLElement>('[data-blueprint-defenses]');
  if (defenses) {
    draft.defenses = { resistances: [], immunities: [], vulnerabilities: [] };
    for (const key of DEFENSE_KEYS) {
      const checked = [...defenses.querySelectorAll<HTMLInputElement>(`[data-defense="${key}"]:checked`)].map(input => input.value);
      // Preserve the order of imported lists so opening a saved source doesn't change its identity.
      draft.defenses[key] = [...new Set([...previous.defenses[key].filter(type => checked.includes(type)), ...checked])];
    }
  }
  return draft;
}

/** Apply a loaded draft explicitly. Calls from ordinary re-render should use preserveActive=true. */
export function writeBlueprintDraft(root: HTMLElement, draft: BlueprintDraft, preserveActive = true): void {
  setValue(root, 'displayName', draft.name, preserveActive);
  setValue(root, 'blueprintSize', draft.size, preserveActive);
  setValue(root, 'blueprintType', draft.type, preserveActive);
  setValue(root, 'blueprintAlignment', draft.alignment, preserveActive);
  setValue(root, 'blueprintArmorClass', draft.armorClass, preserveActive);
  setValue(root, 'blueprintHitPoints', draft.hitPoints, preserveActive);
  setValue(root, 'blueprintSpeed', draft.speed, preserveActive);
  setValue(root, 'blueprintCr', draft.challengeRating, preserveActive);
  for (const key of ABILITY_KEYS) setValue(root, `blueprintScore-${key}`, draft.abilities[key], preserveActive);
  setValue(root, 'blueprintVariantName', draft.variantName ?? '', preserveActive);
  const defenses = root.querySelector<HTMLElement>('[data-blueprint-defenses]');
  if (defenses) {
    if (!defenses.childElementCount) defenses.innerHTML = CREATURE_BLUEPRINT_DAMAGE_TYPES.map(type => {
      const label = damageLabels[type];
      return `<tr><th scope="row">${label}</th>${DEFENSE_KEYS.map(key =>
        `<td><input type="checkbox" aria-label="${label}${DEFENSE_LABELS[key]}" data-defense="${key}" value="${type}"></td>`).join('')}</tr>`;
    }).join('');
    for (const input of defenses.querySelectorAll<HTMLInputElement>('[data-defense]')) {
      input.checked = draft.defenses[input.dataset.defense as keyof typeof DEFENSE_LABELS].includes(input.value);
    }
  }
}

export function bindBlueprintComponents(
  root: HTMLElement,
  onChange: (componentId: string, patch: Partial<BlueprintComponentDraft>) => void,
  onCommand: (componentId: string, command: ComponentCommand) => void,
  selector = '[data-blueprint-components]',
): void {
  const container = root.querySelector<HTMLElement>(selector);
  if (!container || typeof container.addEventListener !== 'function') return;
  const update = (event: Event) => {
    const input = event.target as HTMLInputElement;
    const card = input.closest<HTMLElement>('[data-blueprint-component]');
    const name = input.dataset.blueprintField;
    const id = card?.dataset.blueprintComponent;
    if (!card || !name || !id) return;
    if (name === 'activation') card.querySelector<HTMLElement>('[data-trigger]')!.hidden = input.value !== 'reaction';
    if (name === 'area') card.querySelector<HTMLElement>('[data-area-size]')!.hidden = !input.value;
    if (name === 'recovery') {
      card.querySelector<HTMLElement>('[data-max]')!.hidden = !input.value || input.value === 'recharge';
      card.querySelector<HTMLElement>('[data-recharge]')!.hidden = input.value !== 'recharge';
    }
    onChange(id, { [name]: input.value });
  };
  container.oninput = update;
  container.onchange = update;
  container.onclick = event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-blueprint-command]');
    if (!button || button.disabled) return;
    const id = button.closest<HTMLElement>('[data-blueprint-component]')?.dataset.blueprintComponent;
    if (id) onCommand(id, button.dataset.blueprintCommand as ComponentCommand);
  };
}

export function changeComponentList(components: BlueprintComponentDraft[], id: string, command: ComponentCommand): number | undefined {
  if (command === 'store') return;
  const index = components.findIndex(entry => entry.id === id);
  const component = components[index];
  if (!component) return;
  let next = index;
  if (command === 'remove') components.splice(index, 1);
  else if (command === 'copy') {
    next++;
    components.splice(next, 0, { ...component, id: createBlueprintComponent(component.kind).id, name: component.name + ' 副本' });
  } else {
    next += command === 'up' ? -1 : 1;
    if (!components[next]) return;
    components.splice(index, 1);
    components.splice(next, 0, component);
  }
  return next;
}

export function renderBlueprintComponents(root: HTMLElement, components: readonly BlueprintComponentDraft[]): void {
  const container = root.querySelector('[data-blueprint-components]');
  if (container) container.innerHTML = components.length
    ? components.map((component, index) => componentMarkup(component, index, components.length, true)).join('')
    : '<p class="forge-blueprint-help">还没有能力。请先选择要添加的类型。</p>';
}

function options(labels: Record<string, string>, value: string): string {
  return Object.entries(labels).map(([key, label]) =>
    `<option value="${escapeAttribute(key)}"${selected(value, key)}>${escapeHtml(label)}</option>`).join('');
}

function timingFields(component: BlueprintComponentDraft): string {
  if (component.kind === 'trait') return '';
  return `<label>使用时机<select data-blueprint-field="activation">${options(activationLabels, component.activation)}</select></label>
    <label>次数与恢复<select data-blueprint-field="recovery">${options(recoveryLabels, component.recovery)}</select></label>
    <label data-max${!component.recovery || component.recovery === 'recharge' ? ' hidden' : ''}>次数上限<input data-blueprint-field="usesMax" value="${escapeAttribute(component.usesMax)}" inputmode="numeric"></label>
    <label data-recharge${component.recovery !== 'recharge' ? ' hidden' : ''}>充能结果（d6）<select data-blueprint-field="recharge">${options({ 2: '2–6', 3: '3–6', 4: '4–6', 5: '5–6', 6: '6' }, component.recharge)}</select></label>
    <label class="forge-blueprint-wide" data-trigger${component.activation !== 'reaction' ? ' hidden' : ''}>触发条件<input data-blueprint-field="trigger" placeholder="例如：被近战攻击命中时" value="${escapeAttribute(component.trigger)}"></label>`;
}

function mechanicalFields(component: BlueprintComponentDraft): string {
  if (component.kind === 'trait' || component.kind === 'utility') {
    return `<label class="forge-blueprint-wide">规则说明<textarea data-blueprint-field="description" rows="3">${escapeHtml(component.description)}</textarea></label>`;
  }
  const kindFields = component.kind === 'attack'
    ? `<label>模式<select data-blueprint-field="mode">${options({ melee: '近战', ranged: '远程' }, component.mode)}</select></label>
        <label>命中加值<input data-blueprint-field="attackBonus" value="${escapeAttribute(component.attackBonus)}" maxlength="3" placeholder="+5"></label>`
    : `<label>豁免属性<select data-blueprint-field="ability">${options(ABILITY_LABELS, component.ability)}</select></label>
        <label>固定 DC<input data-blueprint-field="dc" value="${escapeAttribute(component.dc)}" inputmode="numeric"></label>
        <label>豁免成功<select data-blueprint-field="onSave">${options({ half: '伤害减半', none: '不受伤害', full: '承受全部伤害' }, component.onSave)}</select></label>
        <label>失败状态<select data-blueprint-field="failureStatus">${options({ '': '无', ...CREATURE_BLUEPRINT_FAILURE_LABELS }, component.failureStatus)}</select></label>
        <label>目标范围<select data-blueprint-field="area">${options({ '': '单个生物', ...AREA_LABELS }, component.area ?? '')}</select></label>
        <label data-area-size${component.area ? '' : ' hidden'}>尺寸（尺）<input data-blueprint-field="areaSize" inputmode="numeric" value="${escapeAttribute(component.areaSize ?? '')}"></label>`;
  return `<label>范围（尺）<input data-blueprint-field="range" value="${escapeAttribute(component.range)}" maxlength="4" inputmode="numeric"></label>
      ${kindFields}
      ${component.kind === 'save' ? '<small class="forge-blueprint-wide">区域能力的范围是起点距离，填 0 从自身出发。尺寸是球形半径、锥形长度或立方体边长。</small>' : ''}
      <label>伤害公式<input data-blueprint-field="damageFormula" value="${escapeAttribute(component.damageFormula)}" maxlength="32" autocomplete="off" placeholder="1d6+2"></label>
      <label>伤害类型<select data-blueprint-field="damageType">${options({ '': '请选择', ...damageLabels }, component.damageType)}</select></label>`;
}

export function componentMarkup(component: BlueprintComponentDraft, index: number, count: number, offerSave = false): string {
  const label = COMPONENT_LABELS[component.kind];
  const id = escapeAttribute(component.id);
  const command = (name: ComponentCommand, text: string, disabled = false) =>
    `<button type="button" data-blueprint-${name}="${id}" data-blueprint-command="${name}" aria-label="${text}第 ${index + 1} 项${label}"${disabled ? ' disabled data-at-edge' : ''}>${text}</button>`;
  return `<article class="forge-blueprint-component" data-blueprint-component="${id}" aria-labelledby="forge-blueprint-component-${id}">
    <header><h4 id="forge-blueprint-component-${id}">${label} ${index + 1}</h4>
      <div class="forge-blueprint-component-tools">${offerSave ? command('store', '存入能力库') : ''}${command('up', '上移', index === 0)}${command('down', '下移', index + 1 === count)}${command('copy', '复制')}${command('remove', '移除')}</div>
    </header>
    <div class="forge-blueprint-component-grid">
      <label class="forge-blueprint-wide">名称<input data-blueprint-field="name" value="${escapeAttribute(component.name)}" autocomplete="off"></label>
      ${timingFields(component)}
      ${mechanicalFields(component)}
    </div>
  </article>`;
}

export function describeBlueprintDiff(draft: BlueprintDraft): string {
  if (!draft.parent) return '';
  const lines = [`原蓝图：${draft.parent.name || "未命名蓝图"}`];
  if (draft.diff) lines.push('', draft.diff);
  return lines.join('\n');
}

function valueOf(root: HTMLElement, name: string): string {
  const input = root.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return input?.value ?? '';
}

function setValue(root: HTMLElement, name: string, value: string, preserveActive: boolean): void {
  const input = root.querySelector(`[name="${name}"]`) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  if (!input) return;
  if (preserveActive && (globalThis as any).document?.activeElement === input) return;
  input.value = value;
}

function selected(actual: string, expected: string): string {
  return actual === expected ? ' selected' : '';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ?? character);
}

function escapeAttribute(value: string): string {
  return escapeHtml(value).replace(/\r?\n/gu, ' ');
}

export function scalarString(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : typeof value === 'string' ? value : '';
}

export function coreComponentToDraft(value: unknown, index?: number): BlueprintComponentDraft {
  const component = value as Record<string, any>;
  const damage = component.damage ?? {};
  const kind: BlueprintComponentKind = component.type;
  return {
    ...createBlueprintComponent(kind, index === undefined ? undefined : `component-${index + 1}`),
    name: component.name,
    mode: component.mode ?? 'melee',
    ability: component.ability ?? 'con',
    attackBonus: scalarString(component.hitBonus),
    range: scalarString(component.range),
    damageFormula: damage.formula ?? '',
    damageType: damage.type ?? '',
    dc: scalarString(component.dc),
    area: component.template?.type ?? '', areaSize: scalarString(component.template?.size),
    onSave: component.success ?? 'half',
    failureStatus: component.failureStatus ?? '',
    description: component.description ?? '',
    activation: component.activation ?? 'action',
    trigger: component.trigger ?? '',
    recovery: component.recharge ? 'recharge' : component.uses?.period ?? '',
    recharge: scalarString(component.recharge ?? 5),
    usesMax: scalarString(component.uses?.max ?? 1),
  };
}

export function componentToCore(component: BlueprintComponentDraft): Record<string, unknown> {
  const { kind: type, name, description, activation, recovery } = component;
  if (type === 'trait') return { type, name, description };
  const common = {
    type, name, activation,
    ...(activation === 'reaction' && { trigger: component.trigger }),
    ...(recovery === 'recharge' ? { recharge: parseBlueprintInteger(component.recharge) }
      : recovery ? { uses: { max: parseBlueprintInteger(component.usesMax), period: recovery } } : {}),
  };
  if (type === 'utility') return { ...common, description };
  const damage = { formula: component.damageFormula, type: component.damageType };
  const range = parseBlueprintInteger(component.range);
  if (type === 'save') return {
    ...common, range, damage, ability: component.ability,
    dc: parseBlueprintInteger(component.dc), success: component.onSave,
    ...(component.area && { template: { type: component.area, size: parseBlueprintInteger(component.areaSize ?? '') } }),
    ...(component.failureStatus && { failureStatus: component.failureStatus }),
  };
  return { ...common, range, damage, mode: component.mode, hitBonus: parseBlueprintInteger(component.attackBonus) };
}

export function parseBlueprintInteger(value: string): number {
  // Keep blank and malformed inputs invalid so the contract reports their precise field paths.
  return /^[+-]?\d+$/u.test(value.trim()) ? Number(value) : Number.NaN;
}

function randomComponentId(): string {
  const cryptoApi = (globalThis as any).crypto;
  if (typeof cryptoApi?.randomUUID === 'function') return `component-${cryptoApi.randomUUID()}`;
  return `component-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
