import type { GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { nativeLifecycleStatusLabel } from '@fvtt-json-generator/contracts/status-lifecycle';
import { abilityLabels, activityCosts, damageLabels, escapeHtml, saveOutcome, templateSummary } from './itemPreview';

type Facts = Record<string, string>;
type Member = { id: string; kind: 'activity' | 'effect'; title: string; facts: Facts };
type Inventory = { basics: Facts; pool: string; members: Member[] };

const types: Facts = {
  save: '豁免', attack: '攻击', damage: '伤害', heal: '治疗', utility: '通用', cast: '施法', summon: '召唤', forward: '联动',
  check: '检定', enchant: '附魔', transform: '变形', equipment: '装备', weapon: '武器', consumable: '消耗品',
  ring: '戒指', staff: '法杖', wand: '魔杖', rod: '权杖', wondrous: '奇物', shield: '盾牌', cloak: '披风', boots: '靴子',
  amulet: '护符', gloves: '手套', clothing: '服装', trinket: '饰品', potion: '药水', scroll: '卷轴', armor: '护甲',
};
const units: Facts = {
  round: '轮', rounds: '轮', minute: '分钟', hour: '小时', day: '天', seconds: '秒', inst: '瞬间',
  ft: '尺', mi: '英里', self: '自身', touch: '触碰', spec: '特殊', lb: '磅', kg: '千克', gp: '金币', sp: '银币', cp: '铜币',
};
const rarity: Facts = { common: '普通', uncommon: '非普通', rare: '珍稀', veryRare: '极珍稀', legendary: '传说', artifact: '神器' };
const recoveries: Facts = { dawn: '黎明', dusk: '黄昏', day: '每日', sr: '短休', lr: '长休', recharge: '充能', turn: '每回合' };
const activation: Facts = { action: '动作', bonus: '附赠动作', reaction: '反应', special: '特殊', minute: '分钟', hour: '小时' };
const targets: Facts = { creature: '生物', creatureOrObject: '生物或物件', object: '物件', self: '自身', space: '空间', ally: '盟友', enemy: '敌人' };
const effectKeys: Facts = {
  'system.attributes.ac.bonus': '护甲等级', 'system.rolls.ability.save.bonus': '全部豁免',
  'system.bonuses.abilities.save': '全部豁免', 'system.traits.dr.value': '伤害抗性',
  'system.attributes.movement.speeds.walk': '步行速度', 'system.attributes.movement.speeds.fly': '飞行速度',
};
const changeModes: Facts = { add: '增加', multiply: '乘以', override: '设为', upgrade: '提高至', downgrade: '降低至', custom: '自定义' };

export function renderGearInventory(source: GearRecord, options: { editable: boolean }): string {
  const { basics, pool, members } = inventory(source);
  const groups = (['activity', 'effect'] as const).map(kind => {
    const label = kind === 'activity' ? '活动' : '效果';
    const rows = members.filter(entry => entry.kind === kind);
    return `<h4>${label} · ${rows.length}</h4>${rows.length
      ? rows.map(entry => renderMember(entry, options.editable)).join('')
      : `<p class="forge-gear-hint">暂无${label}</p>`}`;
  });
  return `<section class="forge-gear-preview">${renderFacts({ ...basics, 共用次数: pool })}${groups.join('')}</section>`;
}

export function renderGearDiff(before: GearRecord | undefined, after: GearRecord, options: { asCopy: boolean }): string {
  const next = inventory(after);
  const previous = before && inventory(before, next);
  const old = new Map(previous?.members.map(entry => [entry.kind + ':' + entry.id, entry]));
  const heading = options.asCopy ? '另存为新物品 · 原物品不变' : previous ? '应用到原物品' : '创建新物品';
  let kept = 0;
  const changes = next.members.map(entry => {
    const key = entry.kind + ':' + entry.id;
    const current = old.get(key);
    old.delete(key);
    if (current && !changedFields(entry.facts, current.facts).length) { kept++; return ''; }
    return renderMember(entry, false, current ?? null);
  });
  for (const entry of old.values()) {
    changes.push(`<p class="forge-review-attention">预览缺少原有${entry.kind === 'activity' ? '活动' : '效果'}「${escapeHtml(entry.title)}」，请先核对。</p>`);
  }
  const pool: Facts = previous?.pool === next.pool ? { 共用次数保持: next.pool } : { 共用次数: next.pool };
  const facts = renderFacts(next.basics, previous?.basics) + renderFacts(pool,
    previous && previous.pool !== next.pool ? { 共用次数: previous.pool } : undefined);
  const unchanged = kept ? `<p class="forge-gear-hint">另有 ${kept} 项活动或效果的显示配置保持不变。</p>` : '';
  const title = previous?.basics.名称 === next.basics.名称 ? `<strong>${escapeHtml(next.basics.名称!)}</strong>` : '';
  return `<section class="forge-gear-preview"><h3>${heading}</h3>${title}
    ${facts}${changes.join('')}${unchanged}
    <p class="forge-gear-hint">保存会写入这里列出的原生配置。仅写在说明里的条件和例外不会自动执行，需由 GM 裁定。</p></section>`;
}

function inventory(source: GearRecord, current?: Inventory): Inventory {
  const system = source.system ?? {};
  const activities = Object.entries<GearRecord>(system.activities ?? {}).filter(([, entry]) => entry);
  const effects: GearRecord[] = Array.isArray(source.effects) ? source.effects.filter(Boolean) : [];
  const names = new Map(activities.map(([id, entry]) => [id, text(entry.name) || label(types, entry.type) || '未命名活动']));
  const effectNames = new Map(effects.map(entry => [entry._id, text(entry.name) || '未命名效果']));
  // A rename changes the target, not every activity referring to its ID.
  for (const member of current?.members ?? []) {
    const lookup = member.kind === 'activity' ? names : effectNames;
    if (lookup.has(member.id)) lookup.set(member.id, member.title);
  }
  const attunement = system.attunement;
  const basics = {
    名称: text(source.name) || '未命名物品', 类型: label(types, system.type?.value || source.type),
    稀有度: labels(rarity, system.rarities ?? system.rarity),
    同调: attunement === 'required' || attunement === 1 ? '需同调' : attunement === 'optional' ? '可选同调' : attunement === 2 ? '已同调' : '无需同调',
    重量: quantity(system.weight), 价格: quantity(system.price), 图标: text(source.img),
    说明: plainText(system.description?.value),
  };
  const members: Member[] = activities.map(([id, entry]) => ({
    id, kind: 'activity', title: text(entry.name) || label(types, entry.type) || '未命名活动',
    facts: activityFacts(entry, system, names, effectNames),
  }));
  for (const effect of effects) {
    members.push({ id: text(effect._id), kind: 'effect', title: text(effect.name) || '未命名效果', facts: effectFacts(effect) });
  }
  return { basics, pool: poolSummary(system.uses) || '未设置', members };
}

function activityFacts(entry: GearRecord, system: GearRecord, names: Map<string, string>, effectNames: Map<string, string>): Facts {
  const { save, attack, damage, healing, target, duration, spell, consumption } = entry;
  const dc = save?.dc;
  const ability = labels(abilityLabels, save?.ability);
  const targetDc = dc?.formula || dc?.value || (dc?.calculation === 'spellcasting' ? '施法属性' : label(abilityLabels, dc?.calculation));
  const parts = Array.isArray(damage?.parts) ? damage.parts.map(roll) : [];
  const linked = Array.isArray(entry.effects) ? entry.effects.map((effect: GearRecord) => {
    const id = text(effect?._id ?? effect);
    const name = effectNames.get(id);
    return join([name ? `${name}（${id}）` : `未找到效果 ${id}`, entry.type === 'save' ? (effect?.onSave ? '豁免成功也生效' : '豁免失败时') : '']);
  }) : [];
  const costs = activityCosts(consumption);
  if (consumption?.spellSlot === true) costs.push('消耗法术位');
  else if (consumption?.spellSlot === false && spell) costs.push('不消耗法术位');
  const forward = entry.activity?.id;
  const count = target?.affects?.count;
  // Forward copies the target activation only when the target itself overrides it.
  const linkedTiming = entry.type === 'forward' && system.activities?.[forward]?.activation;
  const timing = linkedTiming?.override ? linkedTiming : entry.activation;
  const itemRange = entry.type !== 'cast' && (entry.range || attack) && !entry.range?.override && system.range;
  const range = itemRange || entry.range;
  const requiresMagic = entry.visibility?.requireMagic === true || entry.type === 'cast';
  const requiresAttunement = system.attunement === 'required' ? requiresMagic : entry.visibility?.requireAttunement;
  const inherited = (section: GearRecord | undefined) => entry.type === 'cast' && !section?.override;
  return {
    名称: text(entry.name), 类型: label(types, entry.type),
    使用条件: join([requiresMagic ? '需魔法可用' : '', requiresAttunement ? '需完成同调' : '']),
    激活: inherited(timing) ? '沿用法术' : join([linkedTiming?.override ? '沿用联动活动' : '',
      Number(timing?.value) > 1 ? text(timing.value) : '', label(activation, timing?.type), text(timing?.condition)]),
    射程: inherited(range) ? '沿用法术' : join([itemRange ? '沿用物品' : '', quantity(range),
      range?.long ? '远程 ' + quantity({ value: range.long, units: range.units }) : '',
      range?.reach ? '触及 ' + quantity({ value: range.reach, units: range.units }) : '', text(range?.special)]),
    目标: inherited(target) ? '沿用法术' : join([count ? count + ' 个' : '', label(targets, target?.affects?.type), text(target?.affects?.special)]),
    范围: inherited(target) ? '' : templateSummary(target),
    持续: inherited(duration) ? '沿用法术' : join([duration?.concentration ? '专注' : '', quantity(duration), text(duration?.special)]),
    攻击: attack ? join([label({ melee: '近战', ranged: '远程' }, attack.type?.value),
      attack.flat ? '固定命中 ' + signed(attack.bonus) : label(abilityLabels, attack.ability),
      !attack.flat && attack.bonus ? '额外命中 ' + signed(attack.bonus) : '']) : '',
    豁免: save ? join([ability, targetDc ? 'DC ' + targetDc : 'DC 未配置']) : '',
    伤害: join([damage?.includeBase ? '含基础伤害' : '', ...parts]),
    成功结果: parts.length && save ? saveOutcome(damage) || '未配置' : '',
    恢复: healing ? roll(healing) : '',
    消耗: join(costs), 独立次数: poolSummary(entry.uses),
    关联效果: join(linked),
    法术: spell ? join([text(spell.uuid) || '未绑定', typeof spell.level === 'number' ? spell.level + ' 环' : '',
      spell.challenge?.override && spell.challenge?.save ? 'DC ' + spell.challenge.save : '']) : '',
    召唤: Array.isArray(entry.profiles) ? join(entry.profiles.map((profile: GearRecord) =>
      join([text(profile?.name), text(profile?.uuid), profile?.count ? '数量 ' + profile.count : '']))) : '',
    联动: forward ? `${names.get(forward) || '未找到活动'}（${forward}）` : '',
    说明: plainText(entry.description?.value),
  };
}

function effectFacts(effect: GearRecord): Facts {
  const changes = effect.system?.changes?.length ? effect.system.changes : effect.changes;
  const values = Array.isArray(changes) ? changes.map((change: GearRecord) => {
    const mode = change?.type ?? ['custom', 'multiply', 'add', 'downgrade', 'upgrade', 'override'][change?.mode];
    return join([label(effectKeys, change?.key), label(changeModes, mode), label(damageLabels, change?.value)]);
  }) : [];
  return {
    名称: text(effect.name), 生效: join([effect.transfer ? '被动转移' : '非转移效果', effect.disabled ? '已停用' : '']),
    状态: strings(effect.statuses).map(nativeLifecycleStatusLabel).join('、'), 变更: join(values),
    持续: quantity(effect.duration),
  };
}

function poolSummary(uses?: GearRecord): string {
  const max = text(uses?.max);
  const spent = text(uses?.spent) || '0';
  if (!max && !Number(spent)) return '';
  const summary = max && /^\d+$/u.test(max)
    ? `剩余 ${Math.max(0, Number(max) - Number(spent))} / ${max} 次` : `上限 ${max || '未设置'}`;
  const recovery = Array.isArray(uses?.recovery) ? uses.recovery.map((entry: GearRecord) => {
    const period = label(recoveries, entry?.period);
    return period + (entry?.type === 'recoverAll' ? '全部恢复' : '恢复 ' + (text(entry?.formula) || '请核对原卡'));
  }) : [];
  return join([summary, '已用 ' + spent, ...(recovery.length ? recovery : ['无自动恢复'])]);
}

function roll(part: GearRecord): string {
  const dice = part?.number && part.denomination ? part.number + 'd' + part.denomination : '';
  const bonus = text(part?.bonus);
  const formula = part?.custom?.enabled ? text(part.custom.formula) : dice + (dice && bonus && !/^[+-]/u.test(bonus) ? '+' : '') + bonus;
  const type = labels({ ...damageLabels, healing: '治疗', temphp: '临时生命值' }, part?.types);
  return [formula, type].filter(Boolean).join(' ');
}

function quantity(input: unknown): string {
  if (!input || typeof input !== 'object') return text(input);
  const value = input as GearRecord;
  const unit = value.units ?? value.denomination;
  if (!text(value.value) && !['self', 'touch', 'inst', 'spec'].includes(unit)) return '';
  return [text(value.value), label(units, unit)].filter(Boolean).join(' ');
}

function signed(value: unknown): string {
  return Number(value) > 0 ? '+' + Number(value) : text(value);
}

function label(table: Facts, value: unknown): string {
  const key = text(value);
  return Object.hasOwn(table, key) ? table[key]! : key;
}

function labels(table: Facts, values: unknown): string {
  return strings(values).map(key => label(table, key)).join('/');
}

function strings(values: unknown): string[] {
  return (values instanceof Set ? [...values] : Array.isArray(values) ? values : [values]).map(text).filter(Boolean);
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function plainText(value: unknown): string {
  return text(value).replace(/<\/(?:p|li|h[1-6])>|<br\s*\/?>/giu, '\n').replace(/<[^>]*>/gu, '')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&').trim();
}

function join(parts: string[]): string {
  return parts.filter(Boolean).join(' · ');
}

function changedFields(facts: Facts, old?: Facts): string[] {
  return Object.keys(facts).filter(key => old ? facts[key] !== old[key] : Boolean(facts[key]));
}

function renderFacts(facts: Facts, old?: Facts): string {
  const rows = changedFields(facts, old).map(key => {
    const next = escapeHtml(facts[key] || '未设置');
    const content = old ? `<del>${escapeHtml(old[key] || '未设置')}</del> → <ins>${next}</ins>` : next;
    return `<dt>${key}</dt><dd${old ? ' class="forge-gear-delta"' : ''}>${content}</dd>`;
  });
  return rows.length ? `<dl class="forge-gear-facts">${rows.join('')}</dl>` : '';
}

function renderMember(entry: Member, editable: boolean, previous?: Member | null): string {
  const kind = entry.kind === 'activity' ? '活动' : '效果';
  const change = previous === undefined ? '' : previous ? '修改' : '新增';
  const style = !change ? '' : previous ? ' forge-gear-edited' : ' forge-gear-added';
  const title = escapeHtml(entry.title);
  const id = escapeHtml(entry.id);
  const buttons = editable && id ? `<div class="forge-gear-actions">
    <button type="button" data-gear-edit-${entry.kind}="${id}">编辑${kind}</button>
    ${entry.kind === 'activity' ? `<button type="button" data-gear-copy-activity="${id}">复制活动</button>` : ''}
  </div>` : '';
  const facts = { ...entry.facts };
  if (!previous || previous.title === entry.title) delete facts.名称;
  return `<details class="forge-gear-entry${style}"${change ? ' open' : ''}>
    <summary>${change}${kind} · ${title}</summary>${renderFacts(facts, previous?.facts)}${buttons}</details>`;
}
