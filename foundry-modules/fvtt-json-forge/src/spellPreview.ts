import type { SpellArtifact } from '@fvtt-json-generator/forge-browser-runtime/spell';
import { escapeHtml, renderForgeCardHeading } from './itemPreview';

const schools = { abj: '防护', con: '咒法', div: '预言', enc: '惑控', evo: '塑能', ill: '幻术', nec: '死灵', trs: '变化' };
const castingTimes: Record<string, string> = { action: '动作', bonus: '附赠动作', reaction: '反应', minute: '分钟', hour: '小时', special: 'GM 手动' };
const durations = { inst: '瞬间', round: '轮', minute: '分钟', hour: '小时', day: '天', disp: '直到被解除', dstr: '直到被摧毁', perm: '永久', spec: '见法术说明' };
const ranges = { self: '自身', touch: '触碰', ft: '尺', mi: '英里', spec: '见法术说明', any: '不限距离' };
const targets = { self: '自身', creature: '生物', willing: '自愿生物', ally: '盟友', enemy: '敌人', object: '物件', creatureOrObject: '生物或物件', space: '空间', any: '任意目标' };
const areas = { cone: '锥形', cube: '立方体', cylinder: '圆柱', line: '线形', radius: '半径', sphere: '球形' };
const abilities: Record<string, string> = { str: '力量', dex: '敏捷', con: '体质', int: '智力', wis: '感知', cha: '魅力' };
const damageTypes: Record<string, string> = { acid: '强酸', bludgeoning: '钝击', cold: '寒冷', fire: '火焰', force: '力场', lightning: '闪电', necrotic: '黯蚀', piercing: '穿刺', poison: '毒素', psychic: '心灵', radiant: '光耀', slashing: '挥砍', thunder: '雷鸣' };
const components = { vocal: '言语', somatic: '姿势', material: '材料' };
const saves: Record<string, string> = { half: '成功时伤害减半', none: '成功时不受伤害', full: '成功时仍承受全部伤害' };

type Activity = SpellArtifact['item']['system']['activities'][string];
type Roll = Extract<Activity, { type: 'heal' }>['healing'];

export function renderForgeSpellPreview(artifact: SpellArtifact, original?: string): string {
  const { item, source } = artifact;
  const { activation, duration, target, range, materials, properties, level, school, activities } = item.system;
  const area = target.template;
  const durationText = [properties.includes('concentration') ? '专注' : '', duration.value, durations[duration.units]].filter(Boolean).join(' ');
  const componentText = Object.entries(components).filter(([key]) => properties.some(value => value === key)).map(([, value]) => value).join('、');
  const materialsText = [materials.value, materials.cost ? `${materials.cost} 金币` : '', materials.consumed ? '施法时消耗' : ''].filter(Boolean).join('，');
  const { type, count, special } = target.affects;
  const stats = [
    ['施法时间', activationText(activation)],
    ['射程', [range.value, ranges[range.units]].filter(Boolean).join(' ')],
    ['持续时间', durationText],
    ['成分', [componentText, materialsText].filter(Boolean).join(' · ')],
    ['目标', [count ? `${count} 个${targets[type]}` : targets[type], special].filter(Boolean).join(' · ')],
    ...(area ? [['范围', [`${area.size} 尺${areas[area.type]}`, area.width ? `宽 ${area.width} 尺` : '', area.height ? `高 ${area.height} 尺` : ''].filter(Boolean).join(' · ')]] : []),
  ];
  const identity = `${level === 0 ? '戏法' : `${level} 环`} · ${schools[school]}${properties.includes('ritual') ? ' · 仪式' : ''}`;
  const rules = item.system.description.value;
  const gmStart = source.gm ? rules.lastIndexOf('<h3>GM 裁定</h3>') : -1;
  const entries = Object.values(activities);
  return `<article class="forge-document-sheet">
    ${renderForgeCardHeading(item.name, identity)}
    <div class="forge-document-body">
      ${entries.length === 1 ? reviewFindings(entries[0]!, original || source.description) : ''}
      <dl class="forge-spell-facts">${stats.filter(([, value]) => value).map(([label, value]) => `<div><dt>${escapeHtml(label!)}</dt><dd>${escapeHtml(value!)}</dd></div>`).join('')}</dl>
      ${entries.map(activity => activityPreview(activity, level)).join('')}
      <div class="forge-document-rules">${gmStart === -1 ? rules : rules.slice(0, gmStart)}</div>
      ${gmStart === -1 ? '' : `<aside class="forge-spell-gm">${rules.slice(gmStart)}</aside>`}
    </div>
  </article>`;
}

