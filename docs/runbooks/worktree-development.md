# 短寿命 Worktree 开发与发布

修改仓库代码、提示词、配置、模板、测试或文档，以及相关构建、测试和 topic commit，使用独立 worktree。只读审计与仅使用现有工具的个人资料转换可以留在主工作区。

## 纯资料转换

个人资料统一保存在仓库外的固定目录 `I:\OpenCode\fvttV12JsonGenerator-data`。每只生物按名称建立子目录，保存来源和生成结果；有用的诊断也放在对应目录，不纳入 Git：

```text
I:\OpenCode\fvttV12JsonGenerator-data\
  creatures\
    <creature-slug>\
      source.md
      actor.json
```

在主工作区复用现有程序和依赖，显式指定仓库外的输入与输出。将 `<creature-slug>` 替换为本次生物名称，并先准备好来源 `source.md`：

```powershell
Set-Location 'I:\OpenCode\fvttV12JsonGenerator'
$taskData = 'I:\OpenCode\fvttV12JsonGenerator-data\creatures\<creature-slug>'
bun run src/index.ts "$taskData\source.md" -o "$taskData\actor.json" --fvtt-version 14 --effect-profile core --icon-mode off
bun run verify:actor "$taskData\source.md" "$taskData\actor.json"
```

这类任务不创建 worktree 或分支。工具原有默认路径不变；来源 → CLI/Web → workflow → parser/generation → verifier 的生成链和来源语义核对继续执行。目标版本与效果模式仍遵从任务要求。

转换中发现工具问题时，保留本地输入、产物和诊断；需要修改仓库实现时，再按下面的开发流程处理。个人转换资料不因工具修复而自动纳入 Git，回归 fixture 单独按开发范围维护。

## 1. 建立可靠基线

在主仓库只读检查：

```powershell
git status --short --branch
git worktree list --porcelain
git rev-parse --verify master
```

先判断任务是否依赖主工作区未提交成果：

- 不依赖：从当前已提交 `master` 创建 worktree。
- 依赖：停止并向用户说明重叠文件；等待用户决定如何把成果整理为已提交基线。不得自动 stash、自动提交、复制整棵脏工作区或从旧 `HEAD` 假装获得最新实现。

## 2. 创建唯一 worktree

`<task-slug>` 使用简短的小写 ASCII 与连字符；时间戳防止复用未知分支或路径。

```powershell
$repo = (git rev-parse --show-toplevel).Trim()
$parent = Split-Path -Parent $repo
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$taskSlug = '<task-slug>'
$name = "$stamp-$taskSlug"
$worktreeRoot = Join-Path $parent 'fvttV12JsonGenerator-worktrees'
$worktreePath = Join-Path $worktreeRoot $name
$branch = "codex/$name"

if (-not (Test-Path -LiteralPath $worktreeRoot)) {
  New-Item -ItemType Directory -Path $worktreeRoot | Out-Null
}
git worktree add -b $branch $worktreePath master
```

创建后确认 `git -C $worktreePath status --short --branch` 只显示新 topic 分支。修改任何子目录前，在新 worktree 中读取根及最近的局部 `AGENTS.md`。

## 3. 开发和验证

- 仓库修改及其构建、测试只在 topic worktree 进行；纯资料转换按上节复用主工作区并写入仓库外目录。
- 只暂存任务范围内路径；不使用 broad staging。
- 记录相关 focused checks、完整门禁和人工语义样本。机械绿色不能替代真实验收。
- 用户尚未授权发布时，不 commit、merge 或 push。

## 4. 按实际授权提交、合并和推送

先确认本次授权覆盖哪些操作，再执行对应步骤。环境升级的必要本地提交和合并按[用户确认的维护口径](foundry-environment-maintenance.md)执行；其他任务沿当次授权。仅获本地提交合并范围时执行下列1–6，push由明确包含该操作的授权覆盖：

1. 在 topic worktree 按意图 commit。
2. 获取最新 `master` 状态；若 topic 已落后，在 topic worktree 吸收 `master`、解决冲突并重跑相关验证。
3. 在主工作区记录基线：

   ```powershell
   git status --porcelain=v1 -uall
   git diff --binary
   git diff --cached --binary
   git diff --name-only master...<topic-branch>
   ```

