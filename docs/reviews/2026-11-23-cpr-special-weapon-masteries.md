# CPR 特殊武器精通与汉化来源

在 30001 核对 CPR Cauldron of Plentiful Resources `chris-premades 2.1.8+local.2`、CAT `0.1.9+local.1` 及 dnd5e 6.1.1。精通由 CPR 提供，CAT 在符合条件的攻击或移动工作流中运行对应规则。以下是当前安装包的行为，通过随包 source map 对照。未逐项执行这些第三方精通。

CPR 的发布记录把精通来源分为 Valda's Gunslinger、Grim Hollow 和 Northlands。它们属于 D&D 2024 框架中的第三方扩展。 [CPR 发布记录](https://github.com/chrisk123999/chris-premades/releases/tag/2.1.6) · [D&D 2024 官方精通概览](https://www.dndbeyond.com/posts/1742-your-guide-to-weapon-mastery-in-the-2024-players)

## Valda's Gunslinger

| 菜单名 | 这版 CPR 的行为 |
| --- | --- |
| Automatic | 选择用两次带劣势的攻击代替一次。第二次沿用原活动和目标。 |
| Explode | 每回合可把一次攻击换成正常射程内一点的爆炸。半径 5 尺，敏捷豁免，成功伤害减半。DC 取力量与敏捷的豁免 DC 中较高者，伤害以武器基础骰式为准。 |
| Scatter (Valda's Spire) | 远程攻击移除近身敌人造成的劣势。 |
| Sighted | 远程攻击移除长距离造成的劣势。长距离命中时可选伤害骰重掷，并使用新结果。 |

[Mage Hand Press 2024 更新](https://magehandpress.com/2026/01/free-2024-valdas-class-update/) · [Automatic 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/automatic.mjs) · [Explode 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/explode.mjs) · [Scatter 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/scatterVSoS.mjs) · [Sighted 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/sighted.mjs)

## Grim Hollow

| 菜单名 | 这版 CPR 的行为 |
| --- | --- |
| Brutal | 重击门槛降低 1，通常自然 19 或 20 重击。命中重击时额外加入一颗与武器基础伤害骰同面的骰，这一颗按一次计算。 |
| Defending | 装备该武器、近战攻击本来会命中时，可以花反应为这次结算增加 `1d4` AC。 |
| Disarming | 命中持武器目标后花附赠动作，双方用攻击加值作 d20 对抗。攻击方胜时目标解除所选武器的装备状态。对抗骰为自然 20 且获胜时可选择接住并装备。 |
| Entangling | 命中大型或更小的目标后花附赠动作。目标作敏捷豁免，DC 为 `10 + 攻击者熟练加值`，失败则被擒抱。维持这一擒抱时同一把武器只能攻击被擒抱目标。 |
| Scatter (Grim Hollow) | 命中后，目标周围的其他生物受到同类型的 `1 + 敏捷调整值` 伤害，最低 2。半径默认 5 尺，可按武器配置，包含友方。 |
| Set | 敌人从范围外进入武器触及距离时，可花反应打它一次。CPR 会跳过 CAT 标记的强制移动。 |
| Strong-Draw | 力量低于 13 时攻击有劣势。命中时也计入未用于攻击的力量或敏捷调整值。例如用敏捷攻击时另加力量调整值。 |
| Swift | 失手后，在自己下回合结束前用同一把武器再次攻击同一目标，可获优势。用掉这次效果的攻击命中时另加 `1d4` 伤害。 |

[Ghostfire 资料来源](https://marketplace.dndbeyond.com/rulebooks/DBCMZU4R2) · [Brutal 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/brutal.mjs) · [Scatter 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/scatterGHPG.mjs) · [Swift 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/swift.mjs)

## Northlands

| 菜单名 | 这版 CPR 的行为 |
| --- | --- |
| Pull | 命中距自己超过 5 尺且体型为大型或更小的目标时，可拉近 5 尺，随后还可选择自己后退 5 尺。 |

[Kobold Press Northlands Worldbook](https://koboldpress.com/kpstore/product/preorder-northlands-worldbook-5-5e-ddpdf/) · [Pull 实现](https://raw.githubusercontent.com/chrisk123999/chris-premades/2.1.8/scripts/macros/weaponMasteries/pull.mjs)

## 语言与复查

本地 CPR 的 `module.json` 只声明 `en` 和 `lang/en.json`。这些菜单项使用独立的 `CHRISPREMADES.WeaponMasteries` 词条，普通 dnd5e 八项精通使用 `DND5E` 词条。已检查本地 `zzz_mod_chn`、`5e_chn`、`dnd-simplified-chinese-babele-patch`、`translate-all` 的静态语言文件，未发现上述典型 CPR 键的中文覆盖。截图中的 Barrel、Burst Fire、Twinned Barrel 等来自 CPR 的火器属性词条，语言归属相同。 [CPR 语言目录](https://github.com/chrisk123999/chris-premades/tree/main/lang)

待判断本地化内容包括 13 项精通的标签、触发提示和配置名称，以及同一来源的火器属性。此轮核对资料和行为说明，未修改 CPR 或汉化模块。升级时复查装包 language 声明、`CHRISPREMADES.WeaponMasteries` 和翻译覆盖，再用中文 GM 武器详情读回显示。如要宣称某项 CPR 自动化已接受，需单独验证它在所选 CAT 版本中的真实触发。

本地源证据为 CPR `dist/main.js.map` 内的 13 个 `scripts/macros/weaponMasteries/*.mjs`，SHA-256 `e975885001aa8507a0d396f2aee12c0c2eb3de21245bd8b05c55925afba67164`。CAT `dist/main.js.map` 中的 `workflowUtils.mjs` 确认重击门槛与重掷；dnd5e 的 `sourceEnd` 到期逻辑及语言键用于核对 Swift。
