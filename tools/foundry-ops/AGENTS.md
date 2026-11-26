# Foundry Ops / Foundry 运维工具规则

## 这个功能是做什么的

本目录统一管理项目本地 Foundry 测试环境、资产范围盘点、离线世界审计/候选迁移，以及带机械保护的生产只读盘点。它不生成 Actor JSON，也不是 Foundry 浏览器模块。`F:\FoundryLab\foundry-v14` 是本地 v14 集成测试环境；唯一生产环境是远程服务器的 8080 Foundry 实例。

## 权限分类

- `read-only`：只读取目标；生产读取无需逐次对话授权，但仍需 `--apply`、`--allow-production-read`、外部 `FVTT_OPS_PRODUCTION_*` 配置和目标身份核对。
- `local-mutation`：只在精确本地目标生成报告、缓存、快照或修改测试镜像。
- `offline-world mutation`：只处理停止状态、精确授权的离线世界副本，不代表修改生产；不创建备份。
- `production-mutation`：统一 CLI 故意不提供执行入口；必须有另行批准的 runbook，并在进入安装、重启、world hydration、迁移、LevelDB 或其他写入前取得当次明确授权。

## 路径与数据安全

- 配置入口是 `tools/foundry-ops/src/config.ts`；使用 `FVTT_OPS_LAB_ROOT`、`FVTT_OPS_EVIDENCE_ROOT`、`FVTT_OPS_BACKUP_ROOT`，不得重新写死仓库旧 `.local/foundry-v14`。
- 持久开发环境按[环境身份](../../docs/runbooks/foundry-environment-maintenance.md#环境身份)及操作者的实际配置核对。包安装和实例维护走目标已验证的本机入口；历史版本和路径用于追溯。普通自动测试使用随机临时根，保留持久 Lab 的 app/data/world 目录。
- 使用真实角色、场景、物品和合集时，从本机维护记录确认开发世界。干净隔离、模块组合、迁移／恢复、故障注入和污染性测试复用已有的矩阵世界，或使用随机临时沙箱。修改持久世界中的既有文档前记录原值，结束后恢复；临时对象须可追踪并清理。已有参与者占用时协调使用。
- 破坏性 fixture 的可变 app、data、world、backup 和 evidence 必须全部位于该测试创建的随机临时根。测试可以通过 `resolveConfiguredClassicLevelEntry()` 只读加载 F 盘 Foundry 的 `classic-level`，但数据库位置必须留在临时根；不得复制整套 Foundry 充当 fixture。
- 拒绝磁盘根、仓库根、链接/junction/reparse point、路径逃逸和身份不明的非空目标。
- inventory、scope 和 migration-plan 报告不构成复制、移动、切换或删除授权；理论重复体积也不是删除建议。
- 不扫描或导出浏览器 profile、Cookie、credentials、私钥和 Foundry `Config` 中的敏感内容；允许的配置迁移必须单独盘点和逐文件核对。
- 世界写操作要求精确世界身份和当次明确授权；不直接编辑运行中的 LevelDB，失败时停止并报告，不创建备份或回滚副本。

## 命令与验证

- 每批测试先核对根 `README.md`“本地开发与检查”指定的 Bun 版本，并使本次命令及其子进程沿用同一运行时；环境未变时复用该检查。运行时自身崩溃按工具问题处理，先纠正版本／环境，不在相同条件下重跑整套测试。
- 测试配置使用 `createHermeticLabConfig()`，默认不继承 Windows 用户级 `FVTT_OPS_*`。`bun run test:foundry-ops`、`bun run test:foundry-lab` 和 `bun run ci:verify` 都会先创建随机 Windows 临时沙箱，把所有可写根限制在沙箱内，清除 `FVTT_OPS_PRODUCTION_*`，只把 F 盘 `classic-level` 作为只读依赖传入，并在结束时严格校验后清理沙箱。
- `bun run test-isolation:check` 静态检查 Foundry 测试是否显式使用隔离配置；`*:raw` 仅供安全包装器内部调用，不得直接作为人工测试入口。
- 查看权限目录：`bun run foundry:ops catalog`
- 工具测试：`bun run test:foundry-ops`
- Foundry Lab 聚焦测试：`bun run test:foundry-lab`
- 类型与依赖：`bun run typecheck:tools`、`bun run architecture:verify`
- 涉及真实目标时，先运行对应 catalog/dry-run/plan；报告实际目标、读写范围和未执行动作。

## 长时间与生产边界

- 由操作者维护的常驻开发服务供多轮 E2E 复用。E2E 核对身份，使用该服务并清理本轮测试对象；需要停服安装时与运行者协调。常驻到关机的范围以现有操作者授权为准。
- 真实会话或长时验收沿用根说明的明确授权边界，记录实际时长与会话证据；离线收据、工具回归和短时结果不能关闭长时接受门禁。
- “生产”只指远程服务器 8080 Foundry；F 盘 Lab 验收属于本地集成测试，不能替代远程 8080 的生产接受，也不得因此自动连接远端。
- 生产只读返回与基线不同（当前已知 234 vs 249）必须视为独立漂移调查；不得为了让检查变绿直接改 expected count。
- 本地迁移、短时启动或资产 hash 对账不能证明生产清单正确，也不能关闭“四小时 Session Monitor 真实会话验收”（内部记录号 `MON-001`）或其他真实会话验收。

## 完成标准

- 命令分类、目标、权限和 fail-closed 行为有聚焦测试。
- 真实操作有精确路径和事后状态证据；生产只读记录机械门禁与读取范围，任何写入另有当次授权和核对证据，不创建备份。
- 明确区分“生成计划”“完成复制”“完成切换”“删除旧副本”“生产验收”，不得用前一步替代后一步。

## 用户明确授权的无备份运维规则（2026-08-13）

- 用户明确要求本地和线上任何任务都不创建备份，也不把在线人数为零作为已授权生产操作的前置条件。报告必须记录实际目标、文件清单、SHA-256、进程、端口、世界和日志结果。
- 该规则不扩大授权：不得扩展到未授权目标、运行中的 LevelDB 直接编辑或 Foundry/dnd5e 升级；生产写入仍需要当次明确授权和精确目标核对。
- 不保留旧副本，不使用隐藏目录、临时复制或回滚目录变相备份。失败时停止并报告，等待新的明确修复授权。
