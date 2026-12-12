import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildForgeItemRequest, convertFinalItemSource } from '@fvtt-json-generator/forge-browser-runtime';
import { compileGearDraft, type GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { renderGearDiff, renderGearInventory } from '../src/gearPreview';

function view(html: string) {
  return new JSDOM(html).window.document.body;
}

async function ring(): Promise<GearRecord> {
  const response = await convertFinalItemSource(buildForgeItemRequest({
    content: readFileSync('tests/fixtures/forge-thunderclap-ring.md', 'utf8'),
    requestId: 'gear-review', displayName: '震雷之戒', fvttVersion: '14.370', systemVersion: '6.0.6',
  }));
  if (!('result' in response) || response.result.status !== 'accepted') throw new Error('未生成震雷之戒');
  return structuredClone(response.result.artifact!);
}

describe('World gear review', () => {
  test('a permanent effect never invokes the deprecated Foundry duration getters', () => {
    const duration = {
      units: 'seconds', value: null,
      get rounds(): never { throw new Error('deprecated rounds'); },
      get seconds(): never { throw new Error('deprecated seconds'); },
    };
    const card = { name: '风暴之戒', effects: [{ _id: 'ward', name: '常驻抗性', transfer: true, duration }] };
    const preview = view(renderGearInventory(card, { editable: true })).textContent;
    expect(preview).toContain('常驻抗性');
    expect(preview).not.toContain('持续');
  });

  test('uses actual generated Save configuration, spent uses and effect associations', async () => {
    const doc = await ring();
    const id = Object.keys(doc.system.activities)[0]!;
    doc.system.uses.spent = 1;
    doc.effects = [{ _id: 'prone', name: '失衡', statuses: ['prone'], transfer: false, duration: { units: 'rounds', value: 2 } }];
    doc.system.activities[id].effects = [{ _id: 'prone', onSave: false }];
    const before = structuredClone(doc);
    const panel = view(renderGearInventory(doc, { editable: true }));
    for (const value of ['震雷之戒', '戒指', '珍稀', '需同调', '剩余 2 / 3', '已用 1', '黎明', 'DC 15', '敏捷', '4d6 雷鸣',
      '成功时伤害减半', '60 尺', '10 尺球形', '消耗物品共用次数 1 次', '失衡', '豁免失败', '倒地', '2 轮']) {
      expect(panel.textContent).toContain(value);
    }
    expect(panel.querySelector('[data-gear-edit-activity]')?.getAttribute('data-gear-edit-activity')).toBe(id);
    expect(panel.querySelector('[data-gear-copy-activity]')?.getAttribute('data-gear-copy-activity')).toBe(id);
    expect(panel.querySelector('[data-gear-edit-effect]')?.getAttribute('data-gear-edit-effect')).toBe('prone');
    expect(view(renderGearInventory(doc, { editable: false })).querySelector('button')).toBeNull();
    expect(doc).toEqual(before);
  });

  test('edits compare changed fields by ID, even for same names, with no unchanged card dump', async () => {
    const before = await ring();
    const id = Object.keys(before.system.activities)[0]!;
    before.system.uses.spent = 1;
    before.system.activities.stable = { _id: 'stable', name: '保留的法术', type: 'cast', spell: { uuid: 'Item.stable' } };
    before.effects = [{ _id: 'a', name: '屏障', transfer: true,
      system: { changes: [{ key: 'system.attributes.ac.bonus', type: 'add', value: '1' }] } }];
    const after = structuredClone(before);
    after.system.activities[id].save.dc.formula = '18';
    after.system.activities[id].damage.onSave = 'none';
    after.system.activities.copy = { ...structuredClone(after.system.activities[id]), _id: 'copy' };
    after.effects[0].system.changes[0].value = '2';
    const panel = view(renderGearDiff(before, after, { asCopy: false }));
    expect(panel.textContent).not.toContain('保留的法术');
    expect(panel.textContent).toContain('已用 1');
    expect(panel.querySelector('.forge-gear-edited del')?.textContent).toContain('DC 15');
    expect(panel.querySelector('.forge-gear-edited ins')?.textContent).toContain('DC 18');
    expect(panel.querySelector('.forge-gear-added')?.textContent).toContain('震雷');
    expect(panel.textContent).toContain('豁免成功时不受伤害');
    expect(panel.textContent).toContain('护甲等级');
    expect(panel.textContent).toContain('不会自动执行');
    expect(panel.querySelector('button')).toBeNull();
    expect(view(renderGearDiff(before, after, { asCopy: true })).textContent).toContain('原物品不变');
  });

  test('renaming a target does not mark its referrers as edited, but changing the linked ID does', () => {
    const before = { system: { activities: {
      a: { type: 'utility', name: '原活动' },
      b: { type: 'forward', name: '使用', activity: { id: 'a' } },
      c: { type: 'save', name: '防御', effects: [{ _id: 'first', onSave: false }] },
    } }, effects: [{ _id: 'first', name: '原效果' }, { _id: 'second', name: '新效果' }] };
    const after = structuredClone(before);
    after.effects.reverse();
    after.effects[1]!.name = '新效果';
    after.system.activities.a.name = '新活动';
    const review = () => view(renderGearDiff(before, after, { asCopy: false }));
    expect(review().querySelectorAll('.forge-gear-edited')).toHaveLength(2);
    after.system.activities.c.effects[0]!._id = 'second';
    expect(review().querySelectorAll('.forge-gear-edited')).toHaveLength(3);
    expect(review().textContent).toContain('新效果（second）');
  });

  test('compiled Cast distinguishes spell defaults from explicitly overridden range and duration', () => {
    const before = { name: '风之戒', type: 'equipment', system: { activities: {} } };
    const cast = { type: 'cast' as const, activation: 'action' as const, name: '施法', id: 'stormAbility0003',
      description: '雷鸣 & 闪电', spellUuid: 'Item.stormSpell000001', level: 3, dc: 16 };
    const activities = compileGearDraft({ activities: [cast,
      { ...cast, id: 'stormAbility0004', range: 45, duration: { value: 2, units: 'minute' } }],
      effects: [] }, before).activities;
    const after = { ...before, system: { activities: Object.fromEntries(activities.map(a => [a._id, a])) } };
    const entries = view(renderGearDiff(before, after, { asCopy: false })).querySelectorAll('.forge-gear-added');
    expect(entries[0]?.textContent).toContain('雷鸣 & 闪电');
    expect(entries[0]?.textContent).toContain('沿用法术');
    expect(entries[0]?.textContent).not.toMatch(/自身|瞬间|1 个/u);
    expect(entries[1]?.textContent).toContain('45 尺');
    expect(entries[1]?.textContent).toContain('2 分钟');
    expect(entries[1]?.textContent).toContain('DC 16');
  });

  test('attack range and Forward timing reflect inherited values, explicit overrides and magic requirements', () => {
    const before = { name: '霜弓', type: 'weapon', system: { activities: {}, properties: ['mgc'], attunement: 'required',
      range: { value: 80, long: 320, units: 'ft' } } };
    const attack = { type: 'attack' as const, activation: 'action' as const, name: '霜箭', id: 'stormAbility0001',
      attackType: 'ranged' as const, attackBonus: 7, damage: [{ type: 'cold', formula: '2d6' }] };
    const cast = { type: 'cast' as const, activation: 'reaction' as const, name: '冰盾', id: 'stormAbility0003',
      condition: '受到伤害时', spellUuid: 'Item.stormSpell000001' };
    const changes = compileGearDraft({ activities: [
      attack, { ...attack, id: 'stormAbility0002', name: '寒风', range: 40 }, cast,
      { type: 'forward', activation: 'action', name: '反击', id: 'stormAbility0004', forwardId: cast.id },
      { type: 'forward', activation: 'bonus', name: '追击', id: 'stormAbility0005', forwardId: attack.id },
    ], effects: [] }, before);
    const activities = Object.fromEntries(changes.activities.map(a => [a._id, a]));
    const after = { ...before, system: { ...before.system, activities } };
    for (const html of [renderGearDiff(before, after, { asCopy: false }), renderGearInventory(after, { editable: false })]) {
      const entries = view(html).querySelectorAll('.forge-gear-entry');
      expect(entries[0]?.textContent).toContain('沿用物品');
      expect(entries[0]?.textContent).toContain('80 尺');
      expect(entries[0]?.textContent).toContain('320 尺');
      expect(entries[0]?.textContent).not.toContain('自身');
      expect(entries[1]?.textContent).toContain('40 尺');
      expect(entries[1]?.textContent).not.toContain('80 尺');
      expect(entries[3]?.textContent).toContain('反应');
      expect(entries[3]?.textContent).toContain('受到伤害时');
      expect(entries[3]?.textContent).not.toContain('动作');
      expect(entries[4]?.textContent).toContain('附赠动作');
      expect(entries[4]?.textContent).toContain('需魔法可用');
      expect(entries[4]?.textContent).toContain('需完成同调');
    }
    const optional = { system: { attunement: 'optional', activities: {
      mundane: { type: 'utility', visibility: { requireMagic: false } },
      magic: { type: 'utility', visibility: { requireMagic: true } },
    } } };
    const rows = view(renderGearInventory(optional, { editable: false })).querySelectorAll('.forge-gear-entry');
    expect(rows[0]?.textContent).not.toContain('需魔法可用');
    expect(rows[1]?.textContent).toContain('需魔法可用');
    expect(rows[1]?.textContent).not.toContain('需完成同调');
  });

  test('new native cards show secondary costs, activation, roll, dimensions, effect and target links', () => {
    const after = { name: '霜灯', type: 'equipment', system: { type: { value: 'wondrous' }, weight: { value: 1, units: 'lb' },
      price: { value: 70, denomination: 'gp' }, activities: {
        pulse: { type: 'damage', name: '寒潮', activation: { type: 'reaction', condition: '盟友受伤' },
          damage: { parts: [{ custom: { enabled: true, formula: '2d6+3' }, types: ['cold'] }] },
          target: { template: { type: 'line', size: '60', width: '5', units: 'ft' } },
          consumption: { targets: [{ type: 'itemUses', value: '2' }, { type: 'activityUses', value: '1' }] },
          uses: { max: '1', spent: 0, recovery: [{ period: 'sr', type: 'recoverAll' }] } },
        echo: { type: 'forward', activity: { id: 'pulse' } },
        heal: { type: 'heal', healing: { number: 2, denomination: 4, bonus: '2', types: ['temphp'] } },
        strike: { type: 'attack', attack: { flat: true, bonus: '7', type: { value: 'ranged' } },
          target: { template: { type: 'cylinder', size: 15, height: 20, units: 'ft' } } },
        magic: { type: 'cast', spell: { uuid: 'Item.light', level: 2, challenge: { override: true, save: '14' } },
          consumption: { spellSlot: false } },
        call: { type: 'summon', profiles: [{ uuid: 'Actor.elemental', count: '2' }] },
      } }, effects: [{ name: '冰甲', transfer: true, system: { changes: [{ key: 'system.traits.dr.value', type: 'add', value: 'cold' }] } }] };
    const panel = view(renderGearDiff(undefined, after, { asCopy: false }));
    for (const text of ['反应', '盟友受伤', '消耗物品共用次数 2 次', '消耗本活动次数 1 次', '短休', '2d6+3 寒冷', '宽 5 尺', '高 20 尺',
      '2d4+2', '临时生命值', '命中 +7', '寒冷', '抗性', 'Item.light', 'DC 14', 'Actor.elemental', '不消耗法术位', '70 金币']) {
      expect(panel.textContent).toContain(text);
    }
    expect([...panel.querySelectorAll('.forge-gear-entry')].some(node =>
      node.textContent.includes('联动') && node.textContent.includes('寒潮'))).toBe(true);
  });

  test('untrusted non-Forge item data never becomes markup or executable controls', () => {
    const bad = '"><img src=x onerror="boom">';
    const doc = { name: bad, type: 'other', system: { activities: { [bad]: {
      _id: bad, name: bad, type: 'foreign', activation: { condition: bad }, effects: [{ _id: 'missing' }],
    } }, description: { value: '<p>演示</p><script>test()</script>' } },
      effects: [{ _id: bad, name: bad, changes: [{ key: bad, value: bad }] }] };
    for (const html of [renderGearInventory(doc, { editable: true }), renderGearDiff(undefined, doc, { asCopy: false })]) {
      const panel = view(html);
      expect(panel.querySelector('script,img,[onerror]')).toBeNull();
      expect(panel.textContent).toContain('foreign');
      expect(panel.textContent).toContain('missing');
    }
    expect(view(renderGearInventory({}, { editable: false })).textContent).toContain('暂无活动');
  });
});