function activationText({ type, value, condition }: { type: string; value: number | null; condition: string }): string {
  const isAction = type === 'action' || type === 'bonus';
  return [value ?? (isAction ? 1 : ''), isAction ? '个' + castingTimes[type] : castingTimes[type], condition].filter(Boolean).join(' ');
}

function activityPreview(activity: Activity, level: number): string {
  const mechanics: string[] = [];
  if (activity.activation.type) mechanics.push(activationText(activity.activation));
  if (activity.type === 'save') {
    const dc = activity.save.dc;
    mechanics.push(activity.save.ability.map(key => abilities[key]).join('或') + '豁免 · ' + (dc.formula ? 'DC ' + dc.formula : '施法者法术豁免 DC'));
    if (activity.damage.parts.length) mechanics.push(saves[activity.damage.onSave]!);
  }
  if (activity.type === 'attack') mechanics.push(activity.attack.type.value === 'melee' ? '近战法术攻击' : '远程法术攻击');
  if (activity.type === 'utility') mechanics.push('效果由 GM 裁定');
  mechanics.push(activity.consumption.spellSlot ? '消耗法术位' : '不消耗法术位');
  const rolls = activity.damage?.parts ?? (activity.healing ? [activity.healing] : []);
  return `${activity.name ? `<h4>后续 · ${escapeHtml(activity.name)}</h4>` : ''}
    <ul class="forge-spell-mechanics" aria-label="法术效果">
      ${mechanics.map(value => `<li>${escapeHtml(value)}</li>`).join('')}
      ${rolls.map(roll => {
        const type = roll.types[0]!;
        const label = type === 'temphp' ? '临时生命值' : type === 'healing' ? '治疗' : damageTypes[type] + '伤害';
        return `<li><strong>${escapeHtml(rollText(roll))}</strong> ${escapeHtml(label)}${escapeHtml(growthText(roll, level))}</li>`;
      }).join('')}
    </ul>`;
}

function rollText(roll: Roll, steps = 0): string {
  const base = `${roll.number + steps * roll.scaling.number}d${roll.denomination}`;
  if (roll.bonus === '@mod') return base + ' + 施法属性调整值';
  return roll.bonus ? `${base} ${Number(roll.bonus) > 0 ? '+' : '−'} ${Math.abs(Number(roll.bonus))}` : base;
}

function growthText(roll: Roll, level: number): string {
  if (!roll.scaling.mode || !roll.scaling.number || level === 9) return '';
  if (level === 0) return ' · ' + [5, 11, 17].map((tier, i) => `${tier} 级 ${rollText(roll, i + 1)}`).join(' · ');
  return ` · 每升 1 环 +${roll.scaling.number}d${roll.denomination} · ${level + 1} 环 ${rollText(roll, 1)}`;
}

// Only compare unambiguous, single-activity statements. These links never change the spell.
function reviewFindings(activity: Activity, text: string): string {
  const findings: string[] = [];
  const rolls = activity.damage?.parts ?? (activity.healing ? [activity.healing] : []);
  const growth = [...text.matchAll(/(?:伤害|治疗量|治疗效果|damage|healing)\s*(?:各?增加|提高|increases? by)\s*(\d+d\d+)(?![\d\s]*[+−-])/giu)];
  if (rolls.length === 1 && growth.length === 1) {
    const roll = rolls[0]!;
    const actual = roll.scaling.mode ? `${roll.scaling.number}d${roll.denomination}` : '没有配置成长';
    if (actual !== growth[0]![1]!.toLowerCase()) findings.push(
      `<li>原文“${escapeHtml(growth[0]![0])}” · 卡片 ${escapeHtml(actual)} <button type="button" data-spell-finding="scaling">核对成长</button></li>`,
    );
  }
  if (activity.type === 'save' && rolls.length) {
    const success = [...text.matchAll(/(?:豁免)?成功(?:则|时|[：:])?\s*(伤害减半|受到一半(?:的)?伤害|不受伤害|受到全部伤害)/gu)];
    if (success.length === 1) {
      const expected = success[0]![1] === '不受伤害' ? 'none' : success[0]![1] === '受到全部伤害' ? 'full' : 'half';
      if (activity.damage.onSave !== expected) findings.push(
        `<li>原文“${escapeHtml(success[0]![0])}” · 卡片${escapeHtml(saves[activity.damage.onSave]!)} <button type="button" data-spell-finding="onSave">核对豁免</button></li>`,
      );
    }
  }
  return findings.length ? `<aside class="forge-spell-gm"><h3>差异待核对</h3><ul>${findings.join('')}</ul></aside>` : '';
}
