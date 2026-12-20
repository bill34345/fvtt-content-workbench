/** Pure, browser-safe module compatibility & capability manifest inspection. */
import { extractCombatRuleAssist } from './combatRuleHelpers';

export interface WorldModuleState {
  active: boolean;
  version?: string;
}

export interface WorldModuleSnapshot {
  multiattack?: WorldModuleState;
  midiQol?: WorldModuleState;
  dae?: WorldModuleState;
  customConditions?: WorldModuleState;
  spellResolver?: WorldModuleState;
  triggerEngine?: WorldModuleState;
  bossReminders?: WorldModuleState;
}

export type CapabilityStatus = 'native' | 'module' | 'semi' | 'reference' | 'check';

export interface ActorCapabilityEntry {
  itemName: string;
  section: string;
  status: CapabilityStatus;
  statusLabel: string;
  basicOperation: string;
  automationSummary: string;
  gmNotes: string;
  warnings: string[];
}

export interface ActorCompatibilityReport {
  environment: 'world' | 'portable';
  activeModules: string[];
  entries: ActorCapabilityEntry[];
  warnings: string[];
  counts: Record<CapabilityStatus, number>;
}

export const CAPABILITY_STATUS_LABELS: Record<CapabilityStatus, string> = {
  native: '原生支持',
  module: '具备联动条件',
  semi: '半自动',
  reference: '规则说明',
  check: '需要检查',
};

const MODULE_IDS = {
  multiattack: 'fvtt-multiattack',
  midiQol: 'midi-qol',
  dae: 'dae',
  customConditions: 'fvtt-custom-conditions',
  spellResolver: 'fvtt-json-generator-spell-resolver',
  triggerEngine: 'fvtt-trigger-engine',
  bossReminders: 'fvtt-boss-combat-reminders',
} as const;

const MODULE_DISPLAY_NAMES: Record<keyof WorldModuleSnapshot, string> = {
  multiattack: 'Multiattack',
  midiQol: 'Midi-QOL',
  dae: 'DAE',
  customConditions: 'Custom Conditions',
  spellResolver: 'Spell Resolver',
  triggerEngine: 'Trigger Engine',
  bossReminders: 'Boss Combat Reminders',
};

const CUSTOM_CONDITION_IDS = new Set([
  'addled', 'bewildered', 'bleeding', 'burning', 'clumsy', 'dazed',
  'defenseless', 'distracted', 'enfeebled', 'frozen', 'helpless',
  'immobilized', 'jinxed', 'shocked', 'sickened', 'slowed',
  'staggered', 'valor', 'weakened',
]);

const ACTIVATION_NAMES: Record<string, string> = {
  action: '动作',
  bonus: '附赠动作',
  reaction: '反应',
  legendary: '传奇动作',
  lair: '巢穴动作',
  special: '特殊',
};

const SECTION_NAMES: Record<string, string> = {
  action: '动作',
  bonus: '附赠动作',
  reaction: '反应',
  legendary: '传奇动作',
  passive: '特质',
};

const asRecord = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};

const scalar = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function readWorldModuleSnapshot(game: unknown): WorldModuleSnapshot | undefined {
  const modules = asRecord(asRecord(game).modules);
  if (typeof modules.get !== 'function') return undefined;
  const read = (id: string): WorldModuleState => {
    const mod = asRecord(modules.get(id));
    return {
      active: mod.active === true,
      ...(typeof mod.version === 'string' && mod.version ? { version: mod.version } : {}),
    };
  };
  return {
    multiattack: read(MODULE_IDS.multiattack),
    midiQol: read(MODULE_IDS.midiQol),
    dae: read(MODULE_IDS.dae),
    customConditions: read(MODULE_IDS.customConditions),
    spellResolver: read(MODULE_IDS.spellResolver),
    triggerEngine: read(MODULE_IDS.triggerEngine),
    bossReminders: read(MODULE_IDS.bossReminders),
  };
}

function isMagicResistanceFeature(item: Record<string, any>): boolean {
  if (item.type !== 'feat') return false;
  const name = scalar(item.name);
  if (!name) return false;
  if (/\bspell\s+resistance\b/iu.test(name) || /法术抗性/u.test(name)) return false;
  if (/\bmagic\s+resistance\b/iu.test(name)) return true;
  return /^(?:魔法抗性|魔抗)$/u.test(name.replace(/\s+/gu, ''));
}

function hasEnglishMagicResistanceName(item: Record<string, any>): boolean {
  return /\bmagic\s+resistance\b/iu.test(scalar(item.name));
}

