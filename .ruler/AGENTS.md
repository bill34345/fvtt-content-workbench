# 项目约定

本仓库负责把中文 YAML/Markdown、英文 bestiary 和正式 Intake 文本转为 Foundry dnd5e Actor/Item JSON（默认输入输出：`obsidian/dnd数据转fvttjson/input`、`output`），并维护与之强耦合的 CLI、Web 与 Forge 模块。

## 仓库归属与按任务找资料

首次进入修改范围再读对应局部 `AGENTS.md` 或目标仓文档，不预加载无关资料。

| 范围 | 入口 |
|---|---|
| 解析、生成、workflow、Intake、采集、图片 | `packages/AGENTS.md` 与对应 package 的 `AGENTS.md` |
| CLI / Web | `apps/AGENTS.md`、`apps/cli/AGENTS.md`、`apps/web/AGENTS.md` |
| 本仓 Foundry 模块（Forge、Spell Resolver、Species、Blood Hunter、CC、WMP） | `foundry-modules/AGENTS.md` 与对应模块的 `AGENTS.md` |
| 通用自研 GM 跑团模块（14 个已迁入模块及新通用 Mod） | 私有仓 `I:\OpenCode\fvtt-gm-modules`（先读该仓 `AGENTS.md`，在对应仓及 sibling worktree 开发提交，继续在本项目交流） |
| Lab、资产、生产运维、私有维护记录与 MCP 就绪 | 私有仓 `I:\OpenCode\fvtt-foundry-ops`，先读该仓 `AGENTS.md` |
| 本仓工具 | `tools/AGENTS.md` |
| 第三方 Foundry/dnd5e/模块源码补丁 | 同级 `I:\OpenCode\foundry-compat-patches` |
| 中文 Babele 汉化维护 | `docs/runbooks/babele-zh-maintenance.md` → 独立项目 `I:\OpenCode\fvtt-babele-zh-maintenance` |
| Foundry 环境身份、dnd5e 升级复查、本地验收与 MCP 运维路由 | `docs/runbooks/foundry-environment-maintenance.md`、`docs/runbooks/foundry-mcp-readiness.md` |
| 系统版本跟随、跨模块排障与验证选型 | `docs/runbooks/dnd5e-version-following.md`、`docs/runbooks/foundry-v14-development-source-routing.md`、`docs/runbooks/development-feedback-loop.md` |

## 正式生成与规则基线

- **规则与版本**：D&D 规则解释、生成与验收一律以 2024 版官方规则为准；正式生成与自研 Mod 均默认 Core 14／dnd5e 6（投影 `14.370` / `6.0.6`，常规命令加 `--fvtt-version 14 --effect-profile core --icon-mode off`）。支持边界见 `docs/acceptance/current-support-matrix.md`。
- **正式管线与命名**：最终 JSON 走来源 → CLI/Web → `@fvtt-json-generator/workflows` → parser/generation → verifier，不手改最终 JSON。生物生成与检查分开（仅 AI 未正常返回阻断整只生成，候选照常交付不伪称 accepted；登记与覆盖边界独立，Item/Species 契约独立，见 `docs/acceptance/2026-10-27-forge-generation-delivery-remediation.md`）。生物名及独立特性/动作/物品名一律用 `中文 English`（空格分隔、不加括号）。
- **语义验收**：每次正式生成按 `docs/generated-actor-verification.md` 对照来源核验；schema、测试和 verifier 通过不代替语义或实机验收。

## 工作区、权限与协作

- **数据与开发隔离**：纯个人资料转换可在主工作区运行，输入输出放仓库外 `I:\OpenCode\fvttV12JsonGenerator-data`；修改仓库文件须从已提交 `master` 建唯一 sibling worktree 和 `codex/<timestamp>-<task-slug>` 分支（见 `docs/runbooks/worktree-development.md`），不自动 stash、提交或丢弃用户改动。
- **发布与清理**：commit、合并、push 与删除已有 tracked 文件须明确授权；不从其他 worktree 背后移动 `master`。收尾按 `docs/runbooks/worktree-development.md#5-清理` 清理本任务遗留物；凭据、Cookie、私钥、真实生产目标和未脱敏日志不入仓。
- **请求用户配合**：请用户操作前，先用一两句大白话说明要解决什么问题、为什么需要这一步，再给具体做法，不假定用户一直跟着上下文。
- **Chrome 与票据**：Chrome／Computer Use 按 `astra-orchestrator` 与官方 Chrome 连接器执行，不因会话未显 Chrome 项自动改用 Computer Use，遇 URL/安全策略拒绝即停不绕过。本项目浏览器 E2E 默认由 `gpt-6.1-terra / high` 在同轮检查各测试端的 Console 和 JavaScript 异常（含第三方模组），回执分列功能结果、异常与采集缺口，详见 `docs/runbooks/development-feedback-loop.md`。Matt Pocock 工程技能票据按 `docs/agents/issue-tracker.md` 放当前工作树 `.scratch/`。
- **外部模块调研**：结论落盘 `docs/reviews/<yyyy-mm-dd>-<slug>.md`；查"还有什么值得引入/本地化"先读最新记录（基准 `docs/reviews/2026-09-22-paid-module-evaluation.md`），取中等热度量化分档，`Untested` 不算可用。
- **旧层与索引**：旧 `src/`、`scripts/` 先找真实 owner，不在兼容层新增实现；GitNexus 用 `gitnexus analyze --index-only`，不向 `.ruler/` 追加内容；架构/整改账本按需查阅 `docs/remediation/`。

## 验证与维护

- **工具手册**：改动用户入口、输入输出、支持版本、操作步骤或安全限制时，按 `docs/runbooks/handbook-maintenance.md` 同步 `docs/handbook/`、记录 review、生成 `工具手册.html` 并过 `bun run handbook:check`（不缩小 watch 或盲刷指纹）。
- **安全测试**：用 `package.json` 包装入口，不手跑 `*:raw`。parser bug 留 fixture 回归，parser/generation/inference 改动跑局部 anti-overfit；小改跑最小受影响检查，全仓门禁留整合边界。本地、生产、长时验收分开汇报，不互相替代。
- **根说明治理**：`.ruler/AGENTS.md` 是根 `AGENTS.md` 唯一编辑源；提交前跑 `bun run agents:generate` 与 `bun run agents:check`。
- **常用入口**：`bun install --frozen-lockfile`、`bun run test`、`bun run ci:verify`、`bun run architecture:verify`、`bun run smoke:actor:offline`、`bun run verify:actor <source.md> <output.json>`。
