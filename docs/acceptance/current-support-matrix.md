# Current Support Matrix

生成默认使用 Foundry Core **14.370**／dnd5e **6.0.6**。D&D 规则与正式生成以 2024 版为准。已迁出的通用 GM 模块与私有运维验收记录由独立私有仓维护。

## 生成与操作入口

| 目标 | dnd5e 投影 | 效果模式与验证范围 |
| --- | --- | --- |
| Foundry v12 | 4.3.9 | 显式选择 v12，支持 `core` 和 `modded-v12`。Actor／Item 经过结构验证。12.331／4.3.9 的旧运行记录只覆盖各自样本。 |
| Foundry v13 | 4.3.9 | 显式选择 v13，与 v12 共用投影和效果模式。已验证结构，运行时须按具体系统与模块组合验收。 |
| Foundry v14 | 6.0.6 | 默认投影为 14.370／6.0.6，支持 `core` 和 `modded-v14`。原生 Actor／Item JSON 可离线生成。旧 5.3.3 来源与验收记录保留原版本身份。 |

常规生成使用 `--fvtt-version 14 --effect-profile core --icon-mode off`。需要 v14 模组效果时，核对所选模块和版本。当前 `modded-v14` 参考 MIDI-QOL 14.6.7 与 DAE 14.6.5 的 6.x 接口，早期 5.3.3 的代表运行记录只适用于当时的组合。详见[原生 dnd5e 6 兼容](2026-11-13-native-dnd5e6.md)与[具体验收样本](current-corpus-matrix.md)。

| 入口 | 已覆盖范围 | 验收边界 |
| --- | --- | --- |
| CLI | 结构化中文 YAML／Markdown、英文 bestiary、单文件与合集，及分开的 AI Intake 入口。 | 来源对照、结果导出和 Foundry 运行时分别核验。已有 Actor 可以交付，检查状态仍单独保留；正式登记、覆盖和独立 Item 有各自门禁。见[生成和交付](2026-10-27-forge-generation-delivery-remediation.md)。 |
| Web | 上传、进度、Actor／Item 文件和批量 ZIP 下载，使用共享生成流程。默认服务仅监听本机。 | 公开或代理模式需要配置鉴权及可信代理。本地应用检查覆盖请求限制、并发和清理，公网基础设施需独立验收。见[Web 部署](../web-deployment.md)。 |
| JSON Forge 0.7.0 | Core 14.368 起的 14.x／dnd5e 6.0.6 起的 6.x 可进入运行时。0.7.0 开发构建在 14.371／6.1.2 验证过生物创建、能力库读写和跨模式预览。此前 14.370／6.0.6 系列已验本地代表创建、原生和 Midi 命中、重复豁免及重载。另有 14.370／6.1.1 的批次恢复和独立容器保存读回。 | GM 审核和世界写入分开。可读取和下载旧 5.3.3 生物包，采用到 6.x 时用留存来源重新生成。文字型 PDF 生物入口的实测绑定其原版本和样本，扫描件需另行转文字。见[原生兼容](2026-11-13-native-dnd5e6.md)、[PDF 验收](2026-10-31-forge-pdf-input.md)与[6.1.1 本地记录](2026-11-22-owned-modules-611-handbook.md)。 |

## Foundry 模块

| 模块 | 兼容性与已经取得的代表证据 | 限制 |
| --- | --- | --- |
| Blood Hunter 2024 | 内容包的投影身份为 14.368／6.0.2，主要验证组合为 14.370／6.0.6 系列。6.0.6 的代表实测覆盖四个临时 3 级新角色的职业／子职授予、重载与清理。 | 其他等级与选择组合、旧角色迁移、ActorDelta 和 Profane Soul 法术／契术位需要另验。见[模块说明](../../foundry-modules/fvtt-blood-hunter-2024/README.zh-CN.md)。 |
| Custom Conditions | 保留 14.364／5.3.3、14.368／5.3.3、14.368／6.0.5 的适配。原生 6 准入为 Core 14.368 起的 14.x／dnd5e 6.0.6 起的 6.x。14.368／6.0.6 验过 Addled、带参数 Frozen、管理器操作、重载和单 GM 的原生 HP／短休伤势链。14.370／6.1.1 另验 HUD 伤势层级和效果读回。 | 十九种状态的全部规则组合、复活结算与多人需要各自证据。见[模块说明](../../foundry-modules/fvtt-custom-conditions/README.zh-CN.md)与[6.1.1 本地记录](2026-11-22-owned-modules-611-handbook.md)。 |
| Homebrew Species | 默认内容目标 14.370／6.0.6。历史 14.368 候选保留 6.0.2 内容身份，Ogre 在 14.368／6.0.6 完成新角色与授予代表链。12.331／4.3.9 可构建静态候选。 | 新目标的 Intake 接受账本须按该版本核对，V12 候选尚无玩法验收。其余物种、ASI 分配、全等级和全部活动需要另验。见[模块说明](../../foundry-modules/fvtt-homebrew-species/README.zh-CN.md)。 |
| Weapon Mastery & Properties | 保留旧适配，原生 6 准入为 Core 14.368 起的 14.x／dnd5e 6.0.6 起的 6.x，需要正向 CC 原生武器效果能力。14.368／6.0.5 有不启用 Midi 的横扫子攻击实测。14.368／6.0.6 的单 GM 实测覆盖削弱预约后取消、真实 Club 命中伤害与缓速、重复提交只结算一次、重载。14.370／6.1.1 的缓速、侵扰、重击流血和横扫另有 Midi 代表实测。 | 清单的 `verified` 仍为 6.0.5。八精通全矩阵、所有版本配对、多角色权限及长时须另验。见[模块说明](../../foundry-modules/fvtt-weapon-mastery-properties/README.zh-CN.md)与[6.1.1 本地记录](2026-11-22-owned-modules-611-handbook.md)。 |
| Monster Spell Resolver | 原生 6 准入为 Core 14.368 起的 14.x／dnd5e 6.0.6 起的 6.x，兼容已列旧配对。0.1.7 在 14.368／6.0.6 对一个 Rat NPC 样本实测十个 owned 法术和十个 Cast 引用、一轮迷踪步原生使用流程中的 Midi 次数消耗、撤销回待解析与重载。14.368／6.0.5 有独立水合、撤销与重载记录。 | 生成阶段验证可移植清单；法术填充由目标世界解析器执行。14.368／6.0.6 的实测未覆盖真实传送落点、纯 Core-only、全部法术与活动、玩家或长时。见[模块说明](../../foundry-modules/monster-spell-resolver/README.zh-CN.md)。 |

来源、结构、世界读回和实际玩法各自记录结果。发布或升级后按目标版本与具体操作复验，已有的代表结果沿用各自的适用范围。见[来源核对方法](../generated-actor-verification.md)及[验收索引](README.md)。
