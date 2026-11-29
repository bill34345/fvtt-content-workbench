# 项目约定

## Agent skills

### Issue tracker

Matt Pocock 的工程技能发布规格、写票据或读取票据时，按[本地 Markdown tracker](docs/agents/issue-tracker.md)使用当前工作树的 `.scratch/`。

## 请求用户配合

- 请求用户做任何操作前，先用一两句大白话说明当前要解决什么问题、为什么需要这一步，再说具体怎么做。说明应让不了解前因后果、几个小时没看聊天的人也能独立看懂，不假定用户一直跟着代理的思路。例：“我现在要分清是网页本身卡，还是放在后台后浏览器减少了刷新。为了做这次对照，请把本地测试页切到前面。”

## 正式生成

本项目把中文 YAML/Markdown、英文 bestiary 和正式 Intake 接受的文本转换为 Foundry dnd5e Actor/Item JSON。工具默认来源与输出在 `obsidian/dnd数据转fvttjson/input`、`obsidian/dnd数据转fvttjson/output`。

- 涉及 D&D 的规则解释、资料选择、生成、开发、对照和验收，一律使用 2024 版 D&D 规则及对应官方资料作为规则基准。规则年份与 Foundry/dnd5e 软件版本分别核对，不以旧版规则或旧版 Actor 作为当前标准。
- 最终 JSON 必须走来源 → CLI/Web → `@fvtt-json-generator/workflows` → parser/generation → verifier，不手写或修补最终 JSON。生物生成与检查结论分开：只有AI没正常返回才能阻止整只Actor生成，其他问题不挡住产物获取或删掉已有能力；候选照常交付且不伪称accepted。正式登记和目标覆盖保持各自写入边界；Item/Species契约独立。用户原话与46项范围见`docs/acceptance/2026-10-27-forge-generation-delivery-remediation.md`。
- 生物名称，以及生物身上显示为独立栏位的所有特性（feature、action、reaction、bonus action等）和物品，必须使用 `中文 English`：中文后接一个空格和英文，中英文之间不加括号。保留来源英文名称用于检索及名称匹配。
- 正式资料生成默认采用 Core 14／dnd5e 6，固定投影为 Foundry `14.370` / dnd5e `6.0.6`。CLI、workflow 和 Web 默认 v14；显式兼容目标仍按支持范围使用。常规生成使用 `--fvtt-version 14 --effect-profile core --icon-mode off`。
- Foundry Mod 的实现与开发默认采用 Core 14／dnd5e 6；版本准入和已验范围按[自研 Mod 的版本准入](docs/runbooks/foundry-environment-maintenance.md#自研-mod-的版本准入)核对。
- 系统版本相关开发按 `docs/runbooks/dnd5e-version-following.md`，对照精确版本源码和已验范围。保留旧版本证据的原身份；版本声明不代替实机验收。
- 每次升级 dnd5e 系统前，先读私用维护分支 `local/foundry-maintenance` 的 `docs/plans/foundry-environment-maintenance/assets.md`「系统升级默认复查项」，逐项核对已修行为和本地补丁，按影响复测。结项把本轮修复、已验版本和下次复测步骤补回该索引。
- 每次正式生成都按 `docs/generated-actor-verification.md` 对照来源；schema、测试和 verifier 通过不能代替语义验收。

## 工作区与权限

- 只读与仅使用现有工具的个人资料转换可在主工作区进行。个人输入、生成结果及相关诊断存放在仓库外固定目录 `I:\OpenCode\fvttV12JsonGenerator-data`，不创建 worktree，不纳入 Git；布局与命令见 `docs/runbooks/worktree-development.md` 的“纯资料转换”。
- 修改仓库代码、提示词、配置、模板、测试或文档时，按 `docs/runbooks/worktree-development.md` 使用唯一 sibling worktree 和 `codex/<timestamp>-<task-slug>` 分支；先查 status/worktree，从已提交 master 建立。若依赖主区未提交成果，交由用户决定如何整合；不自动 stash、提交或丢弃用户改动。
- commit、合并和 push 需要明确发布授权。发布前确认主索引为空、改动与既有 dirty/untracked 路径不重叠且用户基线可保持；不从其他 worktree 背后移动 master。
- 任务收尾时主动盘点并清理本任务产生的本地遗留物。先核对绝对路径和归属，保留交付物与需要留存的证据。本任务 worktree 已合入本地目标分支、没有独有内容且无人使用时移除，无需等待 push。核对步骤见[工作区收尾](docs/runbooks/worktree-development.md#5-清理)。
- 已有 tracked 文件的删除需明确授权。未知既有 untracked 文件保留。清理遵守全局禁止强制删除规则。
- 本机和线上不创建备份，不以副本、隐藏目录或回滚目录绕过。已授权生产操作不以在线人数为零作门槛；记录目标、前后清单、SHA-256、进程、端口与日志。失败时停止并报告，等待新的修复授权。
- 本地 v14 Lab 按[环境身份](docs/runbooks/foundry-environment-maintenance.md#环境身份)选择；核对 PID、端口、路径和运行者后可自主测试。被他人占用则协调等待，不停止其进程，不复制另一套 Lab。世界选择与恢复见 `tools/foundry-ops/AGENTS.md`。
- Foundry Mod 常规验收复用 `30001 / cor-cotn`，使用本轮可清理的场景、角色和棋子。禁止自行在 Foundry 实例内新建测试世界。30003 默认指 `127.0.0.2:30003`，转发线上 8080，供生产只读 MCP 使用。汉化验收复用适用的现有环境。
- 生产 GM 登录走 `http://127.0.0.2:30003/join`。30003 是线上 8080 的本机转发入口。先核对目标世界，再从 Windows 凭据管理器通过 `H:/CodexData/private-tools/foundry-gm-credential.py` 读取该世界的生产 GM 凭据，自行登录。可用 `metadata` 检查条目，用 `read-for-login` 在执行器进程内捕获凭据。登录工具受阻时报告具体卡点，凭据留在本机，不要求用户重复提供登录方式或代为登录。
- 同一版 Mod 已在非生产环境完成功能验收时，部署到线上 8080 后只读回目标世界的模组启用状态，复用非生产验收。确认已启用后再按[工作区收尾](docs/runbooks/worktree-development.md#5-清理)处理。
- 生产只允许已授权的远程 `8080`，`51020` 只读。生产 inventory/acquire 无需逐次询问，但须核对目标并使用 `--apply`、`--allow-production-read` 和外部 `FVTT_OPS_PRODUCTION_*` 配置。生产写入需当次明确授权；不得直接编辑运行中世界 LevelDB、升级 Foundry/dnd5e 或触碰未授权实例。
- Foundry、Chrome 工作不设固定总时长上限；单操作仍有超时，无新证据不重复尝试。四小时或其他长时测试仅在用户明确要求相应长时验收时运行。破坏性 fixture 的可写 app/data/world/backup/evidence 仅在本次随机临时根，不能使用持久 Lab 或 reference cache。
- 凭据、Cookie、浏览器 profile、私钥、真实生产目标和未脱敏日志不进入仓库、fixture 或报告。

## 按任务找资料

首次进入修改范围读取适用局部 AGENTS；已读且未变的不重复读。不预先加载所有资料。

| 范围 | 入口 |
|---|---|
| 解析、生成、workflow、Intake、采集、图片 | `packages/AGENTS.md` 与对应 package 的 AGENTS |
| CLI / Web | `apps/AGENTS.md`、`apps/cli/AGENTS.md`、`apps/web/AGENTS.md` |
| Foundry 模块 | `foundry-modules/AGENTS.md` 与模块自己的 AGENTS |
| Foundry／dnd5e／Mod 升级、补丁归属、环境维护 | `docs/runbooks/foundry-environment-maintenance.md`，按源码归属选择工作区并核对本机维护记录 |
| 中文 Babele 补丁维护、更新上游汉化、合并自有译文 | `docs/runbooks/babele-zh-maintenance.md`，实际维护项目为 `I:\OpenCode\fvtt-babele-zh-maintenance`；先读取该项目 AGENTS 与架构后在对应目录执行，继续使用当前 Codex 项目交流 |
| Lab、资产和运维 | `tools/AGENTS.md`、`tools/foundry-ops/AGENTS.md` |
| 通过开发环境或 Next MCP 开发或验收 | `docs/runbooks/foundry-mcp-readiness.md`：准备所选实例与任务专用 GM 页，实际读回世界后判定连接就绪 |
| 新外部接口、跨模块/版本/客户端、迁移、重复失败 | `docs/runbooks/development-feedback-loop.md` |

- 影响产品含义、验收出口、功能归属或写入授权的歧义先向用户澄清，之后才执行依赖该选择的工作；可查的技术事实先调查，可逆实现细节自行决定。已有明确授权不重复索取。
- 陌生集成接口及用户指定借鉴的方向，先把精确版本来源转成接口事实、适配差异和最小反证检查；已有证据可复用，不以列链接代替验证。外部来源缺失时从最小真实链与竞争假设开始，不无限猜测。
- 同一失败连续两次无新证据时，停止原路重试，先区分工具、前置、协议、业务、证据与授权问题。复杂任务派发前核对绝对路径、候选身份、前置检查结果和工具最小往返；失败检查不能被后续命令的成功退出掩盖。
- Chrome 和 Computer Use 操作按 `astra-orchestrator` 选择执行器。普通 Chrome 工作复用独立执行任务。从正常界面触发功能并检查结果（包括确认现有行为）走 Chrome E2E 路线。派发后由执行器读取最新实际 `turn_context` 核对模型、effort 与权限，配置变更后保存新收据；完成的浏览器证据在客户端与目标未变时可复用。不同配置的耗时/token记录标明比较边界，不预先宣称提速；用户后续明确指定时遵从。
- 在 Chrome 页面进行的测试直接使用当前官方 Chrome 连接器创建和操作拥有的 tab。会话未显示 Chrome 技能项或只有通用执行工具时，先核对当前官方组件、配置及标准连接能力，不据此自动改用 Computer Use；独立执行任务不改变工具选择。保留 URL／网站许可及安全检查，明确拒绝时停止对应动作，按正式接口排障，不换通道绕过。

- 当前支持范围：`docs/acceptance/current-support-matrix.md`。
- 版本相关开发：`docs/runbooks/foundry-v14-development-source-routing.md`；结论对照 tracked provenance、完整 reference cache 或精确版本源码。Context7、官方 API、CLI、模板和 MCP 按需要选用，不要求全套调用，也不凭“最新版”推断行为。
- 整改任务读 `docs/remediation/2026-07-15-project-hardening/EXECPLAN.md`；架构重组读 `docs/plans/2026-07-31-project-classification-and-architecture-reorganization.md` 和 `docs/remediation/2026-07-31-architecture-reorganization/EXECUTION_LEDGER.md`，同步相关进度与剩余工作。
- 旧 `src/`、`scripts/` 先定位真实 owner，不在兼容层新增实现。项目理解可维护本地 `.pui/` 缓存，不扩大源码修改授权；GitNexus 索引用 `gitnexus analyze --index-only`，不向 Ruler 根说明追加内容。

## 外部调研与待判断本地化

- 外部 Foundry 模块、系统版本或同类工具的调研结论必须落盘到 `docs/reviews/<yyyy-mm-dd>-<slug>.md`，写清分层结论、待判断本地化清单、新候选复查步骤和数据来源；不做只停留在对话里的一次性结论。
- 用户问"还有什么值得引入或本地化的外部模块"时，先读该主题最新的 `docs/reviews/` 记录，再按记录里的复查步骤核实新候选；不重新调研已记录项。截至 2026-09-22 的基准是 `docs/reviews/2026-09-22-paid-module-evaluation.md`。
- 记录中的"待判断本地化"项进入该文件待办清单；状态口径与 `docs/acceptance/foundry-v14-module-health.md` 绑定，`Untested` 不算可用，manifest 兼容声明和测试通过都不等于运行与语义验收。
- 调研口径：避开最热门对象，取中等热度并用可量化信号分档；热门项只作一句话对照并说明取舍理由。

## 验证与维护

变更用户可执行入口、输入或输出、支持版本、操作步骤或安全限制时，同步维护 `docs/handbook/`，人工核对后记录 review 并生成根 `工具手册.html`，与功能一起合并。仅内部实现、测试或重构先核对这些用户信息是否改变并记录具体结论；若既有 `watch` 在本次必需的 `handbook:check` 或本地综合检查中报 stale，仍须人工核对受影响条目、更新 review 并生成页面，不要求改写已经正确的说明。保留现有目录覆盖和合并前后的 `bun run handbook:check`，不缩小 watch 或盲目刷新指纹绕过核对。步骤见 `docs/runbooks/handbook-maintenance.md`。

授权范围内的本地安全测试可直接运行、修复本次失败并重跑受影响检查。小改直接使用已有安全入口；先选能回答本次变化或失败的局部检查，再按实际接口影响补真实行为。纯文档/指令只核对文义、引用、作用域和生成一致性。全仓综合检查、覆盖率与跨模块矩阵在明确整合边界或对应影响下执行，不作为每次局部修复、报告更新或工具恢复的默认后续。具体选择、工具不适配与证据复用见 `docs/runbooks/development-feedback-loop.md`。

parser bug 保留 fixture 回归，结构变化用 `assertEqualStructure()` 或更严格检查；parser/generation/inference 变化执行局部 anti-overfit。测试使用 `package.json` 安全包装入口，不手动运行内部 `*:raw`。来源语义和受影响 runtime 门禁继续执行，通过的共同检查不因多层文档重复运行。

关键入口：`bun install --frozen-lockfile`、`bun run test`、`bun run ci:verify`、`bun run architecture:verify`、`bun run smoke:actor:offline`、`bun run verify:actor <source.md> <output.json>`；参数替换为本次真实来源和正式输出。

`.ruler/AGENTS.md` 是根说明唯一编辑源，根 `AGENTS.md` 只由锁定 Ruler 生成；局部 AGENTS 直接维护且不复制全局规则。提交前运行 `bun run agents:generate` 与 `bun run agents:check`，核对最终文义与链接。教程放 README，操作步骤放 runbook，长期进度放 ExecPlan/Ledger，按需复用流程放 Skill。

汇报实际执行的检查、来源/视觉/运行时证据和未完成层级；本地、生产、长时接受不互相替代。发现语义失败时修正结论和结果，不能用测试绿色掩盖。
