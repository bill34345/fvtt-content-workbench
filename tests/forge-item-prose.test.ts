import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { buildForgeItemRequest, convertFinalItemSource } from '@fvtt-json-generator/forge-browser-runtime';
import { ItemParser } from '@fvtt-json-generator/parser/item-parser';
import { adaptParsedItemToCanonical } from '@fvtt-json-generator/generation/adapters';
import { verifyGeneratedDocument } from '@fvtt-json-generator/generation/verification';

const source = readFileSync('tests/fixtures/forge-item-prose.md', 'utf8').replaceAll('\r\n', '\n');
const originalRecovery = '每天黎明恢复1d6+1发充能。';
const originalLimit = '你在下一个黎明前不能再次使用此能力。';

async function convert(content: string) {
  const response = await convertFinalItemSource(buildForgeItemRequest({
    content, displayName: 'Lantern Shield', requestId: 'item-prose', fvttVersion: '14.370', systemVersion: '6.0.6',
  }));
  if (!('result' in response)) throw new Error(JSON.stringify(response));
  return response.result;
}

async function accepted(content: string) {
  const result = await convert(content);
  if (result.status !== 'accepted') throw new Error(JSON.stringify(result.diagnostics));
  return result.itemDocument;
}

describe('Forge standard Item source — prose rules', () => {
  test.each([
    [originalRecovery, 'dawn', '1d6+1'],
    ['每天黎明恢复 1d6+1 发充能。', 'dawn', '1d6+1'],
    ['每天黎明恢复 1d6 + 1 发充能。', 'dawn', '1d6+1'],
    ['每天黎明恢复 1d6+1 次充能。', 'dawn', '1d6+1'],
    ['每天黎明恢复 1d6+1 个充能。', 'dawn', '1d6+1'],
    ['每天黄昏恢复1d6+1发充能。', 'dusk', '1d6+1'],
    ['每日黄昏时恢复 2 发充能。', 'dusk', '2'],
    ['The shield regains 1d4 + 2 expended charges at dawn.', 'dawn', '1d4+2'],
  ])('binds recovery to its charge phrase: %s', async (sentence, period, formula) => {
    const doc = await accepted(source.replace(originalRecovery, sentence));
    expect(doc.uses).toMatchObject({ max: '7', recovery: [{ period, type: 'formula', formula }] });
  });

  test.each(['消耗1发充能，使一个生物恢复2d8点生命值。', '每天黎明恢复 4 点生命值。', '每天黄昏无法恢复1d6发充能。',
    'The shield cannot regain 1d6 charges at dawn.', '恢复了1d6发充能。'])(
    'does not invent recovery: %s', async sentence => {
      expect((await accepted(source.replace(originalRecovery, sentence))).uses.recovery).toEqual([]);
    });

  test('keeps the actual pool reset separate from an adjacent unrelated healing roll', async () => {
    const doc = await accepted(source.replace(originalRecovery, '使目标恢复 2d8 点生命值。每天黄昏时恢复所有已消耗的充能。'));
    expect(doc.uses.recovery).toEqual([{ period: 'dusk', type: 'recoverAll' }]);
  });

  test('keeps the complete reset phrase and a named Save bullet', async () => {
    const doc = await accepted(source.replace(originalRecovery, '每天黎明恢复所有已被消耗的充能。')
      .replace('**焰光（Searing Light）.**', '- **焰光 Searing Light.**'));
    expect(doc.uses.recovery).toEqual([{ period: 'dawn', type: 'recoverAll' }]);
    expect(doc.activities.filter(a => a.type === 'save').map(a => a.name)).toEqual(['焰光 Searing Light']);
  });

  test.each(['4d6 火焰伤害', '4d6 点火焰伤害', '14 (4d6) 点火焰伤害', '14（4d6）点火焰伤害', '4d6的火焰伤害'])(
    'keeps the save and typed damage: %s', async damage => {
      const doc = await accepted(source.replace('4d6 点火焰伤害', damage));
      expect(doc.activities.find(a => a.type === 'save')).toMatchObject({
        save: { ability: ['dex'], dc: { formula: '15' } },
        damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['fire'] }] },
      });
    });

  test('does not read half speed as half damage, or an earlier ability mention as the save', async () => {
    const doc = await accepted(source.replace('每个生物', '力量低于十的生物').replace('成功则伤害减半', '成功时不受伤害，速度减半'));
    expect(doc.activities.find(a => a.type === 'save')).toMatchObject({
      save: { ability: ['dex'] }, damage: { onSave: 'none' },
    });
  });

  test.each([
    'DC 15 的敏捷属性豁免检定',
    'DC 15 敏捷豁免，且此后的力量豁免具劣势',
    '敏捷豁免检定：DC 15',
    'DC 15 Dexterity saving throw',
  ])('binds the ability to this DC: %s', async clause => {
    const doc = await accepted(source.replace('DC 15 敏捷豁免', clause));
    expect(doc.activities.find(a => a.type === 'save')?.save).toMatchObject({
      ability: ['dex'], dc: { formula: '15' },
    });
  });

  test.each(['DC 15 豁免', 'DC 15 豁免，且此后的力量豁免具劣势'])(
    'does not accept an unidentified save ability: %s', async clause => {
      const result = await convert(source.replace('DC 15 敏捷豁免', clause));
      expect(result.status).toBe('needs_review');
    });

  test.each([
    '成功则不受伤害。此后每回合可做一次属性检定，成功则伤害减半。',
    '失败时也会倒地。此后可做一次属性检定，成功时受到 2d6 点火焰伤害。',
  ])('keeps later checks outside the first save: %s', async result => {
    const doc = await accepted(source.replace('成功则伤害减半。', result));
    expect(doc.activities.find(a => a.type === 'save')?.damage).toMatchObject({
      onSave: 'none', parts: [{ number: 4, denomination: 6, types: ['fire'] }],
    });
  });

  test.each(['，成功时受到 2d6 点火焰伤害。', '。豁免成功则改受 7 点火焰伤害。'])(
    'reports an independent success roll or amount rather than adding it to failure: %s', async success => {
      const result = await convert(source.replace('，成功则伤害减半。', success));
      expect(result.status).toBe('failed');
      expect(result.diagnostics.some(d => d.message.includes('豁免成功') && d.message.includes('火焰伤害'))).toBe(true);
    });

  test('retains the matching successful save after sentence punctuation', async () => {
    const doc = await accepted(source.replace('，成功则伤害减半。', '。豁免成功时受到一半伤害。'));
    expect(doc.activities.find(a => a.type === 'save')?.damage?.onSave).toBe('half');
  });

  test.each([
    ['豁免成功时，所受伤害减半', 'half'],
    ['成功则仍受到全部伤害', 'full'],
    ['成功则受到等量伤害', 'full'],
    ['成功时不受到任何伤害', 'none'],
  ])('preserves the explicit damage multiplier: %s', async (phrase, onSave) => {
    const doc = await accepted(source.replace('成功则伤害减半', phrase));
    expect(doc.activities.find(a => a.type === 'save')?.damage?.onSave).toBe(onSave);
  });

  test.each([['用一个附赠动作，', 'bonus'], ['当你受到伤害时，使用反应，', 'reaction']])(
    'does not tie Save timing to a use cost: %s', async (prefix, activation) => {
      const doc = await accepted(source.replace('每个生物', prefix + '每个生物'));
      const save = doc.activities.find(a => a.type === 'save');
      expect(save?.activation).toMatchObject({ type: activation, value: 1 });
      expect(save?.consumption?.targets).toEqual([]);
      if (activation === 'reaction') expect(save?.activation?.condition).toBe('当你受到伤害时');
    });

  test('does not use the target’s reaction to activate the save', async () => {
    const doc = await accepted(source.replace('成功则伤害减半。', '成功则伤害减半。随后目标可以使用反应离开。'));
    expect(doc.activities.find(a => a.type === 'save')?.activation?.type).toBe('action');
  });

  test('does not add an attack for the event that triggers a reaction Save', async () => {
    const doc = await accepted(source.replace('每个生物必须进行一次', '当你受到一次远程攻击命中时，你可以用反应消耗1发充能，迫使攻击者进行'));
    expect(doc.activities.filter(a => a.type === 'attack')).toHaveLength(0);
    expect(doc.activities.find(a => a.type === 'save')).toMatchObject({
      activation: { type: 'reaction', condition: '当你受到一次远程攻击命中时' },
      consumption: { targets: [{ type: 'itemUses', value: '1' }] },
    });
  });

  test.each([
    ['**风暴（Storm）.** DC 14 体质豁免，失败受到 4d6 点雷鸣伤害。', '黎明', 'dawn', 'save'],
    ['- 目标进行 DC 16 智力豁免。失败时受到 2d6 心灵伤害。', '黄昏', 'dusk', 'save'],
    ['**闪光 Flash.** 当你执行攻击动作时，命中造成 2d6 光耀伤害。', '短休', 'sr', 'attack'],
    ['**风暴。** 以一个附赠动作迫使目标进行 DC 14 体质豁免，失败受到 4d6 点雷鸣伤害。', '长休', 'lr', 'save'],
  ])('uses a separate activity counter and spends it exactly once: %s', async (rule, reset, period, type) => {
    const content = source + '\n\n' + rule + '直到下一次' + reset + '前你都无法再次使用。';
    const doc = await accepted(content);
    const action = doc.activities.find(a => a.type === type && a.uses?.max);
    expect(action).toMatchObject({
      activation: { type: rule.includes('附赠') ? 'bonus' : 'action' },
      uses: { max: '1', spent: 0, recovery: [{ period, type: 'recoverAll' }] },
      consumption: { spellSlot: false, targets: [{ type: 'activityUses', target: '', value: '1' }] },
    });
    expect(doc.uses.max).toBe('7');
    expect(doc.activities.find(a => a.name.includes('焰光'))?.uses?.max).toBe('');
  });

  test.each(['**震雷 Thunderclap.**', '**震雷。**', '**震雷（Thunderclap）.**', '**震雷 Thunderclap**：', '**震雷 Thunderclap**'])(
    'recognizes a named ring save across heading forms and line endings: %s', async heading => {
      const content = '---\nlayout: item\nname: 震雷之戒 Thunderclap Ring\ntype: 戒指\nrarity: rare\n---\n\n'
        + heading + ' 目标必须进行一次 DC 15 敏捷豁免，失败时受到 4d6 点雷鸣伤害，成功则伤害减半。';
      for (const text of [content, content.replaceAll('\n', '\r\n')]) {
        const doc = await accepted(text);
        expect(doc.activities).toHaveLength(1);
        expect(doc.activities[0]).toMatchObject({
          type: 'save', name: heading.includes('Thunderclap') ? '震雷 Thunderclap' : '震雷',
          save: { ability: ['dex'], dc: { formula: '15' } },
          damage: { onSave: 'half', parts: [{ types: ['thunder'], number: 4, denomination: 6 }] },
        });
      }
    });

  test.each(['**雷声 Thunder.** ', '- '])('keeps shared and independent costs on the same save: %s', async prefix => {
    const rule = prefix + '以一个附赠动作消耗 2 发充能，目标进行 DC 14 体质豁免，失败受到 4d6 点雷鸣伤害。直到次日黎明前你都无法再次使用。';
    const content = source + '\n\n' + rule;
    const result = await convert(content);
    if (result.status !== 'accepted' || !result.artifact) throw Error(JSON.stringify(result.diagnostics));
    expect(result.itemDocument.activities).toHaveLength(3);
    const save = result.itemDocument.activities.find(a => a.type === 'save' && a.uses?.max);
    expect(save).toMatchObject({ activation: { type: 'bonus' }, uses: { max: '1', recovery: [{ period: 'dawn', type: 'recoverAll' }] },
      consumption: { spellSlot: false, targets: [{ type: 'itemUses', value: '2' }, { type: 'activityUses', value: '1' }] } });
    const canonical = adaptParsedItemToCanonical(new ItemParser().parse(content));
    for (const mutate of [
      (a: any) => { a.uses.recovery[0].period = 'dusk'; },
      (a: any) => { a.consumption.targets[1].value = '2'; },
      (a: any) => { a.consumption.targets.pop(); },
    ]) {
      const output = structuredClone(result.artifact) as any;
      mutate(output.system.activities[save!.id]);
      expect(verifyGeneratedDocument({ canonical, output, target: '14', effectProfile: 'core' }).diagnostics.map(d => d.code))
        .toContain('GEN_ITEM_ACTIVITY_USES_MISMATCH');
    }
  });

  test('uses the explicit point range and sphere radius when only ring prose is supplied', async () => {
    const text = readFileSync('tests/fixtures/forge-thunderclap-ring.md', 'utf8').replace(/item-mechanics:[\s\S]*?^---/mu, '---');
    const result = await accepted(text);
    expect(result.activities).toHaveLength(1);
    expect(result.activities[0]).toMatchObject({
      type: 'save', save: { ability: ['dex'], dc: { formula: '15' } },
      range: { value: '60', units: 'ft' }, target: { template: { type: 'sphere', size: '10', units: 'ft' } },
      damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] },
      consumption: { targets: [{ type: 'itemUses', value: '1' }] },
    });
    const other = await accepted(text.replace('选择 60 尺内一点。以该点为中心、半径 10 尺的球形区域内', '在 30 尺内有一个半径 10 尺的光环'));
    expect(other.activities[0]).not.toMatchObject({ target: { template: { type: 'sphere' } } });
  });

  test('a variable charge cost never becomes a fixed charge cost for a save', async () => {
    const rule = '**回响 Echo.** 可消耗 1 至 3 发充能，目标必须进行 DC 15 体质豁免，失败时受到 1d6 点雷鸣伤害。';
    const result = await convert(source + '\n\n' + rule);
    expect(result.status).toBe('failed');
    expect(result.diagnostics.some(d => d.message.includes('充能'))).toBe(true);
  });

  test('preserves a structured magic ring save and detects drift of its sphere template', async () => {
    const text = readFileSync('tests/fixtures/forge-thunderclap-ring.md', 'utf8');
    const result = await convert(text);
    if (result.status !== 'accepted' || !result.artifact) throw Error(JSON.stringify(result.diagnostics));
    expect(result.artifact.system).toMatchObject({
      type: { value: 'ring' }, properties: ['mgc'], uses: { max: '3', recovery: [{ period: 'dawn', type: 'recoverAll' }] },
    });
    expect(result.itemDocument.activities).toMatchObject([{
      type: 'save', name: '震雷 Thunderclap', activation: { type: 'action' },
      consumption: { spellSlot: false, targets: [{ type: 'itemUses', target: '', value: '1' }] },
      save: { ability: ['dex'], dc: { formula: '15' } },
      range: { value: '60', units: 'ft' }, target: { template: { type: 'sphere', size: '10', units: 'ft' } },
      damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['thunder'] }] },
    }]);
    const output = structuredClone(result.artifact) as any;
    Object.values<any>(output.system.activities)[0]!.target.template.size = '20';
    const canonical = adaptParsedItemToCanonical(new ItemParser().parse(text));
    expect(verifyGeneratedDocument({ canonical, output, target: '14', effectProfile: 'core' }).diagnostics.map(d => d.code))
      .toContain('GEN_ITEM_SAVE_ACTIVITY_MISMATCH');
  });

  test('reports an unrecognized type without guessing bludgeoning', async () => {
    const result = await convert(source.replace('4d6 点火焰伤害', '4d6 点星光伤害'));
    expect(result.status).toBe('failed');
    expect(result.diagnostics.some(d => d.message.includes('4d6 点星光伤害') && d.message.includes('伤害类型'))).toBe(true);
  });

  test('keeps an alternative formula and half save in a Chinese-only CRLF bullet', async () => {
    const bullet = '- 目标需进行 DC 16 感知豁免，失败时受到 9（2d8）点心灵伤害，成功时受到一半的伤害。';
    const doc = await accepted(source.replace(/^\*\*焰光.*$/mu, bullet).replaceAll('\n', '\r\n'));
    expect(doc.activities.find(a => a.type === 'save')).toMatchObject({
      save: { ability: ['wis'], dc: { formula: '16' } },
      damage: { onSave: 'half', parts: [{ number: 2, denomination: 8, types: ['psychic'] }] },
    });
  });

  test.each([
    [originalLimit, 'dawn'],
    ['直至次日黎明前你都无法再次使用。', 'dawn'],
    ['直到次日黎明，你无法再次使用。', 'dawn'],
    ['你无法再次使用该能力，直到下一次黄昏。', 'dusk'],
    ['直到完成一次短休前，你无法再次使用此词条。', 'sr'],
  ])('preserves the activity limit: %s', async (sentence, period) => {
    const doc = await accepted(source.replace(originalLimit, sentence));
    expect(doc.activities.find(a => a.type === 'utility')).toMatchObject({
      uses: { max: '1', recovery: [{ period, type: 'recoverAll' }] },
      consumption: { targets: [{ type: 'activityUses', value: '1' }] },
    });
  });

  test.each([
    '微光持续到次日黎明。在黑暗中你无法再次使用此能力。',
    '在黎明你不能再次使用此能力，其他时间不受限制。',
    '直到下一个黎明前不能再次使用其他能力。',
  ])('a duration or unrelated negative clause does not limit uses: %s', async sentence => {
    const doc = await accepted(source.replace(originalLimit, sentence));
    expect(doc.activities.find(a => a.type === 'utility')).toMatchObject({
      uses: { max: '', recovery: [] }, consumption: { targets: [] },
    });
  });

  test('retains distinct named and bullet saves from the same document', async () => {
    const doc = await accepted(source + '\n- 目标进行 DC 12 体质豁免，失败受到 2d6 点雷鸣伤害，成功不受伤害。');
    const saves = doc.activities.filter(a => a.type === 'save');
    expect(saves).toHaveLength(2);
    expect(saves).toContainEqual(expect.objectContaining({ damage: expect.objectContaining({ onSave: 'half' }) }));
    expect(saves.find(a => a.damage?.onSave === 'none')).toMatchObject({
      save: { ability: ['con'], dc: { formula: '12' } },
      damage: { parts: [{ number: 2, denomination: 6, types: ['thunder'] }] },
    });
  });

  test('keeps the original shield attack and its separate reaction when adding a save', async () => {
    const shield = readFileSync('obsidian/dnd数据转fvttjson/input/items/骑士之盾.md', 'utf8');
    const doc = await accepted(shield + '\n\n**霜冻（Frost）.** 豁免DC 13 体质 失败：9 (2d8) 点冷冻伤害，成功：减半。');
    expect(doc.activities.find(a => a.type === 'save')).toMatchObject({
      save: { ability: ['con'], dc: { formula: '13' } },
      damage: { onSave: 'half', parts: [{ number: 2, denomination: 8, types: ['cold'] }] },
    });
    expect(doc.activities.find(a => a.type === 'attack')?.damage).toMatchObject({
      parts: [{ custom: { formula: '2d6+2+@mod' }, types: ['force'] }],
    });
    expect(doc.activities.find(a => a.type === 'utility')?.uses).toMatchObject({
      max: '1', recovery: [{ period: 'dawn', type: 'recoverAll' }],
    });
  });
});
