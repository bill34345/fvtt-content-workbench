# WMP 自动精通的触发方式与性能对照

2026-11-23。问题是角色选过精通后能否直接攻击，以及自动判定是否会拖慢掷骰和伤害结算。对照本地 dnd5e 6.1.1、当前 WMP 和 WM5E 的固定版本。结论来自源码阅读，实桌反馈仅用于判断流程可用性。

## 已核对的实现

- dnd5e 6.1.1 的 WeaponData `masteryOptions` 用武器基础类别匹配角色的精通集合，并合并职业允许的额外选项。掷骰后的 AttackActivity 结果带当次所选精通。装备更换后可以按该次攻击重新读取，不需要为角色的武器挨个复制资格。
- [Automated Masteries 5e v14.610.2](https://github.com/thatlonelybugbear/wm5e/releases/tag/v14.610.2)，提交 `3855d30b139b91b852968c422bb080da07953e51`。开了自动触发时，原生路径接 `dnd5e.postRollAttack` 和 `dnd5e.rollDamage`，Midi 路径接 `midi-qol.AttackRollComplete`、伤害准备和掷伤害。它复用骰式／聊天卡的精通、命中和目标，短期保留当前攻击上下文并清理过期记录。无匹配精通时退出。推离、削弱、失衡在命中阶段进入相应动作，缓速和侵扰可在关联的掷伤害阶段触发。缓速和侵扰的这条自动路径未要求先读到目标 HP 或临时 HP 实际减少。涉及效果、位移或防重复的动作才产生 GM 请求、状态或消息写入。仓库采用 Early Access 许可，作为行为参考。[自动入口源码](https://github.com/thatlonelybugbear/wm5e/blob/3855d30b139b91b852968c422bb080da07953e51/scripts/wm5e-main.mjs#L175-L277) · [状态与 GM 协作](https://github.com/thatlonelybugbear/wm5e/blob/3855d30b139b91b852968c422bb080da07953e51/scripts/wm5e-main.mjs#L1144-L1262) · [许可](https://github.com/thatlonelybugbear/wm5e/blob/3855d30b139b91b852968c422bb080da07953e51/LICENCE)
- [w15p 的 MIT 示例](https://github.com/w15p/w15ps-compendia/blob/b9069d028529f169087805bcdb02d4c9f6ddfc9f/scripts/features/weaponMastery.js#L87-L106) 使用 Midi 宏阶段读取角色精通集合和本次武器基础类别，再执行匹配的规则。这是 dnd5e 4.1 时代的参考，适用于理解事件与数据归属。 [MIT 许可](https://github.com/w15p/w15ps-compendia/blob/b9069d028529f169087805bcdb02d4c9f6ddfc9f/LICENSE)
- [作者发布与实桌反馈](https://www.reddit.com/r/FoundryVTT/comments/1qzn9s0/dd5e_automated_masteries_5e/) 显示作者将精通接到攻击流程，并提供自动触发开关。跟帖的 GM 和玩家报告该模块已用于自己的游戏，也有用户报告聊天精通链接无法点击，这些反馈没有给出可比较的延迟数据。

## WMP 的设计取舍

资格检查可在原有攻击入口本地完成。流程开始时判断该角色是否有这把武器的原生精通选项，玩家确认后取这次骰式中最终选择的精通。无资格且没有既有 WMP 效果要处理的攻击，不进入新增自动结算路径。已有明确配置优先。擦掠看未命中，削弱看命中，缓速和侵扰继续关联原攻击卡并核验目标实际伤害。侵扰和削弱的消费仍涉及下一击掷骰与取消时序。

潜在延迟来自把更多攻击送入当前完整准备流程。WMP 的 Midi 掷骰前钩子会等待准备，玩家端可等待活动 GM，准备可多次持久化攻击者台账。真正结算还可能写效果或执行额外掷骰、位移。字段读取与资格匹配的预计成本很小，整个流程的延迟没有经过测量。 [WMP Midi 攻击准备](../../foundry-modules/fvtt-weapon-mastery-properties/src/runtime.ts#L756) · [台账持久化](../../foundry-modules/fvtt-weapon-mastery-properties/src/runtime.ts#L2078)

待判断的借鉴点是复用本次攻击结果和按所需事件触发。验证时在本地 6.1.1 对照普通攻击和会精通的攻击，分别观察「点攻击到骰窗出现」与「应用伤害到效果出现」，覆盖 GM 及玩家端，并记录新增 GM 请求和文档写入次数。先确认无资格攻击不增加结算，符合条件的攻击只结算一次，再判断是否有体感延迟。当前状态为源码对照，暂无方案实现、安装或性能验收。
