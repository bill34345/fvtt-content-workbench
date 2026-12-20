import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { buildForgeActorRequest, convertFinalActorSource } from '@fvtt-json-generator/forge-browser-runtime';
import { renderActorStatblock } from '../src/actorStatblock';
import {
  inspectActorModuleCompatibility,
  readWorldModuleSnapshot,
  type WorldModuleSnapshot,
} from '../src/moduleCompatibility';

const DEFENDER_SOURCE = `---
forge-source-id: actor:v1:123e4567-e89b-42d3-a456-426614174099
名称: 岩石守卫者·驱离型 Stone Defender, Repulsor
类型: npc
体型: 中型
生物类型: 构装生物
阵营: 无阵营
能力: {力量: 19, 敏捷: 10, 体质: 17, 智力: 3, 感知: 10, 魅力: 1}
护甲等级: 16
生命值: 75 (10d8+30)
速度: 步行 30 尺
挑战等级: 4
特性:
- 名称: 魔法抗性 Magic Resistance
  类型: utility
  执行模式: gm-manual
  描述: 守卫者对抗法术及其他魔法效果的豁免具有优势。
- 名称: 异质天性 Unusual Nature
  类型: utility
  执行模式: gm-manual
  描述: 守卫者不需要呼吸、进食、饮水或睡眠。
动作:
- 名称: 多重攻击 Multiattack
  类型: utility
  激活: action
  执行模式: gm-manual
  描述: 守卫者先进行一次擒抱拳攻击，再进行一次推石拳攻击。两拳可以攻击不同目标。
- 名称: 擒抱拳 Grappling Fist
  类型: attack
  攻击类型: melee
  执行模式: native-with-gm
  命中: 6
  范围: 触及 5 尺
  目标: {数量: 1, 类型: any}
  伤害: [{公式: 2d8+4, 类型: bludgeoning}]
  内嵌效果:
  - 类型: 擒抱
    状态: [grappled]
    条件: 命中大型或更小的生物
    逃脱DC: 14
    描述: 目标陷入擒抱状态（逃脱 DC 14）。
  描述: 近战攻击：命中 +6，触及 5 尺，单一目标。命中：13（2d8 + 4）钝击伤害。若目标为大型或更小的生物，目标陷入擒抱状态（逃脱 DC 14）。
- 名称: 推石拳 Stone Shove
  类型: attack
  攻击类型: melee
  执行模式: native-with-gm
  命中: 6
  范围: 触及 5 尺
  目标: {数量: 1, 类型: any}
  伤害: [{公式: 2d8+4, 类型: bludgeoning}]
  描述: 近战攻击：命中 +6，触及 5 尺，单一目标。命中：13（2d8 + 4）钝击伤害。若目标为大型或更小的生物，可推开 10 尺。
反应:
- 名称: 攻击拦截 Intercept Attack
  类型: utility
  激活: reaction
  执行模式: native-with-gm
  范围: 5 尺
  目标: {数量: 1, 类型: creature, 特殊: 守卫者能看见的另一个被命中的生物}
  activation: {condition: 当另一个距离守卫者5尺内的生物被一次攻击命中时}
  描述: 使该生物对这次攻击的 AC 获得 +5 加值。
---`;

const ENHANCED_WORLD: WorldModuleSnapshot = {
  multiattack: { active: true, version: '0.1.2' },
  midiQol: { active: true, version: '14.7.2+local.1' },
  dae: { active: true, version: '14.0.0' },
  customConditions: { active: true, version: '0.3.0' },
  spellResolver: { active: true, version: '0.5.0' },
};

const NATIVE_WORLD: WorldModuleSnapshot = {
  multiattack: { active: false },
  midiQol: { active: false },
  dae: { active: false },
  customConditions: { active: false },
  spellResolver: { active: false },
};

