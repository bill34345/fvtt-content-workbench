import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { buildForgeItemRequest, convertFinalItemSource } from '@fvtt-json-generator/forge-browser-runtime';
import type { ForgeItemDocumentSummary } from '@fvtt-json-generator/forge-gateway-protocol';
import { renderActorStatblock } from '../src/actorStatblock';
import { renderForgeItemPreview } from '../src/itemPreview';

const save = {
  type: 'save', name: '焰光', activation: { type: 'action' },
  range: { value: '60', units: 'ft' },
  target: { template: { type: 'line', units: 'ft', size: '30', width: '5' } },
  save: { ability: ['dex'], dc: { calculation: '', formula: '15' } },
  damage: { onSave: 'half', parts: [{ number: 4, denomination: 6, types: ['fire'] }] },
};

function actorCard(activity: unknown) {
  return new JSDOM(renderActorStatblock({ items: [{
    name: '烈焰', type: 'feat', system: { activities: { one: activity },
      description: { value: '原文始终相同。' },
      uses: { max: '7', spent: 0, recovery: [{ period: 'dusk', type: 'formula', formula: '1d6+1' }] } },
  }] })).window.document;
}

async function shield(): Promise<ForgeItemDocumentSummary> {
  const response = await convertFinalItemSource(buildForgeItemRequest({
    content: readFileSync('obsidian/dnd数据转fvttjson/input/items/骑士之盾.md', 'utf8'),
    displayName: '骑士之盾', requestId: 'activity-review', fvttVersion: '14.370', systemVersion: '6.0.6',
  }));
  if (!('result' in response) || response.result.status !== 'accepted') throw new Error('Shield generation failed');
  return structuredClone(response.result.itemDocument);
}

describe('Forge native activity review', () => {
  test.each([['half', '豁免成功时伤害减半'], ['none', '豁免成功时不受伤害'], ['full', '豁免成功时仍承受全部伤害']])(
    'distinguishes %s on both previews with unchanged prose', async (onSave, outcome) => {
      const activity = { ...save, id: 'save', effectIds: [], damage: { ...save.damage, onSave } };
      const item = await shield();
      item.activities = [activity];
      const actor = actorCard(activity);
      const itemDoc = new JSDOM(renderForgeItemPreview(item)).window.document;
      for (const panel of [actor.querySelector('.forge-statblock-activity'), itemDoc.querySelector('.forge-item-activities')]) {
        expect(panel?.textContent).toContain(outcome);
        expect(panel?.textContent).toContain('4d6 火焰');
        expect(panel?.textContent).toContain('DC 15');
        expect(panel?.textContent).toContain('60 尺');
        expect(panel?.textContent).toContain('30 尺线形');
        expect(panel?.textContent).toContain('宽 5 尺');
      }
    },
  );

  test('compares the actual shield ability limit and per-use cost with its description', async () => {
    const item = await shield();
    const field = item.activities.find(activity => activity.type === 'utility')!;
    const initial = renderForgeItemPreview(item);
    expect(initial).toContain('消耗本活动次数 1 次');
    expect(initial).toContain('剩余 1 / 1 次，黎明时全部恢复');
    field.uses = { max: '9', spent: 0, recovery: [] };
    expect(renderForgeItemPreview(item)).toContain('剩余 9 / 9 次，无自动恢复');
    field.consumption = { targets: [{ type: 'itemUses', value: '2' }, { type: 'activityUses', value: '3' }] };
    const both = renderForgeItemPreview(item);
    expect(both).toContain('消耗物品共用次数 2 次');
    expect(both).toContain('消耗本活动次数 3 次');
  });

  test('keeps shared and individual counters and all costs visible in the Actor card', () => {
    const doc = actorCard({ ...save,
      uses: { max: '3', spent: 1, recovery: [{ period: 'sr', type: 'recoverAll' }] },
      consumption: { targets: [{ type: 'activityUses', value: '1' }, { type: 'itemUses', value: '2' }] },
    });
    const text = doc.querySelector('.forge-statblock-item')!.textContent;
    for (const part of ['消耗本活动次数 1 次', '消耗物品共用次数 2 次', '短休', '黄昏', '1d6+1', '最大次数：3', '最大次数：7']) {
      expect(text).toContain(part);
    }
  });

  test('compares only an unambiguous named Item save with the displayed rules and keeps the card unchanged', async () => {
    const item = await shield();
    const line = '<p><strong>焰光（Searing Light）.</strong> 目标进行 DC 15 敏捷豁免，失败时受到 14（4d6）点火焰伤害，成功则伤害减半。</p>';
    const activity = { ...structuredClone(save), id: 'light', name: '焰光 Searing Light', effectIds: [] };
    item.description.value = '<p>其他能力使你进行 DC 17 豁免。</p>' + line;
    item.activities.push(activity);
    const warning = () => new JSDOM(renderForgeItemPreview(item)).window.document.querySelector('.forge-review-attention');
    expect(warning()).toBeNull();
    activity.damage.onSave = 'none';
    activity.save.dc.formula = '12';
    activity.damage.parts[0]!.types = ['bludgeoning'];
    const before = structuredClone(item);
    const notice = warning()!;
    for (const part of ['焰光', 'DC 15', 'DC 12', '4d6', '火焰', '钝击', '伤害减半', '不受伤害']) {
      expect(notice.textContent).toContain(part);
    }
    expect(item).toEqual(before);
    item.description.value = line + line;
    expect(warning()).toBeNull();
    item.description.value = line.replace('焰光', '焰光之盾');
    expect(warning()).toBeNull();
    item.description.value = line.replace('火焰伤害', '火焰伤害和 2d6 光耀伤害');
    activity.save.dc.formula = '15';
    expect(warning()).toBeNull();
  });

  test('names the incomplete activity first, escapes names and never invents a successful-save outcome', async () => {
    const activity = { ...save, name: '<img src=x>焰光', id: 'save', effectIds: [],
      damage: { parts: save.damage.parts }, save: { ability: [''], dc: {} } };
    const item = await shield();
    item.activities.push(activity);
    const itemDoc = new JSDOM(renderForgeItemPreview(item)).window.document;
    for (const doc of [actorCard(activity), itemDoc]) {
      const warning = doc.querySelector('.forge-review-attention')!;
      expect(warning.textContent).toContain('焰光');
      expect(warning.textContent).toContain('豁免属性');
      expect(warning.textContent).toContain('豁免成功');
      expect(warning.textContent).toContain('DC');
      expect(doc.querySelector('img')).toBeNull();
      expect(doc.body.textContent).not.toContain('豁免成功时不受伤害');
    }
  });
});
