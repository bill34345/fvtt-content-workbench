import { formatLiteralHtml } from './actor-text';

/**
 * Source-derived layout only. Do not translate, guess mechanics, or remove
 * author punctuation. Escape source HTML before introducing our own tags.
 */
export function formatCreatureRule(source: string): string {
  if (!source) return '';
  const literal = formatLiteralHtml(source);
  // Preserve the author's lists/line breaks and the source-to-display spans
  // used by the localization review for multi-line literal rules.
  if (literal.includes('<br>')) return literal;
  const text = literal.slice(3, -4);
  const label = /^(?:(?:近战|远程|近战或远程)(?:武器|法术)?攻击(?:检定)?|命中|未命中|豁免成功|豁免失败|成功|失败|触发(?:条件)?|效果|反应|(?:Melee|Ranged|Melee or Ranged)(?: Weapon| Spell)? Attack(?: Roll)?|Hit|Miss|Failure|Success|Trigger|Response|Effect)[:：]/iu;
  const segments = text.split(/(?<=[。！？.!?])(?=\s*(?:(?:命中|未命中|豁免成功|豁免失败|成功|失败|触发(?:条件)?|效果|反应|Hit|Miss|Failure|Success|Trigger|Response|Effect)[:：]|若目标|如果目标|If the target\b))/iu);
  return segments.map(segment => {
    const body = segment.trimStart();
    const leading = segment.slice(0, segment.length - body.length);
    return '<p>' + leading + body.replace(label, '<strong>$&</strong>') + '</p>';
  }).join('');
}

/** Only remove a presentation-only control after resources, linked operations,
 * spell imports and embedded effects have been projected. A rule that uses a
 * Utility for a real operation must remain usable. */
export function finishCreatureCard(item: any, passive: boolean): void {
  const system = item.system;
  if (!system || !['feat', 'weapon'].includes(item.type)) return;
  const activities = Object.values<any>(system.activities ?? {});
  const [activity] = activities;
  if (passive && item.type === 'feat' && activities.length === 1 && activity?.type === 'utility'
    && !activity.activation?.type && !activity.activation?.condition && !activity.roll?.formula
    && !activity.uses?.max && !activity.uses?.recovery?.length && !activity.consumption?.targets?.length
    && !system.uses?.max && !system.uses?.recovery?.length && !activity.effects?.length && !item.effects?.length
    && !activity.target?.template?.type && !activity.target?.affects?.type && !activity.range?.value
    && !activity.flags?.fvttJsonGenerator?.behaviorOperation) {
    const origin = activity.flags?.fvttJsonGenerator?.sourceLogicalPath;
    if (origin) item.flags.fvttJsonGenerator.sourceLogicalPath = origin;
    system.activities = {};
    return;
  }

  // Legacy sources may provide the same prose as plain text and an HTML
  // list. Only drop an actual duplicate. Keep every distinct stage prompt.
  const body = system.description?.value;
  if (!body) return;
  const visible = (value: string) => value.replace(/<\/?(?:p|ul|li|strong|br|em)\s*\/?>/giu, ' ').replace(/\s+/gu, ' ').trim();
  for (const entry of activities) {
    const flavor = entry.description?.chatFlavor;
    if (!flavor || entry.flags?.fvttJsonGenerator?.behaviorOperation) continue;
    if (flavor === body || visible(flavor) === visible(body)) entry.description.chatFlavor = '';
  }
}
