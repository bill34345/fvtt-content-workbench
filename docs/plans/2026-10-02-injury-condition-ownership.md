# 伤势归入 Custom Conditions

## 所有权与兼容边界

- Custom Conditions 管理伤势的 0–3 层、HP 触发、休息与死亡豁免、状态管理器和 HUD。权威状态保存在 `flags.fvtt-custom-conditions.injury`。
- 迁移仅转换可识别的旧伤势数据，保留现有 ActiveEffect ID 和其他功能的数据。遇到未知结构、重复投影或矛盾数据时拒绝自动迁移并报告。
- HP 变化来自通用事件订阅，休息与死亡豁免使用系统原生接口。由当前 active GM 更新伤势，持久化事务用于避免重载后重复计层。
- 复活功能由独立模块维护，两者通过公开接口协调状态。迁移沿用现有启用设置和 NPC 管理范围。
- 伤势是分层运行时状态，生成器的通用 `ConditionId` 范围仍依原契约。武器专精沿用其独立支持范围。

## 历史验收边界

Foundry 14.364 / dnd5e 5.3.3 的本地验收覆盖旧伤势迁移、HP、休息、死亡豁免、管理器、HUD 和重载。14.368 / 6.0.5 仅属于当时的候选范围；应查阅[当前模块说明](../../foundry-modules/fvtt-custom-conditions/README.zh-CN.md)判断实际支持。旧组合记录及独立复活模块内部验收已归档。
