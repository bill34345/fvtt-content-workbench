import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import { createCreatureBlueprint, renderCreatureBlueprintSource } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';

const source = readFileSync('tests/fixtures/forge-chinese-save-damage.md', 'utf8').replace(/\r\n/g, '\n');

async function generate(content: string) {
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content, displayName: '雾原兽 Mist Beast', requestId: 'forge-chinese-save-damage',
    fvttVersion: '14.370', systemVersion: '6.0.6',
  }));
  if (!('result' in response) || response.result.status !== 'accepted' || !('artifact' in response.result)) {
    throw new Error('Expected an accepted Forge Actor: ' + JSON.stringify(response));
  }
  return response.result.artifact.items as Array<Record<string, any>>;
}

function activityOf(items: Array<Record<string, any>>, name: string) {
  const item = items.find(entry => entry.name === name);
  const activities = Object.values(item?.system.activities ?? {}) as Array<Record<string, any>>;
  expect(activities).toHaveLength(1);
  return activities[0]!;
}

describe('Forge Chinese standard Actor save damage', () => {
  test.each(['\n', '\r\n'])('projects explicit success clauses into native Save activities (%j)', async eol => {
    const items = await generate(source.replace(/\n/g, eol));
    expect(items).toHaveLength(5);
    for (const [name, ability, dc, number, denomination, type, onSave] of [
      ['凝视 Gaze', 'wis', '17', 4, 6, 'fire', 'half'],
      ['霜光', 'dex', '16', 2, 8, 'cold', 'half'],
      ['震鸣 Thunder', 'con', '19', 2, 10, 'thunder', 'half'],
      ['焰击 Flare', 'dex', '18', 2, 6, 'fire', 'none'],
    ] as const) {
      expect(activityOf(items, name)).toMatchObject({
        type: 'save',
        save: { ability: [ability], dc: { calculation: '', formula: dc } },
        damage: { onSave, parts: [{ number, denomination, types: [type] }] },
      });
      expect(items.find(item => item.name === name)?.flags.fvttJsonGenerator.rules?.halfDamageOnSave)
        .toBe(onSave === 'half' ? true : undefined);
    }
    expect(activityOf(items, '凝视 Gaze').range).toMatchObject({ value: '30', units: 'ft' });
    expect(activityOf(items, '撕咬 Bite')).toMatchObject({ type: 'attack', damage: { includeBase: true } });
  });

  test.each([
    ['若豁免成功，则伤害减半。', 'half'],
    ['成功时受到的伤害减半。', 'half'],
    ['成功：仍受到全部伤害。', 'full'],
    ['成功：目标仍受到完整伤害。', 'full'],
    ['成功时不受伤害，但之后的属性检定成功时仍受到全部伤害。', 'none'],
    ['成功：随后攻击受到的伤害减半。', 'none'],
    ['另一个目标豁免成功时受到的伤害减半。', 'none'],
  ] as const)('keeps the success result scoped to this save: %s', async (clause, expected) => {
    const items = await generate(source.replace('成功：伤害减半。', clause));
    const activity = activityOf(items, '凝视 Gaze');
    expect(activity.damage).toMatchObject({ onSave: expected, parts: [{ number: 4, denomination: 6, types: ['fire'] }] });
    expect(items.find(item => item.name === '凝视 Gaze')?.flags.fvttJsonGenerator.rules?.halfDamageOnSave)
      .toBe(expected === 'half' ? true : undefined);
  });

  test.each([
    '成功：不受伤害。失败：伤害减半。',
    '成功：目标移动速度减半。',
    '成功：不受伤害。若之后的检定成功，伤害减半。',
    '另一个目标进行 DC 13 敏捷豁免。成功：伤害减半。',
    '成功：后续攻击的伤害减半。',
    '另进行一次力量检定，成功：伤害减半。',
    '成功：不受伤害，另一个目标豁免成功时伤害减半。',
  ])('does not transfer another outcome to the primary save: %s', async clause => {
    const items = await generate(source.replace('成功：伤害减半。', clause));
    expect(activityOf(items, '凝视 Gaze').damage.onSave).toBe('none');
    expect(items.find(item => item.name === '凝视 Gaze')?.flags.fvttJsonGenerator.rules?.halfDamageOnSave).toBeUndefined();
  });

  test('the same save authored in a blueprint retains its explicit success result', async () => {
    const content = renderCreatureBlueprintSource({
      ...createCreatureBlueprint(), name: '雾原兽 Mist Beast', ac: 14, hp: 22, cr: 1,
      components: [{ type: 'save', name: '凝视 Gaze', ability: 'wis', dc: 17, range: 30,
        damage: { formula: '4d6', type: 'fire' }, success: 'half' }],
    });
    expect(activityOf(await generate(content), '凝视 Gaze')).toMatchObject({
      type: 'save', save: { ability: ['wis'], dc: { formula: '17' } },
      damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['fire'] }] },
    });
  });
});
