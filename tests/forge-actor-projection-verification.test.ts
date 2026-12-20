import { describe, expect, test } from 'bun:test';
import { buildBrowserActorVerificationSummary } from '../packages/forge-browser-runtime/src/actorVerification';
import { ParserFactory } from '@fvtt-json-generator/parser/router';
import { ActorGenerator } from '@fvtt-json-generator/generation/actor';
import { adaptParsedActorToCanonical } from '@fvtt-json-generator/generation/adapters';
import { verifyGeneratedDocument } from '@fvtt-json-generator/generation/verification';
import { buildActorVerificationSummaryFromValues } from '@fvtt-json-generator/workflows/actor-verification';

const source = `---
名称: 岩岸守望者 Shore Sentinel
类型: npc
体型: 中型
生物类型: 构装生物
护甲等级: 12
生命值: 30
能力: {力量: 12, 敏捷: 12, 体质: 12, 智力: 12, 感知: 12, 魅力: 12}
挑战等级: 1
动作:
- 名称: 石钩 Hook
  类型: attack
  攻击类型: melee
  执行模式: native-with-gm
  命中: 5
  范围: 触及 10 尺
  目标: {数量: 1, 类型: any}
  伤害: [{公式: 2d6+3, 类型: slashing}, {公式: 1d4, 类型: cold}]
  描述: 近战攻击，命中 +5，触及 10 尺。命中造成挥砍和寒冷伤害。
- 名称: 碎冰声 Shatter
  类型: save
  充能: 5-6
  DC: 13
  DC来源: literal
  属性: 体质
  伤害: [{公式: 2d6, 类型: cold}]
  描述: 目标进行 DC 13 体质豁免。
反应:
- 名称: 预警 Warn
  类型: utility
  激活: reaction
  执行模式: native-with-gm
  目标: {数量: 2, 类型: creature}
  activation: {condition: 当听见爆响时}
  描述: 当听见爆响时，提醒两个生物。
特性:
- 名称: 石心 Stone Heart
  类型: utility
  执行模式: gm-manual
  描述: 它不需要呼吸。
---`;

function setup() {
  const parsed = new ParserFactory().parse(source);
  const canonical = adaptParsedActorToCanonical(parsed);
  const output = new ActorGenerator({fvttVersion:'14', effectProfile:'core'}).generate(parsed);
  const item = (section:string, index:number) => output.items.find((row:any) =>
    (row.flags?.fvttJsonGenerator?.manualRule?.logicalPath ?? Object.values<any>(row.system.activities)[0]?.flags?.fvttJsonGenerator?.sourceLogicalPath)
      ?.startsWith(`structuredActions/${section}/${index}/`));
  const activity = (section:string,index:number) => Object.values<any>(item(section,index).system.activities)[0];
  const verify = () => verifyGeneratedDocument({canonical,output,target:'14',effectProfile:'core'});
  return {output, verify, passive:item('特性',0), attack:activity('动作',0), save:activity('动作',1), reaction:activity('反应',0)};
}