function hasDuplicateMagicResistanceEffect(item: Record<string, any>): boolean {
  const effects = Array.isArray(item.effects) ? item.effects.map(asRecord) : [];
  for (const effect of effects) {
    const v14Changes = Array.isArray(asRecord(effect.system).changes) ? asRecord(effect.system).changes : [];
    const legacyChanges = Array.isArray(effect.changes) ? effect.changes : [];
    const changes = [...v14Changes, ...legacyChanges].map(asRecord);
    for (const change of changes) {
      const key = scalar(change.key).toLowerCase();
      if (key.includes('magicresistance') || key.includes('magic-resistance')
        || (key.includes('abilities.') && key.includes('.save') && key.includes('adv'))) {
        return true;
      }
    }
  }
  return false;
}

function isMultiattackFeature(item: Record<string, any>): boolean {
  const identifier = scalar(asRecord(item.system).identifier).toLowerCase();
  if (identifier === 'multiattack') return true;
  const normalized = scalar(item.name).normalize('NFKC').trim().toLowerCase()
    .replace(/\s+/gu, '').replace(/[-‐‑–—_]/gu, '');
  return /^(?:multiattack|多重攻击|多重攻擊|多次攻击|多次攻擊|multiattack多重攻击|多重攻击multiattack|multiattack多重攻擊|多重攻擊multiattack)(?:\(.+\))?$/u.test(normalized);
}

function isSpellcastingFeature(item: Record<string, any>): boolean {
  const identifier = scalar(asRecord(item.system).identifier).toLowerCase();
  if (identifier === 'spellcasting' || identifier === 'innate-spellcasting') return true;
  const name = scalar(item.name);
  return /^(?:(?:天生)?施法|(?:innate\s+)?spellcasting)(?:\s|$)/iu.test(name);
}

function resolveSectionLabel(item: Record<string, any>, activities: Record<string, any>[]): string {
  const itemAct = scalar(asRecord(asRecord(item.system).activation).type);
  if (itemAct && SECTION_NAMES[itemAct]) return SECTION_NAMES[itemAct]!;
  for (const act of activities) {
    const actType = scalar(asRecord(act.activation).type);
    if (actType && SECTION_NAMES[actType]) return SECTION_NAMES[actType]!;
  }
  return item.type === 'feat' ? '特质' : '其他';
}

function describeBasicOperation(item: Record<string, any>, activities: Record<string, any>[]): string {
  if (!activities.length) return '被动';
  const parts: string[] = [];
  for (const act of activities) {
    const type = scalar(act.type);
    const actTiming = ACTIVATION_NAMES[scalar(asRecord(act.activation).type)] ?? '';
    if (type === 'attack') {
      const mode = scalar(asRecord(asRecord(act.attack).type).value);
      const prefix = mode === 'ranged' || mode === 'rwak' || mode === 'rsak' ? '远程攻击' : '近战攻击';
      parts.push(Array.isArray(asRecord(act.damage).parts) && asRecord(act.damage).parts.length ? `${prefix} + 伤害` : prefix);
    } else if (type === 'save') {
      parts.push(Array.isArray(asRecord(act.damage).parts) && asRecord(act.damage).parts.length ? '豁免 + 伤害' : '豁免');
    } else if (type === 'damage') {
      parts.push('伤害');
    } else if (type === 'heal') {
      parts.push('治疗');
    } else if (type === 'cast') {
      parts.push('施法');
    } else if (type === 'utility') {
      parts.push(actTiming || '通用动作');
    } else if (type) {
      parts.push(type);
    }
  }
  return [...new Set(parts)].join(' / ') || '被动';
}

