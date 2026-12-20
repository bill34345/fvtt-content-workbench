import { describe, expect, test } from 'bun:test';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import type { ForgeSourceId } from '@fvtt-json-generator/forge-gateway-protocol';
import { createCreatureBlueprint, renderCreatureBlueprintSource } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';

const id = 'actor:v1:123e4567-e89b-42d3-a456-426614174092' as ForgeSourceId;
const blueprint = createCreatureBlueprint(id);
const source = `---
forge-source-id: ${id}
名称: 雪豹 Snowcat
类型: npc
体型: 中型
生物类型: 野兽
能力: {力量: 15, 敏捷: 15, 体质: 12, 智力: 5, 感知: 10, 魅力: 9}
护甲等级: 14
生命值: 25
速度: 步行 30 尺
挑战等级: 2
---`;
const rules = `特性:
  - 名称: 寒地适应 Polar Adaptation
    类型: utility
    执行模式: gm-manual
    描述: 它无需进食。纸条写有 <b>冰</b> & 雪。
  - 名称: 静止 Stillness
    类型: utility
    执行模式: gm-manual
    描述: 它保持不动时与附近石块无异。
  - 名称: 汲取 Absorption
    类型: utility
    执行模式: gm-manual
    使用次数: {max: 2, period: day}
    描述: 它可以吸收光线。
动作:
  - 名称: 联击 Double Cut
    类型: utility
    激活: action
    执行模式: gm-manual
    描述: 它进行两次横扫攻击。
  - 名称: 横扫 Sweep
    类型: attack
    攻击类型: melee
    执行模式: native-with-gm
    命中: 6
    范围: 触及 5 尺
    目标: {数量: 1, 类型: any}
    伤害: [{公式: 2d6+3, 类型: slashing}]
    描述: 近战攻击：命中 +6，触及 5 尺，单一目标。命中：10（2d6 + 3）挥砍伤害。若目标发光，则它可以熄灭光源。
反应:
  - 名称: 隐身 Fade
    类型: utility
    激活: reaction
    执行模式: gm-manual
    activation: {condition: 当它受到伤害时}
    描述: 触发：当它受到伤害时。效果：它化为雾气。
`;

async function generate(content: string) {
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content, displayName: 'Quality', requestId: 'rule-layout', fvttVersion: '14.371', systemVersion: '6.1.2',
  }));
  if (!('result' in response) || !('artifact' in response.result)) throw new Error(JSON.stringify(response));
  return (response.result.artifact as Record<string, any>).items as any[];
}

describe('Forge NPC card presentation through the browser runtime', () => {
  test('keeps the original literal text once, including escaped author HTML, and only actionable controls', async () => {
    const items = await generate(source.trim().replace(/---$/, rules + '---'));
    expect(items).toHaveLength(6);
    const [adaptation, stillness, absorb, double, sweep, fade] = items;
    expect(adaptation.system.description.value).toBe('<p>它无需进食。纸条写有 &lt;b&gt;冰&lt;/b&gt; &amp; 雪。</p>');
    expect(adaptation.flags.fvttJsonGenerator.manualRule.sourceText).toContain('<b>冰</b>');
    expect(adaptation.system.activities).toEqual({});
    expect(stillness.system.activities).toEqual({});
    expect(absorb.system.uses.max).toBeDefined();
    expect(Object.keys(absorb.system.activities)).toHaveLength(1);
    const first = (item: any) => Object.values<any>(item.system.activities)[0]!;
    expect(first(double).activation.type).toBe('action');
    expect(first(sweep).type).toBe('attack');
    expect(sweep.system.description.value).toContain('<strong>命中：</strong>');
    expect(sweep.system.description.value).toContain('</p><p>若目标发光');
    expect(first(fade).activation).toMatchObject({ type: 'reaction', condition: '当它受到伤害时' });
    expect(fade.system.description.value).toContain('<strong>效果：</strong>');
    for (const item of items) {
      expect(item.system.description.value).not.toMatch(/GM 手动能力|本项已配置/);
      for (const activity of Object.values<any>(item.system.activities)) expect(activity.description?.chatFlavor ?? '').toBe('');
    }
  });

  test('a blueprint trait is readable without an action, an authored utility remains usable', async () => {
    const items = await generate(renderCreatureBlueprintSource({ ...blueprint, components: [
      { type: 'trait', name: '无眠 Wakeful', description: '它无需睡眠。' },
      { type: 'utility', name: '声响 Noise', description: '它发出一声呼啸。', activation: 'action' },
    ] }));
    expect(items[0].system.activities).toEqual({});
    expect(items[0].flags.fvttJsonGenerator.sourceLogicalPath).toContain('特性');
    expect(Object.values<any>(items[1].system.activities)[0]?.activation.type).toBe('action');
  });
});
