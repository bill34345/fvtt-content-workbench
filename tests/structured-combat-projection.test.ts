import { describe, expect, test } from 'bun:test';
import { ActorGenerator } from '@fvtt-json-generator/generation/actor';
import { YamlParser } from '@fvtt-json-generator/parser/yaml';

const fixture = await Bun.file('tests/fixtures/structured-action-targets/operation-combat.md').text();
const generate = (source: string) => new ActorGenerator({ fvttVersion: '14', effectProfile: 'core' })
  .generate(new YamlParser().parse(source));
const actor = generate(fixture);
function activities(name: string, document = actor) {
  const item = (document.items as any[]).find(entry => entry.name === name);
  expect(item).toBeDefined();
  return Object.values<any>(item.system.activities);
}

describe('structured action and operation ownership', () => {
  test.each([
    ['撞击 Ram', 'melee', 4, 10, 1, 'any', '', '', 'action', ''],
    ['破片 Fragment', 'ranged', 5, 30, 2, 'object', '须为木质', '远射程 90 尺', 'action', ''],
    ['反刺 Riposte', 'melee', 3, 5, 1, 'creature', '该攻击者', '', 'reaction', '受到近战攻击时'],
    ['夹击 Press', 'melee', 6, 5, '', 'any', '', '', 'action', ''],
  ] as const)('%s keeps the declared attack target, reach, timing and trigger', (name, kind, toHit, distance, count, type, special, long, timing, trigger) => {
    const attacks = activities(name);
    expect(attacks).toHaveLength(1);
    expect(attacks[0]).toMatchObject({
      type: 'attack',
      attack: { type: { value: kind }, flat: true, bonus: String(toHit) },
      activation: { type: timing, condition: trigger, override: false },
      range: { override: true, units: 'ft', value: String(distance), special: long },
      target: { override: true, prompt: true, template: { type: '' }, affects: { count, type, choice: false, special } },
      damage: { includeBase: false },
      consumption: { targets: [], spellSlot: false },
    });
  });

  test('separate save and replacement rolls retain conditions and cannot debit the primary pool again', () => {
    const rolls = activities('炽风 Sear');
    expect(rolls).toHaveLength(3);
    const attack = rolls.find(a => a.type === 'attack');
    expect(attack).toMatchObject({ damage: { parts: [expect.objectContaining({ types: ['slashing'] })] },
      consumption: { targets: [expect.objectContaining({ type: 'itemUses', value: '1' })] } });
    const save = rolls.find(a => a.type === 'save');
    expect(save).toMatchObject({ save: { dc: { formula: '13' }, ability: ['dex'] },
      activation: { type: 'special', condition: '若命中大型或更小的生物' }, consumption: { targets: [] } });
    expect(save.target?.affects?.type).not.toBe('any');
    expect(rolls.find(a => a.type === 'damage')).toMatchObject({
      activation: { type: 'special', condition: '若目标着火' }, consumption: { targets: [] },
      damage: { parts: [expect.objectContaining({ types: ['fire'] })] } });
  });

  test.each([
    ['Actions', ''],
    ['### 反应：', ''],
    ['Bonus Actions', ''],
    ['Actions while underwater', 'Actions while underwater'],
    ['当攻击者进入棱镜内时', '当攻击者进入棱镜内时'],
    ['Legendary Actions\nOnly when the source is visible.', 'Legendary Actions\nOnly when the source is visible.'],
  ])('only a bare section label is omitted from the trigger: %s', (context, expected) => {
    const source = fixture.replace('    命中: 4', '    sourceContext: ' + JSON.stringify([context]) + '\n    命中: 4');
    const item = activities('撞击 Ram', generate(source))[0];
    expect(item.activation.condition).toBe(expected);
    expect(item.target.affects).toMatchObject({ count: 1, type: 'any' });
  });

  test('the position of an unrelated area save remains distinct from its size', () => {
    expect(activities('脉冲 Pulse')[0]).toMatchObject({ type: 'save',
      range: { value: '60', units: 'ft' },
      target: { template: { type: 'sphere', size: 15 }, affects: { count: '', type: 'creature' } },
      activation: { type: 'action', condition: '' } });
  });
});
