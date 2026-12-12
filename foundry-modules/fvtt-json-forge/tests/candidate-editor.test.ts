import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildForgeActorRequest, buildForgeItemRequest, convertFinalActorSource, convertFinalItemSource } from '@fvtt-json-generator/forge-browser-runtime';
import { generateSpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import { inspectCandidateSource } from '@fvtt-json-generator/forge-browser-runtime/candidate-editor';
import { connectCandidateEditor } from '../src/candidateEditor';

const sample = (name: string) => readFileSync('tests/fixtures/' + name + '.md', 'utf8').replaceAll('\r\n', '\n');
const target = { displayName: '快速编辑', requestId: 'quick-edit', fvttVersion: '14.370', systemVersion: '6.0.6' };

function setup(kind: 'actor' | 'item' | 'spell', source: string) {
  const dom = new JSDOM('<body><details><textarea name="source" data-spell-source></textarea></details><div data-candidate-editor></div></body>');
  const root = dom.window.document.body;
  const input = root.querySelector('textarea')!;
  const host = root.querySelector<HTMLElement>('[data-candidate-editor]')!;
  const refresh = (locked = false) => connectCandidateEditor(root, kind, locked);
  const button = (key: string) => host.querySelector<HTMLButtonElement>(`[data-quick-${key}]`)!;
  const field = (name: string) => Array.from(host.querySelectorAll('label')).find(label => label.textContent === name)?.querySelector('input')!;
  input.value = source;
  let edits = 0;
  input.oninput = () => { edits++; refresh(); };
  refresh();
  button('open').click();
  return { root, host, input, refresh, button, field, edits: () => edits, close: () => dom.window.close() };
}

test('edits only requested actor fields, preserving source ID, comments, unrelated values and prose', async () => {
  const source = buildForgeActorRequest({ ...target, content: sample('forge-chinese-save-damage') }).source.content
    .replace('护甲等级: 14', '护甲等级: 14 # 原文 14').replace('步行 30 尺', "'步行 30 尺'");
  const c = setup('actor', source);
  try {
    c.field('护甲等级').value = '16';
    c.field('生命值').value = '27 (5d8+5)';
    c.field('速度').value = '步行 40 尺';
    c.field('挑战等级').value = '2';
    c.button('apply').click();
    expect(c.edits()).toBe(1);
    expect(c.input.value).toBe(source.replace('护甲等级: 14', '护甲等级: 16').replace('22 (4d8+4)', '27 (5d8+5)')
      .replace('步行 30 尺', '步行 40 尺').replace('挑战等级: 1', '挑战等级: 2'));
    const r = await convertFinalActorSource(buildForgeActorRequest({ ...target, content: c.input.value }));
    expect(r).toMatchObject({ result: { status: 'accepted', artifact: { system: { attributes: { hp: { max: 27 }, movement: { speeds: { walk: '40' } } } } } } });
  } finally { c.close(); }
});

test('only edits a named ability and damage term in a standard Actor, not a description or ID', async () => {
  const source = sample('forge-semantic-icons');
  const c = setup('actor', source);
  try {
    const term = c.field('伤害公式');
    expect(term.value).toBe('1d6+3');
    term.value = '2d6+3';
    c.button('apply').click();
    expect(c.input.value).toBe(source.replace('公式: 1d6+3', '公式: 2d6+3'));
  } finally { c.close(); }
});

test('quoted and inline fields preserve BOM, CRLF, hidden fields and YAML-safe text', () => {
  const original = "\uFEFF---\r\n名称: 小兽\r\n动作:\r\n  - {名称: '闪烁', DC: 15, 描述: 'DC 15'} # DC 15\r\n---\r\n正文 DC 15\r\n";
  const plan = inspectCandidateSource('actor', original);
  expect(plan.fields.map(field => field.label)).toEqual(['名称', '豁免 DC']);
  expect(plan.apply(['星光: 守卫 # 3', '17'])).toBe(original.replace('小兽', '"星光: 守卫 # 3"').replace('DC: 15', 'DC: 17'));
});

test('an unrelated edit never changes whitespace or line breaks in quoted YAML values', () => {
  const original = '---\n名称: "  保留空白  "\n速度: "步行 30 尺\\n飞行 50 尺"\n护甲等级: 16\n---\n';
  const plan = inspectCandidateSource('actor', original);
  expect(plan.fields.map(field => field.label)).toEqual(['护甲等级']);
  expect(plan.apply(['17'])).toBe(original.replace('16', '17'));
});

test('a quick edit to one follow-up leaves the primary and other follow-ups alone', async () => {
  const source = sample('forge-spells/sustained-echo');
  const plan = inspectCandidateSource('spell', source);
  const updated = plan.apply(plan.fields.map(field => field.group.includes('余响') && field.label === '伤害骰' ? '2d8' : field.value));
  expect(updated).toBe(source.replace('dice: 1d4', 'dice: 2d8'));
  const result = await generateSpellArtifact(updated);
  expect(Object.values(result.item.system.activities).map(entry => entry.damage?.parts[0]?.number)).toEqual([3, 1, undefined, 2]);
});

test('Item max, DC and damage changes survive formal generation and do not overwrite source prose', async () => {
  const source = `---
layout: item
名称: 天光环
类型: 奇物
稀有度: 珍稀
item-mechanics:
  schemaVersion: 1
  uses: {max: 3, recovery: [{period: dawn, type: recoverAll}]}
  abilities:
    - id: light
      kind: save
      name: 焰光
      activation: action
      consumption: 1
      dc: 15
      ability: dex
      outcome: half
      range: {value: 30, units: ft}
      target: {type: creature, count: 1}
      damage: [{formula: 2d6, type: fire}]
---
## 天光环
原始资料记载 DC 15。`;
  const c = setup('item', source);
  try {
    c.field('名称').value = '星辉环';
    c.field('共用次数上限').value = '5';
    c.field('豁免 DC').value = '17';
    c.field('伤害公式').value = '4d6';
    c.button('apply').click();
    expect(c.input.value).toBe(source.replace('名称: 天光环', '名称: 星辉环').replace('max: 3', 'max: 5').replace('dc: 15', 'dc: 17').replace('2d6', '4d6'));
    const r = await convertFinalItemSource(buildForgeItemRequest({ ...target, content: c.input.value }));
    expect(r).toMatchObject({ result: { status: 'accepted', itemDocument: { uses: { max: '5' }, activities: [
      { type: 'save', save: { dc: { formula: '17' } }, damage: { onSave: 'half', parts: [{ number: 4 }] } },
    ] } } });
  } finally { c.close(); }
});

test('spell flow collections support template, dice and scaling. Disabled refresh and cancel keep the previous source', async () => {
  const source = sample('forge-spells/fireball');
  const c = setup('spell', source);
  try {
    c.field('环阶').value = '5';
    c.button('cancel').click();
    expect(c.input.value).toBe(source);
    c.button('open').click();
    expect(c.field('环阶').value).toBe('3');
    c.field('环阶').value = '4';
    c.field('模板尺寸（尺）').value = '25';
    c.field('伤害骰').value = '9d6';
    const scaling = c.field('每档增加骰数');
    scaling.value = '2';
    scaling.focus();
    c.refresh();
    expect(c.root.ownerDocument.activeElement).toBe(scaling);
    c.refresh(true);
    expect(c.button('apply').disabled).toBe(true);
    c.refresh();
    c.button('apply').click();
    expect(c.edits()).toBe(1);
    const out = await generateSpellArtifact(c.input.value);
    expect(out.item.system).toMatchObject({ level: 4, target: { template: { size: '25' } } });
    expect(Object.values(out.item.system.activities)[0]).toMatchObject({ damage: { parts: [{number: 9, scaling: { number: 2 }}] } });
    expect(out.source.description).toContain('8d6');
  } finally { c.close(); }
});

test('unreadable, aliased, blueprint, unstructured and oversized headers expose only full source editing', () => {
  for (const source of ['---\n名称: a\n名称: b\n---\n', '---\n名称: &a 原文\nother: *a\n---\n', '---\n# forge-creature-blueprint-v1: {}\n名称: a\n---\n',
    '没有 YAML', '---\n名称: a\n#' + 'x'.repeat(300000) + '\n---\n']) {
    const c = setup('actor', source);
    try {
      expect(c.host.querySelectorAll('input')).toHaveLength(0);
      c.button('source').click();
      expect(c.root.ownerDocument.activeElement).toBe(c.input);
      expect(c.input.closest('details')!.open).toBe(true);
      expect(c.edits()).toBe(0);
    } finally { c.close(); }
  }
});

test('rejects invalid numbers atomically and refuses stale drafts', () => {
  const c = setup('spell', sample('forge-spells/fireball'));
  try {
    c.field('名称').value = '名字: 1 # a';
    c.field('环阶').value = '17';
    c.button('apply').click();
    expect(c.edits()).toBe(0);
    expect(c.host.querySelector('[role="alert"]')?.textContent).toContain('环阶');
    c.field('环阶').value = '2';
    c.input.value = '新资料';
    c.button('apply').click();
    expect(c.input.value).toBe('新资料');
    expect(c.edits()).toBe(0);
  } finally { c.close(); }
});

test('dirty notifications occur only on transitions and never approve changed data before explicit apply', async () => {
  const source = sample('forge-thunderclap-ring');
  const c = setup('item', source);
  const transitions: Array<string | undefined> = [];
  c.root.addEventListener('forge-quick-change', () => { transitions.push(c.host.dataset.quickDirty); c.refresh(); });
  const edit = (label: string, value: string) => {
    const field = c.field(label);
    field.value = value;
    field.dispatchEvent(new field.ownerDocument.defaultView!.Event('input', { bubbles: true }));
  };
  try {
    edit('名称', '测试');
    edit('名称', '震雷之戒 Thunderclap Ring');
    edit('豁免 DC', '17');
    c.button('source').click();
    expect(c.field('豁免 DC').value).toBe('17');
    c.button('cancel').click();
    expect(c.input.value).toBe(source);
    c.button('open').click();
    edit('名称', '鸣雷之戒 Thunder Ring');
    edit('消耗次数', '2');
    edit('模板尺寸（尺）', '15');
    edit('豁免 DC', '18');
    expect(c.edits()).toBe(0);
    expect(c.host.textContent).toContain('尚未应用');
    c.button('apply').click();
    expect(transitions).toEqual(['true', undefined, 'true', undefined, 'true', undefined]);
    expect(c.edits()).toBe(1);
    const r = await convertFinalItemSource(buildForgeItemRequest({ ...target, content: c.input.value }));
    expect(r).toMatchObject({ result: { status: 'accepted', itemDocument: { name: '鸣雷之戒 Thunder Ring', activities: [{
      type: 'save', save: { dc: { formula: '18' } }, target: { template: { size: '15' } }, consumption: { targets: [{ value: '2' }] },
    }] } } });
  } finally { c.close(); }
});
