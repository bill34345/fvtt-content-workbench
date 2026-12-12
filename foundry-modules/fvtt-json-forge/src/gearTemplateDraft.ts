import type { GearActivity, GearDraft, GearEffect, GearRecord } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { importGearActivity, importGearEffect, readPool, remap } from './gearLibrary';

export function extractGearTemplate(draft: GearDraft, before?: GearRecord, selection = 'all'): GearDraft {
  const activities = new Map<string, GearActivity>();
  const effects = new Map<string, GearEffect>();

  function includeEffect(id: string): GearEffect {
    const effect = effects.get(id) ?? draft.effects.find(e => e.id === id)
      ?? (before && importGearEffect(before, id, true).effects[0]);
    if (!effect) throw new Error('未找到要保存的效果，请核对活动关联。');
    // Editing preserves disabled on the original card. A template would silently re-enable it.
    if (before?.effects?.some((entry: GearRecord) => entry._id === id && entry.disabled)) {
      throw new Error('不能将已停用的效果提取为模板。');
    }
    effects.set(id, effect);
    return effect;
  }

  function includeActivity(id: string): GearActivity {
    const activity = activities.get(id) ?? draft.activities.find(a => a.id === id)
      ?? (before && importGearActivity(before, id, true).activities[0]);
    if (!activity) throw new Error('未找到要保存的活动，请核对联动目标。');
    activities.set(id, activity);
    return activity;
  }

  if (selection === 'all') {
    for (const activity of draft.activities) includeActivity(activity.id);
    for (const effect of draft.effects) includeEffect(effect.id);
  } else if (selection.startsWith('a:')) includeActivity(selection.slice(2));
  else if (selection.startsWith('e:')) {
    if (!includeEffect(selection.slice(2)).transfer) throw new Error('只有被动效果可以单独保存，请选择关联活动。');
  } else throw new Error('请选择要保存的活动或被动效果。');

  // The iterator also visits any previously unloaded forward target we add here.
  for (const activity of activities.values()) {
    if (activity.forwardId && includeActivity(activity.forwardId).type === 'forward') {
      throw new Error('不能复制循环或连续联动。');
    }
    for (const id of activity.effectIds ?? []) {
      if (includeEffect(id).transfer) throw new Error('活动不能关联被动效果，请核对原物品。');
    }
  }
  const selected = [...activities.values()];
  const pool = draft.pool ?? (selected.some(a => a.cost) ? readPool(before) : undefined);
  return remap({ activities: selected, effects: [...effects.values()], ...(pool && { pool }) });
}
