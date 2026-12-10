# Foundry 环境维护与源码归属

## 源码归属

| 工作 | 保存位置 |
| --- | --- |
| 与生成器／Forge 强耦合的模块 | 本仓维护 `fvtt-json-forge`、`monster-spell-resolver`、`fvtt-homebrew-species`、`fvtt-blood-hunter-2024`、`fvtt-custom-conditions`、`fvtt-weapon-mastery-properties`。开发入口见 [模块约定](../../foundry-modules/AGENTS.md)。 |
| 通用自研 GM 模块 | 私有仓 `I:\OpenCode\fvtt-gm-modules`。14 个已迁入模块及后续新通用 Mod 在该仓开发和测试，独立离线手册也在该仓。先读该仓 `AGENTS.md`。 |
| 通用 Foundry Ops、MCP 准备、生产运维与私有维护记录 | 私有仓 `I:\OpenCode\fvtt-foundry-ops`，先读该仓 `AGENTS.md`。 |
| 第三方 Foundry、dnd5e 或模块源码补丁及其构建和专用测试 | 同级 `foundry-compat-patches`，按对应上游版本维护。实例选择、安装、读回和联调走上述运维入口。 |
| 中文 Babele 译文、overlay 与汉化适配器 | `I:\OpenCode\fvtt-babele-zh-maintenance`，见[独立汉化项目](babele-zh-maintenance.md)。 |

## 环境身份

- `development` 是端口 30001 的开发环境。历史数据目录名 `server-mirror` 仍可能出现在开发配置里，实际角色以实例配置为准。
- `next` 是端口 30002 的本地实例。按所选任务和现场版本使用。
- 生产只读实例的连接方式和允许目标由私有运维仓维护。

操作前核对 PID、端口、实际应用和数据路径，以及现有使用者。旧资料里的 `mirror` 或 `production-mirror` 标签用于追溯。用 [MCP 准备步骤](foundry-mcp-readiness.md)核对当前环境。涉及包安装或升级时，使用为目标实例验过的本机维护入口，并遵守本项目的授权边界。

## 自研 Mod 的版本准入

Core 和 dnd5e 在模块支持的主版本内接受达到最低要求的版本。依赖模块检查最低版本、启用状态及实际使用的 API。单独记录验证过的环境和行为，保留历史证据适用范围。系统版本开发按 [版本跟随流程](dnd5e-version-following.md)执行。

## 本地验收与生产运维

- **dnd5e 升级前复查**：先读私有运维仓 `I:\OpenCode\fvtt-foundry-ops` 的 `docs/plans/foundry-environment-maintenance/assets.md`「系统升级默认复查项」，逐项核对已修行为和本地补丁，按影响复测；结项把本轮修复、已验版本和下次复测步骤补回该索引。
- **本地 v14 Lab 与世界复用**：按上文「环境身份」选目标；核对 PID、端口、路径和运行者后可自主测试。被他人占用则协调等待，不停止其进程，不复制另一套 Lab。Foundry Mod 常规验收复用 `30001 / cor-cotn`，使用本轮可清理的场景、角色和棋子；禁止自行在 Foundry 实例内新建测试世界。汉化验收复用适用的现有环境。
- **生产运维**须核对授权范围，先读私有仓 `I:\OpenCode\fvtt-foundry-ops` 的 `AGENTS.md`，再按该仓维护的目标、连接、登录和权限说明执行。生产写入须当次明确授权。本地与生产适用无备份约定。
- **复用非生产验收与测试隔离**：同一版 Mod 已在非生产完成功能验收时，部署到生产后只读回目标世界启用状态，复用非生产验收。Foundry/Chrome 工作不设固定总时长上限（单操作仍有超时，无新证据不重复尝试）；4 小时或长时测试仅在明确要求时执行。破坏性 fixture 的可写 app/data/world/evidence 仅放本次随机临时根，不用持久 Lab 或 reference cache。
