import { JSON_SCHEMA, load } from 'js-yaml';

export type CandidateKind = 'actor' | 'item' | 'spell';
type Mapping = Record<string, unknown>;
type Token = { start: number; end: number; value: unknown; scalar: boolean };
type Field = { group: string; label: string; value: string; start: number; end: number; numeric: boolean };

const headerLimit = 256 * 1024;
const actorSections = ['特性', '动作', '附赠动作', '反应', '传奇动作', '神话动作', '巢穴动作'];

// Positions refer to the exact input string, including CRLF. Never dump the whole
// YAML document: its source identity, comments and unsupported rules must survive.
export function inspectCandidateSource(kind: CandidateKind, source: string) {
  const start = /^(?:\uFEFF)?---[ \t]*\r?\n/u.exec(source)?.[0].length ?? 0;
  if (!start) throw new Error('请在完整资料中编辑规则正文或补充 YAML 头。');
  const prefix = source.slice(start, start + headerLimit + 1);
  const end = /^---[ \t]*\r?$/mu.exec(prefix)?.index;
  if (end === undefined || end >= headerLimit) throw new Error('资料头过长或缺少结束标记，请直接编辑完整资料。');
  const header = prefix.slice(0, end);
  if (/^# forge-creature-blueprint-v1:/mu.test(header)) throw new Error('这份资料带有蓝图标识，请在手工蓝图中编辑。');
  const { root, spans } = readMapping(header);
  const fields: Field[] = [];
  function add(group: string, obj: unknown, labels: Record<string, string>) {
    if (!mapping(obj)) return;
    for (const [key, label] of Object.entries(labels)) {
      const token = spans.get(obj)?.get(key);
      if (!token || (typeof token.value !== 'string' && typeof token.value !== 'number')) continue;
      const raw = header.slice(token.start, token.end);
      if (/[\r\n]/u.test(raw) || /^[!&*|>#]/u.test(raw) || !raw) continue;
      // Text inputs discard newlines and trim boundary whitespace on application.
      // Never offer a value that would change just by editing a different field.
      if (typeof token.value === 'string' && (!token.value || token.value.trim() !== token.value || /[\r\n]/u.test(token.value))) continue;
      fields.push({ group, label, value: String(token.value), numeric: typeof token.value === 'number',
        start: start + token.start, end: start + token.end });
    }
  }
  function terms(group: string, value: unknown) {
    for (const [i, term] of (Array.isArray(value) ? value : [value]).entries()) {
      const suffix = i ? ' ' + (i + 1) : '';
      add(group, term, { 公式: '伤害公式' + suffix, formula: '伤害公式' + suffix, dice: '伤害骰' + suffix,
        类型: '伤害类型' + suffix, type: '伤害类型' + suffix, bonus: '额外加值' + suffix, scaling: '每档增加骰数' + suffix });
      if (mapping(term)) add(group, term.scaling, { number: '每档增加骰数' + suffix });
    }
  }
  if (kind === 'actor') {
    add('基础数据', root, { 名称: '名称', 护甲等级: '护甲等级', 生命值: '生命值', 速度: '速度', 挑战等级: '挑战等级', 先攻: '先攻' });
    add('属性', root.能力, { 力量: '力量', 敏捷: '敏捷', 体质: '体质', 智力: '智力', 感知: '感知', 魅力: '魅力' });
    for (const section of actorSections) {
      const entries = root[section];
      if (!Array.isArray(entries)) continue;
      entries.forEach((entry, index) => {
        if (!mapping(entry)) return;
        const group = title(section, index, entry.名称);
        add(group, entry, { 命中: '命中加值', DC: '豁免 DC', 范围: '范围', 充能: '充能' });
        add(group, entry.使用次数, { max: '次数上限' });
        add(group, entry.AoE, { 范围: '模板尺寸（尺）' });
        add(group, entry.治疗, { 公式: '治疗公式' });
        terms(group, entry.伤害);
      });
    }
  } else if (kind === 'item') {
    add('基础数据', root, { 名称: '名称', name: '名称', 英文名: '英文名', 稀有度: '稀有度', rarity: '稀有度' });
    const mechanics = root['item-mechanics'];
    if (mapping(mechanics)) {
      add('基础数据', mechanics.uses, { max: '共用次数上限' });
      if (Array.isArray(mechanics.abilities)) mechanics.abilities.forEach((entry, index) => {
        if (!mapping(entry)) return;
        const group = title('物品能力', index, entry.name ?? entry.id);
        add(group, entry, { dc: '豁免 DC', consumption: '消耗次数', 'scale-max': '最大消耗' });
        add(group, entry.uses, { max: '次数上限' });
        add(group, entry.range, { value: '射程' });
        add(group, entry.target, { count: '目标数量' });
        if (mapping(entry.target)) add(group, entry.target.template, { size: '模板尺寸（尺）', width: '宽度（尺）', height: '高度（尺）' });
        terms(group, entry.damage);
      });
    }
  } else {
    add('法术', root, { name: '名称', level: '环阶' });
    add('法术', root.range, { value: '射程' });
    add('法术', root.duration, { value: '持续时间' });
    add('法术', root.target, { count: '目标数量' });
    if (mapping(root.target)) add('法术', root.target.template, { size: '模板尺寸（尺）', width: '宽度（尺）', height: '高度（尺）' });
    const activities = [root.activity, ...(Array.isArray(root.followups) ? root.followups : [])];
    activities.forEach((entry, index) => {
      if (!mapping(entry)) return;
      const group = index ? title('后续', index - 1, entry.name) : '施法效果';
      terms(group, entry.damage);
      add(group, entry.healing, { dice: '治疗骰', scaling: '每档增加骰数', bonus: '额外加值' });
    });
  }
  if (!fields.length) throw new Error('资料头没有可快速编辑的字段，请直接编辑完整资料。');
  if (fields.length > 250) throw new Error('可编辑字段过多，请直接编辑完整资料。');
  return { fields, apply: (values: string[]) => applyEdits(source, fields, values) };
}

function title(section: string, index: number, name: unknown): string {
  return section + ' ' + (index + 1) + (typeof name === 'string' ? ' · ' + name : '');
}

function mapping(value: unknown): value is Mapping {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readMapping(header: string) {
  const spans = new WeakMap<object, Map<string, Token>>();
  const stack: { start: number; children: Token[] }[] = [];
  const root = load(header, { schema: JSON_SCHEMA, listener(event, state) {
    if (event === 'open') {
      if (stack.length > 48) throw new Error('资料层级过多，请直接编辑完整资料。');
      stack.push({ start: state.position, children: [] });
      return;
    }
    const { start, children } = stack.pop()!;
    if ((state as { anchor?: string }).anchor || (!state.kind && header.slice(start, state.position).trimStart().startsWith('*'))) {
      throw new Error('资料使用了 YAML 引用，请直接编辑完整资料。');
    }
    // A flow map after a block list marker gets two close events for one object.
    if (state.kind === 'mapping' && mapping(state.result) && !spans.has(state.result)) {
      const entries = new Map<string, Token>();
      for (let i = 0; i + 1 < children.length; i += 2) {
        const key = children[i]!.value, token = children[i + 1]!;
        if (typeof key === 'string' && token.scalar && token.value === state.result[key]) entries.set(key, token);
      }
      spans.set(state.result, entries);
    }
    const raw = header.slice(start, state.position);
    stack.at(-1)?.children.push({ start: start + raw.length - raw.trimStart().length,
      end: start + raw.trimEnd().length, scalar: state.kind === 'scalar', value: state.result });
  } });
  if (!mapping(root)) throw new Error('资料头需要是具名字段，请直接编辑完整资料。');
  return { root, spans };
}

function applyEdits(source: string, fields: Field[], values: string[]): string {
  const changes = fields.flatMap((field, index) => {
    const value = values[index]?.trim();
    if (value === field.value) return [];
    if (!value || /[\r\n]/u.test(value)) throw new Error(field.label + '需要单行非空值。');
    if (field.label === '环阶' && !/^[0-9]$/u.test(value)) throw new Error('环阶应为 0 到 9。');
    const raw = source.slice(field.start, field.end);
    const fraction = field.label === '挑战等级' && /^1\/[248]$/u.test(value);
    if (field.numeric && !fraction && (!/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(value) || !Number.isFinite(Number(value)))) {
      throw new Error(field.label + '需要填写数字。');
    }
    let replacement = JSON.stringify(value);
    if (field.numeric) replacement = value;
    else if (raw.startsWith("'")) replacement = "'" + value.replaceAll("'", "''") + "'";
    else if (!raw.startsWith('"') && /^[\p{L}\p{N}_][\p{L}\p{N}_ +./@()−-]*$/u.test(value) && load(value, { schema: JSON_SCHEMA }) === value) {
      replacement = value;
    }
    return [{ ...field, replacement }];
  });
  let result = source;
  for (const { start, end, replacement } of changes.sort((a, b) => b.start - a.start)) {
    result = result.slice(0, start) + replacement + result.slice(end);
  }
  return result;
}