function inspectItemEffects(
  item: Record<string, any>,
  activities: Record<string, any>[],
  modules?: WorldModuleSnapshot,
) {
  const definitions = Array.isArray(item.effects) ? item.effects.map(asRecord) : [];
  const gmTemplates: string[] = [];
  const nativeStatuses: string[] = [];
  const customStatuses: string[] = [];
  const warnings: string[] = [];
  let missingLinks = 0;
  let hasTimedNativeEffect = false;

  for (const act of activities) {
    const links = Array.isArray(act.effects) ? act.effects.map(asRecord) : [];
    for (const link of links) {
      const id = scalar(link._id);
      const uuid = scalar(link.uuid);
      const effect = id ? definitions.find(entry => scalar(entry._id) === id) : undefined;
      if (!effect) {
        if (!uuid) missingLinks++;
        continue;
      }
      const statuses = Array.isArray(effect.statuses) ? effect.statuses.map(scalar).filter(Boolean) : [];
      for (const status of statuses) {
        if (CUSTOM_CONDITION_IDS.has(status.toLowerCase())) customStatuses.push(status);
      }
      const lifecycle = asRecord(asRecord(asRecord(effect.flags).fvttJsonGenerator).conditionLifecycle);
      if (lifecycle.version === 1 && lifecycle.mode === 'gm') {
        const dc = lifecycle.escapeDc !== undefined && lifecycle.escapeDc !== null ? `（逃脱 DC ${lifecycle.escapeDc}）` : '';
        gmTemplates.push(`${scalar(effect.name) || statuses.join('/') || '状态模板'}${dc}`);
      } else {
        nativeStatuses.push(scalar(effect.name) || statuses.join('/') || '原生效果');
        const duration = asRecord(effect.duration);
        if (duration.value || duration.rounds || duration.seconds || duration.turns) hasTimedNativeEffect = true;
      }
    }
  }

  if (missingLinks > 0) {
    warnings.push(`缺少关联的效果模板（${missingLinks} 项）`);
  }
  const uniqueCustom = [...new Set(customStatuses)];
  if (uniqueCustom.length > 0 && modules && !modules.customConditions?.active) {
    warnings.push(`包含自定义状态（${uniqueCustom.join('、')}），但当前世界未启用 Custom Conditions 模块`);
  }

  return {
    gmTemplates: [...new Set(gmTemplates)],
    nativeStatuses: [...new Set(nativeStatuses)],
    customStatuses: uniqueCustom,
    hasTimedNativeEffect,
    warnings,
  };
}

function countSiblingUsableActions(items: Record<string, any>[], self: Record<string, any>): number {
  let count = 0;
  for (const candidate of items) {
    if (candidate === self) continue;
    const activities = Object.values(asRecord(asRecord(candidate.system).activities)).map(asRecord);
    if (activities.some(act => ['attack', 'save', 'damage', 'cast', 'utility'].includes(scalar(act.type)))) {
      count++;
    }
  }
  return count;
}

function countSpellManifestEntries(actor: Record<string, any>): number {
  const manifest = asRecord(asRecord(asRecord(actor.flags)['fvtt-json-generator-spell-resolver']).spellManifest);
  const groups = Array.isArray(manifest.spellcastingGroups) ? manifest.spellcastingGroups.map(asRecord) : [];
  let total = 0;
  for (const group of groups) {
    if (Array.isArray(group.spellRefs)) total += group.spellRefs.length;
  }
  return total;
}

function itemRuleMode(item: Record<string, any>, activities: Record<string, any>[]): 'passive' | 'gm-manual' | 'native-with-gm' | 'native' {
  const mode = scalar(asRecord(asRecord(asRecord(item.flags).fvttJsonGenerator).manualRule).mode);
  const system = asRecord(item.system);
  const hasDesc = Boolean(scalar(asRecord(system.description).value).replace(/<[^>]*>/gu, '').trim());
  const hasEffects = Array.isArray(item.effects) && item.effects.length > 0;
  const hasUses = Boolean(scalar(asRecord(system.uses).max));
  const hasActivation = Boolean(scalar(asRecord(system.activation).type));
  if (!activities.length && item.type === 'feat' && hasDesc && !hasEffects && !hasUses && !hasActivation && mode !== 'native-with-gm') {
    return 'passive';
  }
  if (mode === 'gm-manual') return 'gm-manual';
  if (mode === 'native-with-gm') return 'native-with-gm';
  return 'native';
}

