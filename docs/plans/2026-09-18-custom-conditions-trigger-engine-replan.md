# Custom Conditions 规则归属与事件边界

这份设计确立了「状态定义、实例参数、通用事件」的分工。当前功能与支持范围见[模块说明](../../foundry-modules/fvtt-custom-conditions/README.zh-CN.md)。

## 模块边界

Custom Conditions 管理状态注册、参数、实例标识、效果投影、动态规则及管理界面。生成器提供可移植的状态模板，具体世界中的持久状态由 Custom Conditions 管理。

Trigger Engine 负责通用事件分发。Custom Conditions 经公开订阅接口接收事件。独立模块开发与内部验收见私有模块仓及运维归档。

## 状态范围

本期做 19 个自定义状态：

1. Addled
2. Bewildered
3. Bleeding `[X]`
4. Burning `[X]`
5. Clumsy
6. Dazed
7. Defenseless
8. Distracted
9. Enfeebled
10. Frozen `[DC X]`
11. Helpless
12. Immobilized
13. Jinxed `[X]`
14. Shocked
15. Sickened
16. Slowed
17. Staggered
18. Valor `[X]`
19. Weakened

明确排除：

- Bloodied：使用 dnd5e/FVTT 原生能力。
- Drakkenheim Madness：本期不做。
- Contamination：本期不做。

## 状态定义与实例

每个状态分成两层。

### Condition Definition

定义固定规则元数据，例如：

- 稳定 ID。
- 名称与本地化名称。
- 图标。
- 规则说明。
- 是否参数化。
- 参数 schema。
- 是否需要 Trigger Engine 事件。
- 是否可以纯 ActiveEffect 表达。
- 施加、编辑、解除入口。

### Condition Instance

表示某个 Actor 当前实际拥有的一次状态，例如：

- `Bleeding` + `2d6`
- `Burning` + `2d6` + `fire`
- `Frozen` + `DC 15`
- `Jinxed` + `1d6`
- `Valor` + `1d4`

同一个 Condition Definition 可以产生不同参数的实例。

## 参数化状态

### Bleeding `[X]`

实例至少需要：

- 骰式 `X`。
- 结算时机。
- HP loss 或 damage 语义。
- 伤害类型，如规则来源有写。
- 重复施加策略。
- 恢复 HP 是否解除。
- 其他结束条件说明。

本期重新实现，不继承旧 Bleeding manager 的结构假设。

### Burning `[X]`

实例至少需要：

- 骰式。
- 伤害类型。
- 结算时机。
- 结束条件。

### Frozen `[DC X]`

实例至少需要：

- 解除 DC。
- 与 Immobilized、Defenseless、Helpless 的规则关系。
- 指定伤害解除规则。

### Jinxed `[X]`

实例至少需要：

- 惩罚骰式。

### Valor `[X]`

实例至少需要：

- 加值骰式。
