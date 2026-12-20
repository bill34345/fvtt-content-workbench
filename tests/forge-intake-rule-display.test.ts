import { describe, expect, test } from 'bun:test';
import { renderMonsterIntakeMarkdown } from '@fvtt-json-generator/intake-ai/renderer';
import { verifyMonsterIntake } from '@fvtt-json-generator/intake-ai/verifier';
import { convertMarkdownContentToJson } from '@fvtt-json-generator/workflows';
import { hashSource } from '@fvtt-json-generator/forge-gateway-protocol';
import { buildRatWarlockIr, RAT_WARLOCK_SOURCE } from '../src/core/intake/__tests__/fixtures/rat-warlock';
import { buildValidLurkerIr, LURKER_SOURCE } from '../src/core/intake/__tests__/fixtures/lurker';

async function sample(description = '始终没有足迹。效果：泥泞地面除外。') {
  const ir = buildValidLurkerIr();
  ir.claims = [];
  ir.coverage = [];
  const manual = { activityType: 'utility' as const, executionMode: 'gm-manual' as const };
  ir.creature.traits = [
    { ...manual, name: '潜踪', englishName: 'Quiet Passage', description },
    { ...manual, name: '蓄势', englishName: 'Gathering', description: '下次移动前可以收起羽翼。', uses: { max: 1, period: 'day' } },
    { ...manual, name: '绊索', englishName: 'Snare', description: '目标陷入倒地状态。', appliedConditions: [{ statuses: ['prone'] }] },
  ];
  ir.creature.actions = [
    { ...manual, name: '低语', englishName: 'Whisper', description: '发出低语。' },
  ];
  ir.creature.bonusActions = [];
  const source = LURKER_SOURCE.split('特质Traits')[0] + '特质Traits\n' + ir.creature.traits.map(t => t.name + '。' + t.description).join('\n')
    + '\n动作Actions\n' + ir.creature.actions.map(a => a.name + '。' + a.description).join('\n');
  ir.source = { sha256: hashSource(source), length: source.length };
  const markdown = renderMonsterIntakeMarkdown(ir);
  const result = await convertMarkdownContentToJson({ content: markdown, fvttVersion: '14', effectProfile: 'core', translationService: null });
  const actor = result.rawJson as any;
  const report = () => verifyMonsterIntake(source, ir, markdown, actor).findings.map(f => f.code);
  return { actor, report };
}

describe('Intake rule display is independent of chat card duplication', () => {
  test('a text-only passive needs the complete visible rule and ledger, not an empty button', async () => {
    const { actor, report } = await sample();
    const trait = actor.items[0];
    expect(trait.system.activities).toEqual({});
    expect(report()).toEqual([]);
    expect(trait.system.description.value).toBe('<p>始终没有足迹。</p><p><strong>效果：</strong>泥泞地面除外。</p>');
    const whole = trait.system.description.value;
    trait.system.description.value = '<p>始终没有足迹。</p>';
    expect(report()).toContain('ACTOR_MANUAL_RULE_LOSS');
    trait.system.description.value = whole;
    trait.flags.fvttJsonGenerator.manualRule.sourceText = '伪造来源';
    expect(report()).toContain('ACTOR_MANUAL_RULE_LOSS');
  });

  test('adjacent English labels allow layout, not edits to the original words', async () => {
    const { actor, report } = await sample('Through a gap.Hit: the lock opens.');
    expect(actor.items[0].system.description.value).toContain('<strong>Hit:</strong>');
    expect(report()).toEqual([]);
    actor.items[0].system.description.value = '<p>Through agap.</p><p><strong>Hit:</strong> the lock opens.</p>';
    expect(report()).toContain('ACTOR_MANUAL_RULE_LOSS');
  });

  test('legacy non-executing utility remains readable, but rolls and resource consumption never qualify', async () => {
    const { actor, report } = await sample();
    const trait = actor.items[0];
    const operation = structuredClone(Object.values<any>(actor.items[3].system.activities)[0]);
    operation.activation = { type: '', value: null, override: false, condition: '' };
    operation.description = { chatFlavor: trait.system.description.value };
    trait.system.activities = { [operation._id]: operation };
    expect(report()).toEqual([]);
    operation.roll = { formula: '1d20' };
    expect(report()).toContain('ACTOR_MANUAL_RULE_EXECUTION_DRIFT');
    delete operation.roll;
    operation.consumption = { targets: [{ type: 'itemUses', target: '', value: '1' }] };
    expect(report()).toContain('ACTOR_MANUAL_RULE_EXECUTION_DRIFT');
  });

  test('mixed spell grants require their own original manual remainder even without a Forge preamble', async () => {
    const ir = buildRatWarlockIr();
    const group = ir.creature.spellcasting![0]!;
    group.manualGrants = structuredClone(group.usageGroups[0]!.evidence);
    group.usageGroups = group.usageGroups.slice(1);
    const markdown = renderMonsterIntakeMarkdown(ir);
    const result = await convertMarkdownContentToJson({ content: markdown, fvttVersion: '14', effectProfile: 'core', translationService: null });
    const actor = result.rawJson as any;
    const report = () => verifyMonsterIntake(RAT_WARLOCK_SOURCE, ir, markdown, actor).findings.map(f => f.code);
    const feature = actor.items.find((entry: any) => entry.name.includes(group.featureName));
    expect(report()).toEqual([]);
    feature.system.description.value = '<p>' + group.description + '</p>';
    for (const activity of Object.values<any>(feature.system.activities)) activity.description.chatFlavor = '';
    expect(report()).toEqual([]);
    feature.flags.fvttJsonGenerator.manualRule.manualRemainder = '伪造条目';
    expect(report()).toContain('SPELL_FEATURE_LINK_IDENTITY_MISMATCH');
  });

  for (const [index, kind] of [[1, 'limited trait'], [2, 'condition template'], [3, 'action']] as const) {
    test(kind + ' still requires its own manual operation', async () => {
      const { actor, report } = await sample();
      expect(report()).toEqual([]);
      const item = actor.items[index];
      expect(Object.values(item.system.activities)).toHaveLength(1);
      item.system.activities = {};
      expect(report()).toContain('ACTOR_MANUAL_RULE_EXECUTION_DRIFT');
    });
  }
});