async function generateDefender() {
  const response = await convertFinalActorSource(buildForgeActorRequest({
    content: DEFENDER_SOURCE,
    displayName: 'Repulsor',
    requestId: 'compat-repulsor',
    fvttVersion: '14.371',
    systemVersion: '6.1.2',
  }));
  if (!('result' in response) || !('artifact' in response.result) || !response.result.artifact) {
    throw new Error(JSON.stringify(response));
  }
  return response.result.artifact as Record<string, any>;
}

describe('Forge module compatibility & capability manifest', () => {
  test('reads active module snapshot safely from game.modules and handles missing globals', () => {
    expect(readWorldModuleSnapshot(undefined)).toBeUndefined();
    const map = new Map([
      ['fvtt-multiattack', { active: true, version: '0.1.2' }],
      ['midi-qol', { active: true, version: '14.7.2+local.1' }],
      ['fvtt-custom-conditions', { active: false, version: '0.2.0' }],
    ]);
    expect(readWorldModuleSnapshot({ modules: map })).toEqual({
      multiattack: { active: true, version: '0.1.2' },
      midiQol: { active: true, version: '14.7.2+local.1' },
      dae: { active: false },
      customConditions: { active: false, version: '0.2.0' },
      spellResolver: { active: false },
      triggerEngine: { active: false },
      bossReminders: { active: false },
    });
  });

  test('classifies enhanced-world module linkage vs native-world fallback cleanly on a generated creature', async () => {
    const actor = await generateDefender();
    const enhanced = inspectActorModuleCompatibility(actor, ENHANCED_WORLD);
    expect(enhanced.environment).toBe('world');
    expect(enhanced.warnings).toEqual([]);
    const byName = (report: typeof enhanced, name: string) => report.entries.find(entry => entry.itemName.includes(name))!;

    expect(byName(enhanced, '魔法抗性')).toMatchObject({ status: 'module', automationSummary: '已检测到 Midi-QOL 和魔抗英文名，取优需实测' });
    expect(byName(enhanced, '异质天性')).toMatchObject({ status: 'reference' });
    expect(byName(enhanced, '多重攻击')).toMatchObject({ status: 'module', automationSummary: '已检测到 Multiattack，组合与顺序待核对' });
    expect(byName(enhanced, '擒抱拳').status).toBe('semi');
    expect(byName(enhanced, '擒抱拳').automationSummary).toContain('受擒 Grappled（逃脱 DC 14）');
    expect(byName(enhanced, '擒抱拳').automationSummary).toContain('已配置手动模板，需核对 Midi 应用方式');
    expect(byName(enhanced, '攻击拦截')).toMatchObject({ status: 'semi' });

    const nativeReport = inspectActorModuleCompatibility(actor, NATIVE_WORLD);
    expect(nativeReport.warnings).toEqual([]);
    expect(byName(nativeReport, '魔法抗性').status).toBe('reference');
    expect(byName(nativeReport, '多重攻击').status).toBe('semi');

    const html = renderActorStatblock(actor, { modules: ENHANCED_WORLD });
    const doc = new JSDOM(html).window.document;
    const manifest = doc.querySelector('[data-capability-manifest]');
    expect(manifest).not.toBeNull();
    expect(manifest!.textContent).toContain('Multiattack 0.1.2');
    expect(manifest!.textContent).toContain('Midi-QOL 14.7.2+local.1');
    expect(manifest!.textContent).toContain('具备联动条件');
    expect(doc.querySelector('.forge-review-attention')).toBeNull();
  });

  test('flags duplicate Magic Resistance automation when Midi-QOL is active', () => {
    const actor = {
      name: 'Duplicate Test',
      items: [{
        type: 'feat',
        name: '魔法抗性 Magic Resistance',
        system: { description: { value: '<p>对抗法术豁免具有优势。</p>' }, activities: {} },
        effects: [{ _id: 'dup1', changes: [{ key: 'flags.midi-qol.magicResistance.all', mode: 2, value: '1' }] }],
      }],
    };
    const report = inspectActorModuleCompatibility(actor, ENHANCED_WORLD);
    expect(report.counts.check).toBe(1);
    expect(report.warnings[0]).toContain('检测到重复自动化');
    const doc = new JSDOM(renderActorStatblock(actor, { modules: ENHANCED_WORLD })).window.document;
    expect(doc.querySelector('.forge-review-attention')?.textContent).toContain('检测到重复自动化');

    const v14Actor = {
      name: 'Duplicate V14 Test',
      items: [{
        type: 'feat',
        name: '魔法抗性 Magic Resistance',
        system: { description: { value: '<p>对抗法术豁免具有优势。</p>' }, activities: {} },
        effects: [{
          _id: 'dup-v14',
          type: 'base',
          system: { changes: [{ key: 'flags.midi-qol.magicResistance.all', type: 'add', phase: 'initial', value: '1' }] },
        }],
      }],
    };
    const v14Report = inspectActorModuleCompatibility(v14Actor, ENHANCED_WORLD);
    expect(v14Report.counts.check).toBe(1);
    expect(v14Report.warnings[0]).toContain('检测到重复自动化');

    // Medium #11: Spell Resistance / 法术抗性 must NOT be treated as Magic Resistance;
    // pure-Chinese 魔法抗性 without English "Magic Resistance" warns GM under Midi-QOL.
    const spellResActor = {
      name: 'Archmage',
      items: [
        { type: 'feat', name: '法术抗性 Spell Resistance', system: { description: { value: '<p>对法术造成的伤害具有抗性。</p>' }, activities: {} }, effects: [] },
        { type: 'feat', name: '魔法抗性', system: { description: { value: '<p>对抗法术豁免具有优势。</p>' }, activities: {} }, effects: [] },
      ],
    };
    const srReport = inspectActorModuleCompatibility(spellResActor, ENHANCED_WORLD);
    expect(srReport.entries[0]!.status).toBe('reference');
    expect(srReport.entries[1]!.status).toBe('check');
    expect(srReport.warnings.join(' ')).toContain('缺少英文名 Magic Resistance');
  });

  test('reports Spell Resolver and Custom Conditions availability accurately', () => {
    const caster = {
      name: 'Status Caster',
      flags: {
        'fvtt-json-generator-spell-resolver': {
          spellManifest: { spellcastingGroups: [{ spellRefs: [{ name: 'Fireball' }, { name: 'Shield' }] }] },
        },
      },
      items: [
        {
          type: 'feat',
          name: '施法 Spellcasting',
          system: { identifier: 'spellcasting', description: { value: '<p>施放火球术与护盾术。</p>' }, activities: {} },
          effects: [],
        },
        {
          type: 'feat',
          name: '震荡波 Shockwave',
          system: {
            description: { value: '<p>目标陷入晕眩。</p>' },
            activities: {
              s1: { type: 'save', activation: { type: 'action' }, save: { ability: ['con'], dc: { formula: '14' } }, effects: [{ _id: 'e1' }] },
            },
          },
          effects: [{ _id: 'e1', name: '晕眩 Dazed', statuses: ['dazed'], duration: { rounds: 1 } }],
        },
      ],
    };

    const withModules = inspectActorModuleCompatibility(caster, ENHANCED_WORLD);
    expect(withModules.warnings).toEqual([]);
    expect(withModules.entries[0]).toMatchObject({ status: 'module', automationSummary: 'Spell Resolver 法术关联（2 项法术待绑定）' });
    expect(withModules.entries[1]!.automationSummary).toContain('Custom Conditions（dazed）');
    expect(withModules.entries[1]!.automationSummary).toContain('已检测到 DAE，持续时间待核对');

    const withoutModules = inspectActorModuleCompatibility(caster, NATIVE_WORLD);
    expect(withoutModules.counts.check).toBe(2);
    expect(withoutModules.warnings.join(' ')).toContain('未启用 Spell Resolver');
    expect(withoutModules.warnings.join(' ')).toContain('未启用 Custom Conditions');
  });
});
