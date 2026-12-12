import { expect, test } from 'bun:test';
import { compileGearDraft, emptyGearBasics, type GearDraft, type GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { extractGearTemplate } from '../src/gearTemplateDraft';
import { importGearActivity } from '../src/gearLibrary';

const saveId = 'frostWave0000001';
const linkId = 'frostLink0000001';
const proneId = 'frostFall0000001';
const wardId = 'frostWard0000001';
const blank = (): GearDraft => ({ activities: [], effects: [] });
const ring = (): GearDraft => ({
  basics: { ...emptyGearBasics(), name: '寒潮戒指 Frost Ring' },
  pool: { max: 4, period: 'dawn', formula: '1d4' },
  activities: [
    { id: saveId, type: 'save', name: '寒潮', activation: 'action', ability: 'dex', dc: 15, cost: 1,
      uses: { max: 3, period: 'sr' }, effectIds: [proneId] },
    { id: linkId, type: 'forward', name: '激发', activation: 'bonus', forwardId: saveId },
  ],
  effects: [
    { id: proneId, kind: 'status', name: '倒地', value: 'prone', transfer: false },
    { id: wardId, kind: 'resistance', name: '寒冷抗性', value: 'cold', transfer: true },
  ],
});

function source(): GearRecord {
  const changes = compileGearDraft(ring());
  changes.activities[0]!.uses.spent = 2;
  return { type: 'equipment', effects: changes.effects,
    system: { uses: { spent: 3, max: '4', recovery: changes.fields['system.uses.recovery'] },
      activities: Object.fromEntries(changes.activities.map(a => [a._id, a])) } };
}

test('a whole template is detached from its card, including nested fields and forward/effect bindings', () => {
  const draft = ring();
  const initial = structuredClone(draft);
  const result = extractGearTemplate(draft);
  expect(result.basics).toBeUndefined();
  expect(result.activities.map(a => a.name)).toEqual(['寒潮', '激发']);
  expect(result.effects.map(e => e.name)).toEqual(['倒地', '寒冷抗性']);
  expect(result.activities[1]!.forwardId).toBe(result.activities[0]!.id);
  expect(result.activities[0]!.effectIds).toEqual([result.effects[0]!.id]);
  for (const oldId of [saveId, linkId, proneId, wardId]) expect(JSON.stringify(result)).not.toContain(oldId);
  result.activities[0]!.uses!.max = 8;
  result.pool!.max = 9;
  result.effects[0]!.name = '副本';
  expect(draft).toEqual(initial);
});

test('extracting a native forward collects only its target and bound effect without spent counters', () => {
  const card = source();
  const before = structuredClone(card);
  const result = extractGearTemplate(blank(), card, 'a:' + linkId);
  expect(result.activities).toHaveLength(2);
  expect(result.effects).toHaveLength(1);
  const target = result.activities.find(a => a.type === 'save')!;
  expect(result.activities.find(a => a.type === 'forward')!.forwardId).toBe(target.id);
  expect(target.effectIds).toEqual([result.effects[0]!.id]);
  expect(target.uses).toEqual({ max: 3, period: 'sr' });
  expect(result.pool).toEqual(ring().pool);
  expect(JSON.stringify(result)).not.toContain('spent');
  expect(compileGearDraft({ ...result, basics: ring().basics }).activities).toHaveLength(2);
  expect(card).toEqual(before);
});

test('edited entries and pool take precedence, otherwise linked original entries fill in once', () => {
  const card = source();
  const draft = importGearActivity(card, saveId, true);
  draft.activities[0]!.dc = 17;
  draft.pool = { max: 5, period: 'lr' };
  const one = extractGearTemplate(draft, card, 'a:' + linkId);
  expect(one.activities.find(a => a.type === 'save')!.dc).toBe(17);
  expect(one.pool).toEqual(draft.pool);
  expect(one.effects.map(x => x.name)).toEqual(['倒地']);
  draft.activities.push({ id: 'secondWave000001', type: 'utility', activation: 'action', name: '又一波', effectIds: [proneId] });
  const all = extractGearTemplate(draft, card, 'all');
  expect(all.activities.map(a => a.name)).toEqual(['寒潮', '又一波']);
  expect(all.effects).toHaveLength(1);
  for (const activity of all.activities) expect(activity.effectIds).toEqual([all.effects[0]!.id]);
  draft.effects.push({ ...ring().effects[0]!, name: '改名倒地' });
  const edit = extractGearTemplate(draft, card, 'a:' + saveId);
  expect(edit.activities).toHaveLength(1);
  expect(edit.effects.map(x => x.name)).toEqual(['改名倒地']);
});

test('a single passive does not inherit old charges or unrelated entries', () => {
  const card = source();
  const passive = extractGearTemplate(blank(), card, 'e:' + wardId);
  expect(passive.effects).toHaveLength(1);
  expect(passive.effects[0]).toMatchObject({ name: '寒冷抗性', kind: 'resistance', value: 'cold' });
  expect(passive.effects[0]!.id).not.toBe(wardId);
  expect(passive.activities).toEqual([]);
  expect(passive.pool).toBeUndefined();
  expect(() => extractGearTemplate(blank(), card, 'e:' + proneId)).toThrow(/被动/u);
});

test('invalid selection, missing targets, disabled or lossy effects never produce partial templates', () => {
  const card = source();
  const draft = importGearActivity(card, saveId, true);
  expect(() => extractGearTemplate(draft, card, 'other:' + saveId)).toThrow();
  expect(() => extractGearTemplate(draft, card, 'a:unknown')).toThrow();
  expect(() => extractGearTemplate(draft)).toThrow();
  card.effects[0].disabled = true;
  expect(() => extractGearTemplate(draft, card)).toThrow(/停用/u);
  card.effects[0].disabled = false;
  card.effects[0].flags = { thirdParty: { active: true } };
  expect(() => extractGearTemplate(draft, card)).toThrow(/完整保留/u);
});

test('unsupported original recovery advice is omitted without dropping the ability cost', () => {
  const card = source();
  card.system.uses.recovery.push({ period: 'sr', type: 'recoverAll' });
  const single = extractGearTemplate(blank(), card, 'a:' + saveId);
  expect(single.pool).toBeUndefined();
  expect(single.activities[0]!.cost).toBe(1);
});