describe('V14 Actor structured source and projected activities', () => {
  test('reports lost target count, changed target type, entire body in a trigger and stray skill in both reports', () => {
    const { output, attack, reaction, verify } = setup();
    output.system.skills.value = [];
    attack.target.affects.count = '';
    attack.activation.condition = attack.flags.fvttJsonGenerator.sourceOperation.sourceText;
    reaction.target.affects.type = 'any';
    const result = verify();
    expect(result.status).toBe('failed');
    const summary = buildActorVerificationSummaryFromValues({source, actor:output});
    for (const code of ['GEN_ACTOR_TARGET_COUNT_MISMATCH', 'GEN_ACTOR_TARGET_TYPE_MISMATCH', 'GEN_ACTOR_TRIGGER_BODY', 'GEN_ACTOR_INVALID_SKILL']) {
      expect(result.diagnostics.map(d => d.code)).toContain(code);
      expect(summary.sourceIntegrityErrors.some(message => message.includes(code))).toBe(true);
    }
  });

  test('validates literal attacks, every damage part, saves and recharge against their own source action', () => {
    const { attack, save, verify } = setup();
    attack.attack.bonus = '6';
    attack.damage.parts.pop();
    save.save.dc.formula = '19';
    save.save.ability = ['wis'];
    save.consumption.targets = [];
    expect(verify().diagnostics.map(d => d.code)).toEqual(expect.arrayContaining([
      'GEN_ACTOR_ATTACK_BONUS_MISMATCH', 'GEN_ACTOR_DAMAGE_MISMATCH', 'GEN_ACTOR_SAVE_DC_MISMATCH',
      'GEN_ACTOR_SAVE_ABILITY_MISMATCH', 'GEN_ACTOR_RECHARGE_MISMATCH',
    ]));
  });

  test('preserves party choice of target and checks explicit reaction triggers', () => {
    const { attack, reaction, verify } = setup();
    attack.target.affects.type = 'creature';
    reaction.activation.condition = '';
    expect(verify().diagnostics.map(d => d.code)).toEqual(expect.arrayContaining([
      'GEN_ACTOR_TARGET_TYPE_MISMATCH','GEN_ACTOR_TRIGGER_MISMATCH',
    ]));
  });

  test('validates primary timing, range, and literal attack bonuses independently of field presence', () => {
    const { attack, reaction, verify } = setup();
    reaction.activation.type = 'action';
    attack.range.value = '30';
    attack.attack.flat = false;
    const codes = verify().diagnostics.map(d=>d.code);
    expect(codes).toContain('GEN_ACTOR_ACTIVATION_MISMATCH');
    expect(codes).toContain('GEN_ACTOR_RANGE_MISMATCH');
    expect(codes).toContain('GEN_ACTOR_ATTACK_BONUS_MISMATCH');
  });

  test('distinguishes absent source metadata from lost source data and preserves world skill keys', () => {
    const { output, attack, save, passive, verify } = setup();
    expect(output.system.skills).not.toHaveProperty('value');
    output.system.skills.nav = {ability:'wis', value:0};
    attack.target.affects.count = 1;
    attack.activation.condition = '';
    delete save.target;
    const before = structuredClone(output);
    expect(verify().diagnostics.filter(d=>d.severity==='error')).toEqual([]);
    expect(output).toEqual(before);
    passive.system.activities = {};
    passive.system.description.value = '';
    expect(verify().diagnostics.some(d=>d.code==='GEN_MECHANIC_NOT_PROJECTED' && d.path.includes('特性'))).toBe(true);
  });

  test('native activity timing is visible in both reports, without promoting a follow-up to the main action', () => {
    const { output, attack, passive } = setup();
    const owner = output.items.find((i:any) => Object.values(i.system.activities).includes(attack));
    delete owner.system.activation;
    const followUp = { type:'save', activation:{type:'special'}, flags:{fvttJsonGenerator:{sourceOperation:{relationship:'follow-up'}}} };
    owner.system.activities = {followUp, ...owner.system.activities};
    const summaries = () => [
      buildActorVerificationSummaryFromValues({source, actor:output}),
      buildBrowserActorVerificationSummary(source,output),
    ];
    for (const summary of summaries()) {
      expect(summary.items.find(i=>i.name===owner.name)?.activation).toBe('action');
      expect(summary.items.find(i=>i.name===passive.name)?.activation).toBe('');
    }
    owner.system.activities = {followUp};
    for (const summary of summaries()) expect(summary.items.find(i=>i.name===owner.name)?.activation).toBe('');
  });

  test('zero-activity trait preserves source description, while a missing active reaction fails', () => {
    const { output, passive, attack, reaction, verify } = setup();
    expect(passive.system.activities).toEqual({});
    expect(attack.target.affects.count).toBeDefined();
    expect(attack.activation.condition).toBe('');
    expect(verify().diagnostics.filter(d=>d.severity==='error')).toEqual([]);
    const reactionItem = output.items.find((i:any)=>Object.values(i.system.activities).includes(reaction));
    reactionItem.system.activities = {};
    expect(verify().diagnostics.some(d=>d.code==='GEN_MECHANIC_NOT_PROJECTED' && d.path.includes('反应'))).toBe(true);
  });
});

test.each(['resource','explicit-save','gm-save'])('recharge validation ignores a leading %s helper but checks the primary cost', kind => {
  const { output, save, verify } = setup();
  const item = output.items.find((i: any) => Object.values(i.system.activities).includes(save));
  const child = structuredClone(save);
  child._id = 'ChildAux12345678';
  const flags = child.flags.fvttJsonGenerator;
  if (kind === 'resource') flags.sourceResourceRole = 'follow-up';
  else flags.sourceLogicalPath += '/' + kind;
  child.consumption.targets = [];
  item.system.activities = { [child._id]:child, ...item.system.activities };
  const codes = () => verify().diagnostics.map(d => d.code);
  expect(codes()).not.toContain('GEN_ACTOR_RECHARGE_MISMATCH');
  save.consumption.targets = [];
  expect(codes()).toContain('GEN_ACTOR_RECHARGE_MISMATCH');
});
