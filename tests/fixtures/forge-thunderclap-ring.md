---
layout: item
name: 震雷之戒 Thunderclap Ring
type: 戒指
rarity: rare
require-attunement: true
item-mechanics:
  schemaVersion: 1
  uses: { max: 3, recovery: [{ period: dawn, type: recoverAll }] }
  abilities:
    - id: thunderclap
      kind: save
      name: 震雷 Thunderclap
      activation: action
      consumption: 1
      ability: dex
      dc: 15
      outcome: half
      range: { value: 60, units: ft }
      target: { type: creature, count: '', template: { type: sphere, size: 10, units: ft } }
      damage: [{ formula: 4d6, type: thunder }]
---

这枚戒指具有 3 发充能，每天黎明恢复全部已消耗的充能。

**震雷 Thunderclap.** 你可以用一个魔法动作消耗 1 发充能，选择 60 尺内一点。以该点为中心、半径 10 尺的球形区域内，每个生物必须进行一次 DC 15 敏捷豁免，失败时受到 4d6 点雷鸣伤害，成功则伤害减半。