4. 主索引非空、topic 改动与既有 tracked/untracked 路径重叠，或无法证明 merge 后原基线不变时，停止并报告；不得 stash、自动提交用户改动或在另一 worktree 背后移动 `master` ref。
5. 安全时在主工作区执行 fast-forward：`git merge --ff-only <topic-branch>`。若不能 fast-forward，回到 topic worktree 完成受控整合和重验，不在脏主树即兴 merge。
6. 重新采集主工作区 status/diff/untracked，证明发布前用户基线逐字节保持不变。
7. 整个待发范围已获准发布且其中每笔提交均可公开时，从本地 `master` 执行 `git push origin master`，然后核对两边提交编号。只获准发布部分改动或某个已审核的完整文件树时，按下文选择发布入口。仅本地收口时，报告已合入的提交和推送状态。

### 共享主线与定向发布

本地 `master` 与 `origin/master` 共用产品代码和可复用工具。新功能从本地 `master` 开分支，验证后合回本地。机器配置、私有资料和具体环境记录保存在操作者的私用目录或私用维护分支中。需要发布时合入已核对的共享改动；私用分支的历史留在本地。

在主工作区安装一次推送前检查。关联 worktree 共用该检查，已有其他 Git 钩子保留。推送到 `origin/master` 时，检查逐笔扫描新增可达提交的完整文件树。较早提交中的私有内容即使随后删除，仍会触发拒绝。通过检查的本地 `master` 可以用原提交编号快进。按提交定向发布需要支持 `merge-tree --merge-base` 的 Git。

```powershell
bun run publish:github -- install --apply
```

仅获准发布部分已合入提交时，用定向发布入口。按依赖顺序填写获准公开的普通提交编号。第一行预览文件范围，第二行才推送到 GitHub。定向发布会在公开基线上生成新编号，整批使用普通推送可维持双方历史一致。

```powershell
bun run publish:github -- <提交编号>...
bun run publish:github -- <提交编号>... --apply
```

命令检查每笔来源已合入本地 `master`，只在最新 `origin/master` 上重放选中的改动。推送前检查会重新验证提交来源、文件内容和远端快进关系。推送成功会读回远端提交编号。

有冲突时，命令列出冲突文件。可以在从公开基线建立的临时 worktree 中拣取该提交、解决冲突并提交，然后核对这笔提交相对公开基线的 diff。按下面的格式把解决结果与本地来源一起交给发布命令。工具比对解决结果使用的公开基线，并要求每个非冲突文件的内容都与自动移植一致。冲突文件里的具体取舍由解决冲突的人核对。多笔同发时，解决结果应基于该笔之前已选改动合成的文件版本。

```powershell
bun run publish:github -- <本地提交编号>=<解决后提交编号>
```

本地历史含私有提交，而某个已合入本地 `master` 的完整文件树获准公开时，使用快照发布。工具核对来源与文件树，以最新 `origin/master` 为唯一父提交生成快照。先预览相对公开基线的新增、修改和删除，再在明确获准后执行预览给出的命令，使用 `--parent` 传入完整父提交 SHA。远端父提交变化后须重新预览。快照的完整文件树与来源精确一致，请确认预览中需要保留的远端文件没有被列为删除。每次推送只包含该快照提交。

```powershell
bun run publish:github -- snapshot <已审核提交编号> [--message <提交说明>]
bun run publish:github -- snapshot <已审核提交编号> [--message <提交说明>] --parent <预览给出的完整父提交SHA> --apply
```

也可单独运行 `bun run hygiene:repository` 检查暂存区，或用 `bun run hygiene:repository -- --tree <ref>` 核对指定文件树。回归测试使用本机临时仓库和临时裸远端，覆盖干净历史直推、私有历史拒绝、定向发布及冲突解决，也核对快照的父提交、树哈希和远端结果。

```powershell
bun run test -- src/tools/__tests__/publishGithub.test.ts --max-concurrency 1
```

变更用户可执行入口、输入或输出、支持版本、操作步骤或安全限制时，topic 必须包含同步更新的中文工具条目、人工核对记录与生成的根 `工具手册.html`。内部实现、测试或重构先核对这些用户信息并记录结论；既有 watch 在本次必需的手册检查或 CI 中报 stale 时，仍须人工核对受影响条目、更新 review 和页面，不要求改写正确的说明，也不缩小目录覆盖。合并前通过 `bun run handbook:check`；合并后在 master 再次运行同一检查，打开受影响条目核对本次功能。若合并引入新的实现组合，回到 topic 核对并重新生成，不在主工作区即兴修补手册。完整维护步骤见 [手册维护流程](handbook-maintenance.md)。

