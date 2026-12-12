import {
  decodeCreatureBlueprintComponents, describeCreatureBlueprintComponent, type CreatureBlueprintComponent,
} from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { assertSafeTemplateData } from './gearLibrary';

const recovery = { shortRest: '短休', longRest: '长休', day: '每日', dawn: '黎明' };

export function describeAbilityGroup(components: readonly CreatureBlueprintComponent[]): string {
  return components.map(c => {
    const parts = [c.name];
    if (c.type === 'trait') parts.push('被动特性');
    else {
      parts.push(c.activation === 'reaction' ? '反应 · ' + c.trigger : c.activation === 'bonus' ? '附赠动作' : '动作');
      if (c.uses) parts.push(c.uses.max + ' 次 · ' + recovery[c.uses.period] + '恢复');
      if (c.recharge) parts.push('充能 ' + c.recharge + (c.recharge === 6 ? '' : '–6'));
    }
    return parts.join(' · ') + '\n' + describeCreatureBlueprintComponent(c);
  }).join('\n\n');
}

/** Only the reusable rules travel with an ability, never the source Actor or its identity. */
export function decodeAbilityGroup(value: unknown, name: string, category: string): CreatureBlueprintComponent[] {
  if (!Array.isArray(value) || !value.length) throw new Error('请先选择至少一项生物能力。');
  if (typeof name !== 'string' || !name.trim() || typeof category !== 'string') throw new Error('请填写能力模板名称。');
  const draft = decodeCreatureBlueprintComponents(value);
  assertSafeTemplateData({ name, category, draft });
  const text = [name, category, ...draft.flatMap(c => [
    c.name, 'trigger' in c ? c.trigger : '', 'description' in c ? c.description : '',
  ])];
  if (text.some(line => line && /<\/?[a-z][^>]*>|\[\[|@[a-z][\w.]*\[|javascript\s*:/iu.test(line))) {
    throw new Error('能力库只能保存纯文本规则，不能含 HTML、可执行命令、文档链接或内联掷骰。');
  }
  return draft;
}
