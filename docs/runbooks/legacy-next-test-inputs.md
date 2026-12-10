# ServerNext 历史回归测试输入

生成器仓保留历史输入清单、准备器、读取工具和转发补丁命令。已迁出的历史候选和补丁回归按 [Foundry 环境维护](foundry-environment-maintenance.md) 的仓库归属运行。

## 保存内容与身份

`tools/legacy-next-inputs/manifest.json` 列出 170 个输入文件的相对路径、大小和 SHA-256，总计 220,267,059 字节（约 210 MiB），另保留 Midi 固定提交的 Git 对象和原始索引。内容包括实际被测试读取的 Midi 源文件、TypeScript 5.7.3 编译器、dnd5e 6.0.2 分发源码、DAE 14.0.14 原包、Classpack 4.3.4 原包及两个离线合集、对照分析数据，以及外部模块的少量固定源文件。

原包、第三方源码、合集和私有分析数据保存在忽略的 `.local/legacy-next-test-inputs/data/`，不提交到仓库。清单、准备工具、定位器和说明随主线管理。只读取清单内的文件，不复制整棵旧工作树、世界、凭据、上传配置或历史操作日志。LevelDB 的数字命名 `.log` 是数据库状态文件，保留；`LOG`、`LOG.old`、`lost/` 与上传临时配置排除。

Midi 输入保留锁定提交 `4338eeab85041cd71b76ede36818e2265cbf06ae` 的对象及索引，未使用的上游工作文件以 skip-worktree 标记省略。实际测试仍能比较原始 Git blob、五个预期修改路径、源码 SHA 和当前 checkout 的补丁。不会复制来源仓库的远端配置、凭据或历史日志。

## 一次准备

在要接收输入的项目 checkout 根目录执行。来源必须是已经持有清单全部输入、身份匹配的绝对 Git checkout 路径；下面占位符需换成实际路径。

```powershell
bun run legacy-next-inputs:prepare -- --source-root '<含已核对输入的checkout绝对路径>'
bun run legacy-next-inputs:prepare -- --source-root '<含已核对输入的checkout绝对路径>' --apply
bun run legacy-next-inputs:prepare -- --check
```

第一条只读取和校验，返回计划；`--apply` 才在目标的 `.local/legacy-next-test-inputs/` 创建独立输入。写前验证全部来源哈希和 Git 身份，写后重新读回，全部一致才产生 `ready.json`。来源不会被修改。`--target-root '<接收checkout绝对路径>'` 可以显式指定接收目录。

准备器拒绝覆盖已有输入库。失败后保留来源和不带 ready 标记的部分目标，报告具体错误；不要强制删除或用已有 ready 标记掩盖失败。完整输入库可用 `--check` 校验，它不再读取旧来源。

## 当前 checkout 与新 worktree 使用

定位顺序是：非空的显式 `FVTT_LEGACY_NEXT_INPUT_ROOT` → 当前 checkout 的已准备库 → 同一 Git 仓库主 checkout 的已准备库 → 当前 checkout 原有缓存路径。环境变量为空时按默认查找。主工作区准备一次后，新建 sibling worktree 可以共享它，无须重新导入或指向旧迁移树。清单失配、不完整 ready 或目录链接越出保存 checkout 时停止，不能静默跳过。

本仓可检查输入工具。核对已准备库时，主工作区可直接使用校验命令，sibling worktree 可通过 `--target-root` 指定已准备库所在的 checkout。

```powershell
bun run test:legacy-next-inputs
bun run legacy-next-inputs:prepare -- --check
```

显式输入根是包含原相对路径的目录，准备库对应 `.local/legacy-next-test-inputs/data/`。历史路径是输入身份的一部分。补丁代码、锁定和回归说明从其所属仓库读取，私有来源与原包仍保存在 Git 外。

这些检查验证定位、清单字节和准备流程。历史功能回归与运行中 Foundry 的验收各自记录。