`<topic-branch>` 是本任务创建的完整 `codex/<timestamp>-<task-slug>` 名称，不得用模糊分支名替代。

## 5. 清理

任务收尾时主动盘点本任务留下的本地文件，包括工作区、输出目录和系统临时目录里的验证产物、临时依赖和工作副本。核对绝对路径与归属，清理本任务的临时产物，保留交付物、需要留存的证据和未知既有内容。`git status` clean 只覆盖 Git 工作状态；主线有类似实现只说明后继能力存在，两者均不能证明整棵目录的内容可删。

对精确 worktree 范围分别判断四类内容：

| 内容 | 必要证据 |
| --- | --- |
| 已提交内容 | 固定 HEAD、保留仓库／branch 或 tag／目标 commit，核实对象可读及祖先关系。以任务的本地目标分支核对合入关系。 |
| tracked dirty | 暂存区与工作区分别列出路径和版本，逐项写处置、可恢复位置并读回原字节；暂存版本不能被工作区新版本替代。删除、冲突、文件模式／链接等差异另保留意图证据，未解决则保持未知。 |
| untracked | 清点精确文件；需保留的内容逐项读回外部现存位置或可达 Git 文件，不能因未跟踪就判废。 |
| ignored | 包括 `.local` 中的合同、原始收据、手工产物和输入。需保留的内容同样逐项证明；可重建缓存须明确理由，规则命中本身不是无价值证明。未清点范围保持未知。 |

复用既有资产范围盘点定位所有权，再用[保留请求示例](../templates/worktree-preservation.example.json)核对内容。`entries` 的 kind 为 `index`、`worktree`、`untracked` 或 `ignored`，路径为精确仓库相对文件名；与实时 Git 清单逐项对齐。`retain` 的 recovery 指向删除范围外已经存在的文件，或有固定 branch/tag 与 commit 的 Git 文件；工具读回源和目标 SHA-256。`regenerable` 仅接受未跟踪／ignored 文件及具体理由，这是人工声明，不是工具证明可重建。原件没有可核保留位置时保留原工作树；本项目不为凑证据自动制作副本或备份。

按 [Foundry 运维归属](foundry-environment-maintenance.md#源码归属) 进入私有运维仓，用其 CLI 的 `acceptance inspect-preservation --input="<保留请求绝对路径>"` 核对。

检查直接列出 Git 暂存、工作区、untracked 和 ignored 文件，不保存内容、不执行清理。缺失、失配、未分类、输入 `unknowns` 非空或未集成提交均为 `INCOMPLETE`／退出 2；已读回且声明齐全才是 `EVIDENCE_COMPLETE`／退出 0。删除意图、冲突、链接／子模块和权限／模式变化需单独核对，此最小入口不为它们制造字节 PASS。大目录枚举失败也保留未知。`deletionAuthorized` 始终为 false，清理依据本地目标分支是否已接收本任务提交。检查是时点证据；执行前重核 owner、内容变化与授权。

既有历史取证沿用[退役台账](../reviews/2026-10-02-retirement-and-integration-ledger.md)的口径：50 项原版本尚未完整重建仍为未知，既不写永久丢失，也不写全部恢复；未作库存的 ignored 内容不作 PASS。

确认精确绝对路径属于本任务，worktree 的 HEAD 已合入本地目标分支，暂存、工作区、未跟踪和忽略项均无独有内容，且无人使用，即可移除该 worktree。无需等待 push。保留内容如有外部副本，先核对其可读性。

```powershell
git worktree list --porcelain
git -C <worktree-path> status --short --branch --ignored -uall
git merge-base --is-ancestor <worktree-head> <local-target-branch>
git worktree remove <worktree-path>
git worktree list --porcelain
```

`<worktree-path>` 使用核对过的绝对路径。`<worktree-head>` 使用该工作区的实际 HEAD，`<local-target-branch>` 使用本任务实际合入的本地分支。逐条执行，祖先关系检查通过后再移除。移除后复查登记和目标路径。

若 `git worktree remove` 拒绝，停止并报告精确对象和原因；不得强制删除目录、不得改用 `Remove-Item -Force`。
