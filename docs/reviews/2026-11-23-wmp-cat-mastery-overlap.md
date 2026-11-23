# CAT 与 WMP 自动武器精通的冲突

2026-11-23，本地开发 30001、Foundry 14.370、dnd5e 6.1.1、Midi-QOL 14.7.0+local.1、CAT 0.1.9+local.1。来自独立临时 PC、两只目标和未配置 WMP 的 2024 合集武器。研究边界仅为 PC 的武器精通自动化。

## 现场反证

源测试 PC 的原生精通集合包含细剑。用未带 WMP 配置的细剑命中 A 后，伤害掷出 13，但 A 仍是 1000 HP。此时 PC 已有由 CAT 写入的启用状态「侵扰」，标记 `flags.cat.identifier=masteryVex`，优势条件绑定 A 的 Token UUID。WMP 台账仍停在已命中，未生成其带来源标识的侵扰。原卡应用后 A 降至 987 HP，WMP 核对实际伤害并生成自己的侵扰，CAT 状态仍可同时读到。该次结果证明同一 PC 攻击存在两个处理者。

## 设置边界与适配

精确已装 CAT 包的 `weaponMastery` 世界设置区分 `none`、`pc`、`npc`、`both`。现场读回为 `pc`。CAT 在 Midi 工作流结束读取武器掷骰的精通，调用横扫、擦掠、推离、削弱、缓速、失衡、侵扰的各自处理器。改变这个设置控制 CAT 的武器精通入口。CAT 的通用状态、工作流、掷骰确认、宏和召唤 API 仍由模块提供。 [精确 CAT 发行说明](https://github.com/chrisk123999/covens-automation-toolkit/releases/tag/0.1.9) · [CAT 官方功能](https://foundryvtt.com/packages/cat)

WMP 的新自动模式读取该设置。CAT 为 PC 启用武器精通时，由 CAT 处理未单独配置的 PC 武器。CAT 的 PC 精通关闭后，由 WMP 按正常攻击、实际伤害、下一次匹配攻击的路径处理。WMP 已有的武器单独配置保持其已有行为。该适配只读取 CAT 的设置。

首击、真实伤害及双效果的原始记录在本地验收目录 `2026-11-23-wmp-native-automatic`，精确删除临时 PC 的 CAT 状态后，未掌握短棍打 B，实际掷一颗 d20，不创建 WMP 攻击记录，A 的原 WMP 侵扰保留。换短棍回 A 时取消骰窗，效果保留。重新实际掷出两颗 d20 后消耗该效果。临时对象和宏已清理，原场景、暂停及消息基线恢复。时间成本暂无对照实测结论。

## 防重复构建实测

构建 `18f8084b0018560390207684771476151f46e55f938b8ebc89f92caea8863f4c` 已安装到本地 30001，八个文件的磁盘与 HTTP 摘要一致。使用第二批临时 PC，CAT 仍为 `pc`，细剑无 WMP 配置。命中后只出现一个 CAT 侵扰。原卡应用一次后 A 的 HP 1000 → 990，仍是同一个 CAT 效果，WMP 无攻击记录、伤害记录或侵扰。武器面板显示当前由 CAT 处理 PC 精通。

## 单把武器以家规替换原生精通

精确本机 dnd5e 6.1.1 成品的 `WeaponData.masteryOptions` 在武器的 `system.mastery` 为空时返回 null，攻击配置由此选择原生精通。精确本机 CAT 0.1.9+local.1 的 PC 工作流使用攻击骰的精通并通过武器的 `masteryOptions` 检查资格，基于原生武器精通的宏入口同样要求 `system.mastery`。两者都能通过武器自身的数据识别该例外。

已查到用户通过角色卡齿轮编辑掌握武器类别的案例。其操作以角色为单位，未验证同一角色中单把武器的家规取代、复原或 CAT 行为。本改动以精确安装源码和本地对照验收为依据。复查新版本时，同时检查原生攻击对无精通物品的处理和 CAT 的资格入口，用同一角色的第二把武器检查范围。 [原始 Foundry 用户讨论](https://www.reddit.com/r/FoundryVTT/comments/1gnzz9f/how_to_change_weapon_mastery_choices_dnd5e_player/)

快捷保存通过一次武器更新记住原生值、清空该武器的原生精通并保存 WMP 家规。恢复默认清除该武器的配置并还原精通。旧配置只有在 GM 重新选择快捷项并保存时才启用替换。此改动沿用武器数据，不修改 CAT 或 dnd5e 代码。

本地 30001 实机 GM 验收使用构建 `9bb2c250cdbc96b10697f3b7ed1ee27cb88cc295540c51781960d71a51ef56df`。同一临时 PC 掌握弯刀和细剑。通过角色物品栏将弯刀设为致命后，弯刀无原生精通选项，真实重击的伤害骰包含一颗独立的 d8，攻击骰无原生精通。同一角色的细剑仍以侵扰攻击，并生成 CAT 的目标限定侵扰。弯刀切回自动跟随并保存后恢复迅击，清除 WMP 家规及原值暂存。CAT 设置始终为 `pc`。本次以真实攻击骰、重击伤害骰及 CAT 效果验证范围，未对目标应用伤害。原始记录见本地验收目录 `2026-11-23-wmp-replace-native-mastery`。

## 武器卡精通下拉框与英文来源

dnd5e 6.1.1 的武器详情从 `CONFIG.DND5E.weaponMasteries` 生成原生精通下拉框。本地 CPR Cauldron of Plentiful Resources 2.1.8+local.2 的模块 ID 是 `chris-premades`，随包只声明英语。其 `CHRISPREMADES.WeaponMasteries` 提供 Automatic、Brutal、Defending、Disarming、Entangling、Explode、Pull、两种 Scatter、Set、Sighted 等精通。Barrel、Burst Fire、Cumbersome、Loud、Magazine、Twinned Barrel 等复选项来自同一模块的火器属性词条。复查时应同时查看装包语言清单及是否有单独汉化覆盖。 [CPR 源码与语言目录](https://github.com/chrisk123999/chris-premades/tree/main/lang)

WMP 通过武器卡渲染钩子在该下拉框中加入「WMP 家规」。选择家规直接调用单武器替换，常规选项恢复系统配置。系统表单提交仍使用原生值，家规 ID 只参与 WMP 选择及配置。只对可编辑武器卡的在线 GM 提供此入口。

本地 30001 重启后验收构建 `4ff8ae4288e0f727f6a83a0cc5a02b9a29316e0553e880e33b2070375412e7b4`。真实武器卡「详情 → 精通」从迅击直接选致命，关闭重开仍保留，实际攻击无迅击，临时测试弯刀重击的伤害骰包含独立 d8。保持弯刀设为致命时，同角色的细剑照常在命中后触发 CAT 侵扰。回到同一武器卡下拉框选迅击，立即保存，关掉重开及文档字段读回都为迅击，WMP 配置与备存值均清除。实骰未应用伤害。验收原件存于本地 `2026-11-23-wmp-native-sheet-mastery`。CPR 完整条目与出处见[专项记录](2026-11-23-cpr-special-weapon-masteries.md)。