export function inspectActorModuleCompatibility(
  artifact: unknown,
  modules?: WorldModuleSnapshot,
): ActorCompatibilityReport {
  const actor = asRecord(artifact);
  const items = Array.isArray(actor.items) ? actor.items.map(asRecord) : [];
  const environment: 'world' | 'portable' = modules ? 'world' : 'portable';
  const activeModules = modules
    ? (Object.keys(MODULE_DISPLAY_NAMES) as Array<keyof WorldModuleSnapshot>)
        .filter(key => modules[key]?.active)
        .map(key => {
          const ver = modules[key]?.version;
          return ver ? `${MODULE_DISPLAY_NAMES[key]} ${ver}` : MODULE_DISPLAY_NAMES[key];
        })
    : [];

  const spellManifestCount = countSpellManifestEntries(actor);
  const entries: ActorCapabilityEntry[] = [];
  const actorWarnings: string[] = [];
  const counts: Record<CapabilityStatus, number> = {
    native: 0,
    module: 0,
    semi: 0,
    reference: 0,
    check: 0,
  };

  for (const item of items) {
    const itemName = scalar(item.name) || '未命名能力';
    const activities = Object.values(asRecord(asRecord(item.system).activities)).map(asRecord);
    const section = resolveSectionLabel(item, activities);
    const basicOperation = describeBasicOperation(item, activities);
    const ruleMode = itemRuleMode(item, activities);
    const effectInfo = inspectItemEffects(item, activities, modules);
    const warnings = [...effectInfo.warnings];

    let status: CapabilityStatus = 'native';
    let automationSummary = 'dnd5e 原生结算';
    let gmNotes = '无额外手动步骤';

    if (isMagicResistanceFeature(item)) {
      const duplicate = hasDuplicateMagicResistanceEffect(item);
      const hasMidiRecognizedName = hasEnglishMagicResistanceName(item);
      if (duplicate && modules?.midiQol?.active) {
        status = 'check';
        automationSummary = '存在重复魔抗的风险';
        gmNotes = '先核对魔抗效果与实际豁免骰';
        warnings.push('检测到重复自动化：魔法抗性已由 已检测到 Midi-QOL 和魔抗英文名，取优需实测，不应重复附加魔抗效果。');
      } else if (modules?.midiQol?.active && hasMidiRecognizedName) {
        status = 'module';
        automationSummary = '已检测到 Midi-QOL 和魔抗英文名，取优需实测';
        gmNotes = '首次使用核对世界设置、双语补丁与实际取优结果';
      } else if (modules?.midiQol?.active && !hasMidiRecognizedName) {
        status = 'check';
        automationSummary = '缺少英文名 Magic Resistance（Midi-QOL 可能无法自动识别）';
        gmNotes = '建议保留双语标题「魔法抗性 Magic Resistance」，或由 GM 手动给予优势';
        warnings.push('魔法抗性特性缺少英文名 Magic Resistance，Midi-QOL 可能无法按名自动识别。');
      } else {
        status = 'reference';
        automationSummary = environment === 'world' ? '未启用 Midi-QOL，保留规则说明' : '原生环境规则说明';
        gmNotes = '对抗法术与魔法效果豁免时由 GM 给予优势';
      }
    } else if (isMultiattackFeature(item)) {
      const siblingCount = countSiblingUsableActions(items, item);
      if (siblingCount === 0) {
        status = 'check';
        automationSummary = '未找到可联动的子攻击或动作';
        gmNotes = '核对多重攻击对应的攻击项是否完整';
        warnings.push('多重攻击缺少可联动的子攻击或动作项。');
      } else if (modules?.multiattack?.active) {
        status = 'module';
        automationSummary = '已检测到 Multiattack，组合与顺序待核对';
        gmNotes = '首次使用确认顺序，逐击选取目标';
      } else {
        status = 'semi';
        automationSummary = environment === 'world' ? '未启用 Multiattack，保留动作入口' : '保留多重攻击动作入口';
        gmNotes = '按规则依次执行对应攻击动作';
      }
    } else if (isSpellcastingFeature(item)) {
      const hasCast = activities.some(act => scalar(act.type) === 'cast');
      if (hasCast) {
        status = 'native';
        automationSummary = '已绑定原生施法活动';
        gmNotes = '可直接从角色卡施放';
      } else if (spellManifestCount > 0) {
        if (modules?.spellResolver?.active) {
          status = 'module';
          automationSummary = `Spell Resolver 法术关联（${spellManifestCount} 项法术待绑定）`;
          gmNotes = '创建后经 Spell Resolver 解析并绑定真实法术';
        } else if (environment === 'world') {
          status = 'check';
          automationSummary = `未启用 Spell Resolver（${spellManifestCount} 项法术未绑定）`;
          gmNotes = '启用 Spell Resolver 或按说明手动施法';
          warnings.push(`当前世界未启用 Spell Resolver，${spellManifestCount} 项法术将仅保留规则说明。`);
        } else {
          status = 'semi';
          automationSummary = `已附带便携法术清单（${spellManifestCount} 项法术）`;
          gmNotes = '导入启用 Spell Resolver 的世界后自动关联';
        }
      } else {
        status = 'reference';
        automationSummary = '仅规则说明';
        gmNotes = '按原文手动结算施法';
      }
    } else if (!activities.length && ruleMode === 'passive') {
      status = 'reference';
      automationSummary = '无需按钮，仅保留规则说明';
      gmNotes = '按场景条件参考原文';
    } else {
      const autoParts: string[] = [];
      const gmParts: string[] = [];
      const hasRoll = activities.some(act => ['attack', 'save', 'damage', 'heal', 'cast'].includes(scalar(act.type)) || Boolean(scalar(asRecord(act.roll).formula)));
      if (hasRoll) autoParts.push('基础掷骰原生结算');
      else if (activities.some(act => scalar(asRecord(act.activation).condition) || scalar(asRecord(act.range).value))) {
        autoParts.push('触发时机与范围已配置');
      } else if (activities.length) {
        autoParts.push('通用动作入口');
      }

      if (effectInfo.nativeStatuses.length) {
        autoParts.push(`原生状态模板（${effectInfo.nativeStatuses.join('、')}）`);
        if (effectInfo.hasTimedNativeEffect && modules?.dae?.active) {
          autoParts.push('已检测到 DAE，持续时间待核对');
        }
      }
      if (effectInfo.customStatuses.length && modules?.customConditions?.active) {
        autoParts.push(`Custom Conditions（${effectInfo.customStatuses.join('、')}）`);
      }
      if (effectInfo.gmTemplates.length) {
        autoParts.push(`GM 手动状态模板（${effectInfo.gmTemplates.join('、')}）`);
        if (modules?.midiQol?.active) {
          autoParts.push('已配置手动模板，需核对 Midi 应用方式');
        }
        gmParts.push('按条件在聊天卡手动应用状态');
      }

      const assist = extractCombatRuleAssist(item);
      const assistNotes: string[] = [];
      if (assist.grapple) {
        assistNotes.push(`擒抱来源追踪${assist.grapple.singleHandLimit ? '与手部占用核查' : ''}`);
      }
      if (assist.forcedMovement) {
        assistNotes.push(`强制移动辅助（${assist.forcedMovement.direction === 'push' ? '推开' : '拉近'} ${assist.forcedMovement.distanceFt} 尺）`);
      }
      if (assist.oneShotModifier) {
        assistNotes.push(`一次性效果辅助（${assist.oneShotModifier.label}，自动消耗与到期）`);
      }
      if (assist.reactionAcBonus) {
        assistNotes.push(assist.reactionAcBonus.scope === 'triggeringAttack' ? '单次攻击 AC +' + assist.reactionAcBonus.bonus + ' 复核（GM 结算）' : `反应临时 AC +${assist.reactionAcBonus.bonus} 辅助${assist.reactionAcBonus.nonStacking ? '（防叠加）' : ''}`);
      }
      if (assist.repeatSave) {
        assistNotes.push(`回合${assist.repeatSave.timing === 'turnStart' ? '开始' : '结束'}重复豁免提醒（DC ${assist.repeatSave.dc}）`);
      }
      if (assistNotes.length) {
        gmParts.push('确认目标、条件和可选操作后再使用辅助');
        if (environment === 'portable') {
          autoParts.push(`启用 Forge 运行时后提供聊天卡 GM 辅助（${assistNotes.join('；')}）`);
        } else {
          autoParts.push(...assistNotes);
        }
      }

      if (ruleMode === 'native-with-gm' && hasRoll) {
        gmParts.push('附加限制或特殊效果由 GM 裁定');
      } else if (ruleMode === 'gm-manual' || (ruleMode === 'native-with-gm' && !hasRoll)) {
        gmParts.push('完整效果由 GM 按原文裁定');
      }

      if (warnings.length > 0) {
        status = 'check';
      } else if (effectInfo.customStatuses.length > 0 && modules?.customConditions?.active && !gmParts.length) {
        status = 'module';
      } else if (gmParts.length > 0 || !hasRoll) {
        status = 'semi';
      } else {
        status = 'native';
      }

      automationSummary = autoParts.join('；') || '规则说明';
      gmNotes = [...new Set(gmParts)].join('；') || '无额外手动步骤';
    }

    if (warnings.length > 0) {
      status = 'check';
      for (const warning of warnings) actorWarnings.push(`${itemName}：${warning}`);
    }

    counts[status]++;
    entries.push({
      itemName,
      section,
      status,
      statusLabel: CAPABILITY_STATUS_LABELS[status],
      basicOperation,
      automationSummary,
      gmNotes,
      warnings,
    });
  }

  return {
    environment,
    activeModules,
    entries,
    warnings: [...new Set(actorWarnings)],
    counts,
  };
}
