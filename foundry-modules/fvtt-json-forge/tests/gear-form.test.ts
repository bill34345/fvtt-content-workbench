import { afterEach, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { compileGearDraft, type GearActivityType, type GearDraft, type GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { mountGearForm, type GearFormServices } from '../src/gearForm';

let dom: JSDOM;
afterEach(() => dom.window.close());

function editor(before?: GearRecord, pickLink: GearFormServices['pickLink'] = async () => undefined) {
  dom = new JSDOM('<main></main>');
  const root = dom.window.document.querySelector('main')!;
  const draft: GearDraft = { activities: [], effects: [] };
  let changes = 0;
  const mount = () => mountGearForm(root, draft, before, () => ++changes, { pickLink });
  mount();
  const button = (query: string) => root.querySelector<HTMLButtonElement>(query)!;
  const click = (query: string) => button(query).click();
  const add = (type: GearActivityType) => click('[data-gear-add="' + type + '"]');
  const cards = () => [...root.querySelectorAll<HTMLElement>('[data-gear-activity]')];
  const effects = () => [...root.querySelectorAll<HTMLElement>('[data-gear-effect]')];
  const field = (key: string, card = cards()[0]!) => card.querySelector<HTMLInputElement>('[data-gear-field="' + key + '"]')!;
  const edit = (key: string, value: string, card?: HTMLElement) => {
    const el = field(key, card);
    el.value = value;
    el.dispatchEvent(new dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  };
  return { root, draft, mount, button, click, add, cards, effects, field, edit, changes: () => changes };
}

test('save fields remain editable through template, timing, damage and recovery changes', () => {
  const { draft, mount, field, edit, add, click, changes } = editor();
  draft.pool = { max: 3, period: 'dawn' };
  add('save');
  edit('name', '震雷 Thunderclap');
  edit('activation', 'reaction');
  edit('condition', '敌人进入范围时');
  edit('dc', '0');
  expect(field('dc').validity.valid).toBe(false);
  edit('dc', '15');
  edit('ability', 'dex');
  edit('onSave', 'half');
  edit('damage.0.formula', '4d6');
  edit('damage.0.type', 'thunder');
  click('[data-gear-add-damage]');
  edit('damage.1.formula', '1d4');
  edit('damage.1.type', 'cold');
  edit('range', '60');
  edit('template.type', 'sphere');
  edit('template.size', '10');
  edit('cost', '1');
  field('hasUses').click();
  edit('uses.max', '2');
  edit('uses.period', 'sr');
  edit('ownCost', '1');
  edit('duration.units', 'minute');
  edit('duration.value', '2');
  field('duration.concentration').click();
  expect(draft.activities[0]).toMatchObject({
    name: '震雷 Thunderclap', type: 'save', activation: 'reaction', condition: '敌人进入范围时',
    ability: 'dex', dc: 15, onSave: 'half', damage: [{ formula: '4d6', type: 'thunder' }, { formula: '1d4', type: 'cold' }],
    range: 60, template: { type: 'sphere', size: 10 }, cost: 1, uses: { max: 2, period: 'sr' }, ownCost: 1,
    duration: { value: 2, units: 'minute', concentration: true },
  });
  const name = field('name');
  const [activity] = compileGearDraft(draft, { system: {} }).activities;
  expect(activity).toMatchObject({
    save: { ability: ['dex'], dc: { formula: '15' } },
    damage: { onSave: 'half' },
    target: { template: { type: 'sphere', size: '10' } },
    consumption: { targets: [{ type: 'itemUses', value: '1' }, { type: 'activityUses', value: '1' }] },
  });
  name.focus(); name.setSelectionRange(1, 2);
  const previous = changes();
  mount();
  expect(changes()).toBe(previous);
  expect(field('name').value).toBe('震雷 Thunderclap');
  expect(field('name').ownerDocument.activeElement).toBe(field('name'));
  expect(field('name').selectionStart).toBe(1);
  edit('template.type', 'line');
  edit('template.width', '5');
  expect(draft.activities[0]?.template?.width).toBe(5);
  edit('template.type', 'cylinder');
  expect(draft.activities[0]?.template?.width).toBeUndefined();
  edit('template.height', '15');
  edit('activation', 'bonus');
  edit('condition', '');
  field('hasUses').click();
  expect(draft.activities[0]?.condition).toBe('');
  expect(field('condition').validity.valid).toBe(true);
  expect(draft.activities[0]?.uses).toBeUndefined();
  expect(draft.activities[0]?.ownCost).toBeUndefined();
});

test('effects attach by ID and deletion cannot leave a dangling link', () => {
  const { draft, click, add, field, edit, effects, cards, root } = editor();
  add('utility');
  click('[data-gear-add-effect]');
  edit('name', '<img src=x>倒地', effects()[0]);
  edit('kind', 'status', effects()[0]);
  edit('value', 'prone', effects()[0]);
  expect(root.querySelector('img')).toBeNull();
  const id = draft.effects[0]!.id;
  field('effect.' + id).click();
  expect(draft.activities[0]?.effectIds).toEqual([id]);
  cards()[0]!.querySelector<HTMLButtonElement>('[data-gear-copy]')!.click();
  expect(draft.activities[1]?.effectIds).toEqual([id]);
  expect(draft.activities[1]?.id).not.toBe(draft.activities[0]?.id);
  field('effect.' + id, cards()[1]).click();
  expect(draft.activities[0]?.effectIds).toEqual([id]);
  effects()[0]!.querySelector<HTMLButtonElement>('[data-gear-remove]')!.click();
  expect(draft.effects).toHaveLength(0);
  expect(draft.activities.some(a => a.effectIds?.includes(id))).toBe(false);
});

test('forward targets support existing and draft activities, cannot forward to another forward', () => {
  const { add, draft, field, edit, cards } = editor({ system: { activities: {
    old: { _id: 'old', type: 'save', name: '保存的活动' },
    skip: { _id: 'skip', type: 'forward', name: '旧转发' },
    custom: { _id: 'custom', type: 'custom', name: '自定义活动' },
  } } });
  add('forward');
  add('heal');
  add('forward');
  edit('name', '治愈', cards()[1]);
  expect(field('forwardId').textContent).toContain('保存的活动');
  expect(field('forwardId').textContent).not.toContain('旧转发');
  expect(field('forwardId').textContent).not.toContain('自定义活动');
  expect(field('forwardId').textContent).toContain('治愈');
  const healing = draft.activities[1]!;
  edit('forwardId', healing.id);
  cards()[1]!.querySelector<HTMLButtonElement>('[data-gear-up]')!.click();
  expect(draft.activities[0]).toBe(healing);
  expect(draft.activities[1]?.forwardId).toBe(healing.id);
  cards()[0]!.querySelector<HTMLButtonElement>('[data-gear-remove]')!.click();
  expect(draft.activities[0]?.forwardId).toBeUndefined();
  expect(field('forwardId').validity.valid).toBe(false);
});

test('pickers select exact UUIDs and never refill a deleted activity from a delayed response', async () => {
  const pending = Promise.withResolvers<{ uuid: string; name: string }>();
  const { draft, cards, add, root } = editor(undefined, async kind => kind === 'spell'
    ? { uuid: 'Item.abc', name: '光亮术', level: 0 } : pending.promise);
  add('cast');
  cards()[0]!.querySelector<HTMLButtonElement>('[data-gear-pick]')!.click();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(draft.activities[0]).toMatchObject({ spellUuid: 'Item.abc', level: 0 });
  expect(root.textContent).toContain('光亮术');
  add('summon');
  cards()[1]!.querySelector<HTMLButtonElement>('[data-gear-pick]')!.click();
  cards()[1]!.querySelector<HTMLButtonElement>('[data-gear-remove]')!.click();
  pending.resolve({ uuid: 'Actor.old', name: '旧召唤物' });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(draft.activities).toHaveLength(1);
  expect(root.textContent).not.toContain('旧召唤物');
});

test('selecting a base spell preserves an explicit higher casting level and the original magic requirement', async () => {
  const { draft, root, mount, edit, click } = editor({ system: { activities: { cast: { type: 'cast' } } } },
    async () => ({ uuid: 'Item.Fireball00000000', name: '火球术', level: 3 }));
  draft.activities.push({ id: 'cast', type: 'cast', name: '火球术', activation: 'action', requireMagic: true });
  mount();
  edit('level', '5');
  click('[data-gear-pick]');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(draft.activities[0]).toMatchObject({ spellUuid: 'Item.Fireball00000000', level: 5, requireMagic: true });
  expect(root.textContent).toContain('保留原活动的魔法可用性要求');
});

test('a delayed picker cannot mutate the draft after the entire form root was replaced', async () => {
  const pending = Promise.withResolvers<{ uuid: string; name: string }>();
  const { root, add, click, draft, changes } = editor(undefined, () => pending.promise);
  add('cast');
  const original = structuredClone(draft);
  const previous = changes();
  click('[data-gear-pick]');
  root.replaceWith(root.ownerDocument.createElement('main'));
  pending.resolve({ uuid: 'Item.old', name: '旧法术' });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(draft).toEqual(original);
  expect(changes()).toBe(previous);
});

test('all eight editors and five allowed effect kinds can be added, copied and reordered', () => {
  const { add, draft, click, edit, effects, cards } = editor();
  for (const type of ['attack', 'damage', 'heal', 'save', 'utility', 'cast', 'summon', 'forward'] as const) add(type);
  expect(cards()).toHaveLength(8);
  edit('attackBonus', '-1');
  edit('damage.0.formula', '2d6+2', cards()[1]);
  edit('healing.formula', '2d8+1', cards()[2]);
  edit('healing.type', 'temphp', cards()[2]);
  expect(draft.activities[0]?.attackBonus).toBe(-1);
  expect(draft.activities[1]?.damage?.[0]?.formula).toBe('2d6+2');
  expect(draft.activities[2]?.healing).toEqual({ formula: '2d8+1', type: 'temphp' });
  click('[data-gear-add-effect]');
  for (const kind of ['ac', 'saves', 'resistance', 'speed', 'status'] as const) {
    edit('kind', kind, effects()[0]);
    expect(draft.effects[0]?.kind).toBe(kind);
  }
  effects()[0]!.querySelector<HTMLButtonElement>('[data-gear-copy]')!.click();
  const clone = draft.effects[1]!;
  expect(clone.id).not.toBe(draft.effects[0]?.id);
  effects()[0]!.querySelector<HTMLButtonElement>('[data-gear-down]')!.click();
  expect(draft.effects[0]).toBe(clone);
});

test('cancelling replacement retains original non-transfer effects and native forward destinations without changing their documents', () => {
  const base = {
    system: { activities: { original: { _id: 'original', name: '初霜 Frost', type: 'utility' } } },
    effects: [{ _id: 'slow', name: '减速', transfer: false }, { _id: 'passive', name: '冰抗', transfer: true },
      { _id: 'other', type: 'enchantment', name: '附魔', transfer: false }],
  };
  const snapshot = structuredClone(base);
  const { draft, mount, cards, effects, field, add } = editor(base);
  draft.activities.push({ id: 'original', name: '重做初霜', activation: 'action', type: 'utility' });
  draft.effects.push({ id: 'slow', name: '缓慢', kind: 'speed', value: '-10', transfer: false });
  mount();
  expect(cards()[0]!.textContent).toContain('修改原活动');
  expect(effects()[0]!.textContent).toContain('修改原效果');
  expect(field('effect.passive')).toBeNull();
  expect(field('effect.other')).toBeNull();
  add('forward');
  add('save');
  const forward = field('forwardId', cards()[1]);
  forward.value = 'original';
  forward.dispatchEvent(new dom.window.Event('change'));
  field('effect.slow', cards()[2]).click();
  expect(cards()[0]!.querySelector('[data-gear-remove]')!.textContent).toBe('取消修改');
  cards()[0]!.querySelector<HTMLButtonElement>('[data-gear-remove]')!.click();
  effects()[0]!.querySelector<HTMLButtonElement>('[data-gear-remove]')!.click();
  expect(draft.activities[0]?.forwardId).toBe('original');
  expect(draft.activities[1]?.effectIds).toEqual(['slow']);
  expect(field('forwardId').textContent).toContain('初霜 Frost');
  expect(field('effect.slow', cards()[1]).checked).toBe(true);
  expect(base).toEqual(snapshot);
});

test('spell overrides remain absent until edited and invalid quantities block form validation', () => {
  const { draft, add, field, edit, mount } = editor();
  add('cast');
  edit('name', '焰火');
  edit('level', '10');
  expect(field('level').validity.valid).toBe(false);
  expect(field('level').getAttribute('aria-invalid')).toBe('true');
  edit('level', '');
  expect(field('level').validity.valid).toBe(true);
  expect(field('spellUuid').validity.valid).toBe(false);
  expect(draft.activities[0]?.level).toBeUndefined();
  expect(draft.activities[0]?.range).toBeUndefined();
  expect(draft.activities[0]?.target).toBeUndefined();
  expect(draft.activities[0]?.duration).toBeUndefined();
  const details = field('range').closest('details')!;
  details.open = true;
  mount();
  expect(field('range').closest('details')?.open).toBe(true);
  edit('range', '0');
  edit('count', '2.5');
  expect(field('range').validity.valid).toBe(true);
  expect(field('count').validity.valid).toBe(false);
});

test('incomplete save drafts request explicit choices and keep trigger text when changing timing', () => {
  const { draft, field, edit, mount } = editor();
  draft.activities.push({ id: 'partial', name: '震雷', type: 'save', activation: 'reaction', damage: [{ formula: '1d8', type: 'thunder' }] });
  mount();
  for (const key of ['ability', 'onSave', 'condition', 'dc']) expect(field(key).validity.valid).toBe(false);
  edit('ability', 'wis');
  edit('onSave', 'none');
  edit('condition', '敌人进入范围时');
  edit('activation', 'special');
  expect(field('condition').value).toBe('敌人进入范围时');
  expect(field('condition').required).toBe(false);
  expect(draft.activities[0]).toMatchObject({ ability: 'wis', onSave: 'none', activation: 'special' });
});

test('cleared effect values stay empty through a redraw and independent uses may have zero cost', () => {
  const { add, field, edit, click, effects, draft } = editor();
  add('utility');
  field('hasUses').click();
  edit('ownCost', '0');
  expect(field('ownCost').validity.valid).toBe(true);
  click('[data-gear-add-effect]');
  edit('value', '', effects()[0]);
  edit('duration.units', 'hour', effects()[0]);
  expect(field('value', effects()[0]).value).toBe('');
  expect(field('value', effects()[0]).validity.valid).toBe(false);
  expect(draft.effects[0]?.value).toBe('');
});

test('a failed picker is explained without erasing a prior reference', async () => {
  const { root, draft, add, click, edit } = editor(undefined, async () => { throw new Error('法术合集不可用'); });
  add('cast');
  edit('spellUuid', 'Item.abcdefghijklmnop');
  click('[data-gear-pick]');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(root.querySelector('[role="alert"]')?.textContent).toBe('法术合集不可用');
  expect(draft.activities[0]?.spellUuid).toBe('Item.abcdefghijklmnop');
});
