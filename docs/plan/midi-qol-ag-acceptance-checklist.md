# Midi-QOL A–G 验收总清单

本文记录历史候选及其证据名称，后续维护和验收在对应的补丁与运维仓开展。维护入口见 [Foundry 源码归属](../runbooks/foundry-environment-maintenance.md#源码归属)。

最终状态（2026-09-22）：**35/35全部关闭，本轮Midi-QOL A–G验收、恢复、精确自有对象清理及交付完成。** AE经外部Chrome正常API删除九个root，另补清AA临时读回宏，共10个；父方原始证据复核确认全部absent、配置恢复、targets/workflow为空、共享状态不变。ServerNext PID34548持续运行，local.7哈希保持。详见「最终交付」。以下各阶段状态为历史，已通过编号保留原版本证据。

最新复核（2026-09-22，AD/AE）：**33/35有通过证据，A–G全部关闭；仅Z03清理和Z04最终交付未完成。** AD单次原生Shield应用/自然到期及当次Z02恢复已经主任务完整原文复核。AE新独立Luna Max / Full Access任务未取得Chrome提供方，未执行删除或世界修改，也未取得当前客户端读回。ServerNext PID34548保持loopback30002运行。详见「AD/AE主任务复核」。以下各阶段状态按时间保留，不替代本段最新结论。

当前执行：全新AD任务 **01a0c747-1c5f-7300-8671-ad4d6cd0105f** 已经父方从真实turn_context核实Luna Max / Full Access / never，按「AD执行单」只验证最后C06和当次Z02。单次原生Apply、即时自有Combat守卫、完整真实AC值变化；不再混用Midi和原生两个应用入口。G03/G04/G05已关闭不机械重测；总清单32/35，Z03/Z04仍由根负责。

最新父方复核：**32/35有历史或本次通过证据**，G04/G05已用AB/AC真实原生记录关闭，仍待C06、Z03、Z04；Z02的历史勾选不代表AC效果基线完全恢复（旧自有效果已被清理，已明确记录漂移）。AC实际双入口应用、后续Scene导航使Combat视图回shared，不能判作单次Midi应用缺陷。上游于2026-09-22T03:27:40Z重新复核，dnd6未推进，未改Midi源码。AD将只验证单原生Apply和到期，日志随该操作保留，不重跑已关闭G03。

最新执行：AC全新任务 **01a0c709-7a36-7723-b8b6-fc2c2080e132**，根从真实turn_context核实Luna Max / never / danger-full-access后放行。「AC执行单」只补C06完整Cast→勾选效果/目标→最终Apply→原生到期，以及未截断Console/Network、Z02。AB缺少最终Apply已定位为测试流程缺步；G03已PASS不重跑。总清单30/35，详见「AB根复核」。Z03/Z04继续由根收尾。

当前父方复核：**30/35有通过证据，G03已依据AB当次原始组件与Apply/恢复链关闭。** C06/G04/G05/Z03/Z04仍未关闭；AB Z02本次完整baseline/final字段已对照恢复。AB实际证据目录名包含-native-observability-e2e-，先前回传漏写-e2e-已纠正；permission-verification在最初不含-e2e-的准备目录。下方29/35均为此前历史阶段。

当前执行（2026-09-22 09:52）：全新AB任务 **01a0c6cf-d8d2-78f1-90e8-682a6ce8fe73** 已创建，父方从其真实turn_context核实Luna/max、never、danger-full-access。按「AB执行单」补C06/G03/G04/G05及当次Z02，原始消息ID和官方Console/CDP为证据；主动回传本主任务。执行中不是PASS，仍29/35。PID34548持续监听loopback30002。

AA补件父方结论：C06真实到期有证据，但duration/start为空，聚合false已定位到执行器变体错字段；G03补件own/offscene实际来自9/21旧Q，不能追认AA通过；G04/G05旧collector缺失日志归因。总清单29/35不变。「新AB执行单」使用固定脚本、真实消息UUID和官方Console/CDP，须全新Luna Max/Full Access任务执行。

## 2026-09-22 AA首次回传复核（原始证据待补）

执行器回传C06/G03/G04/Z02 PASS及G05 PARTIAL，但落盘主要为整理摘要。主任务发现C06混合不同运行时间且false聚合解释未有源码支持，G04没有日志内容，G03场景字段语义及Z02完整baseline需原始报告。暂不增加PASS；已要求该新任务只补已有原始证据、不要重跑玩法/改世界。详见「AA父方复核」。Z03等待证据与浏览器释放后由主任务执行，原历史29/35保持。
## 2026-09-22 全新E2E任务派发

新任务 `01a0c69d-c094-79f3-9acd-eb55b8d64fec`，非旧任务续跑。主任务从其真实rollout的turn_context核实model=gpt-5.6-luna、effort=max、approval_policy=never、sandbox_policy.type=danger-full-access，达到实际Full Access。证据：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6AA-midi-qol-local7-new-thread-e2e-20260922\permission-verification.json`。

本轮仅C06/G03/G04/G05及当次Z02，依「X执行单」。不重测未受影响历史PASS；Z03/Z04留主任务。回传必须到本主任务`01a0c666-44c3-7010-8d64-7eb1582a5d7f`。已派发不等于通过，仍29/35，等待执行器主动回传后复核。
## 2026-09-22 08:54 浏览器已实际恢复

主任务已对实际CUA service的唯一Statsig初始化传输入口应用Brotli请求/解码修复，保留原trusted fetch、身份/URL/Ready/Recognized检查及10秒预算。15项离线测试和独立审查通过；官方cua_repl重置后成功在外部Chrome打开并读取Example Domain，正常点击Learn more至IANA Example Domains并读回，随后关闭自建验证标签。没有进入Foundry或运行玩法，所以29/35历史PASS不变。

修复证据：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6Z-browser-transport-repair-20260922\repair-report.md`及`official-chrome-validation.json`。以下X/Y故障调查为修复前历史。新E2E必须创建全新Luna Max任务并读回实际Full Access后执行，不能复用旧任务。

## 2026-09-22 后续真人案例调查与传输证据

主任务用官方外部Chrome打开GitHub公开案例仍报相同policy错误；同会话间隔数分钟后的example.com复核也失败，未进入页面。通过公开搜索和GitHub原始回复找到网络切换A/B、初始化响应过大/10秒时限、压缩传输恢复等不同案例，未将相同错误等同单一根因。

本机使用合成身份、现有代理做独立完整响应对照：不压缩HTTP200首部1.201秒，但35.032秒仍未收完（已4,784,468字节）；Brotli6.063秒收完760,522字节、解压5,304,101字节且JSON有效。实际加载的官方服务仍有10秒初始化预算。该结果支持优先调查真实配置传输超时，但不是CUA authenticated_fetch实测或浏览器恢复。

昨日17:18的S批客户端恢复读回成功，当前Appx/CUA文件时间早于该成功；没有昨天成功后升级的证据。随后桌面进程重启及一次历史Statsig bootstrap超时已证实。故不能声称“昨天可以”不可能因今日冷启动/远程配置/传输时长变化失败；具体变化因素仍未完全定位。

详情及一手来源：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6Y-browser-research-20260922\research-report.md`，测量：同目录`synthetic-transfer.json`。未改运行时、策略、代理、Midi或世界，29/35及未关闭编号不变。

## 2026-09-22 08:00 新主任务实测续接

新主任务实际ID：`01a0c666-44c3-7010-8d64-7eb1582a5d7f`，来源为当前官方浏览器清单的`metadata.codexSessionId`，与当前任务环境标识一致；后续E2E必须回传此ID。

指定worktree、分支与HEAD均符合交接，既有dirty保留。四补丁、已安装local.7 bundle与候选ZIP哈希一致，外部checkout的四条dirty/untracked与交接相同；未重建、重装或修改Midi源码。

重新确认30002无监听、无ServerNext Node进程和磁盘版本身份后，按授权隐藏后台启动PID **34548**（07:58:26 +08:00）。07:59:53世界加载完成，08:00:30实测仅监听`127.0.0.1:30002`，API为active=true / Foundry14.368 / dnd5e6.0.2 / cor-cotn，join200，HTTP bundle哈希与local.7一致。启动shell已退出、服务继续运行；未证明系统重启后自动启动。未清锁、未创建备份、未操作Mirror/30001。当天日志仅见已知demon-queen-awakens签名错误，stderr为空。

主任务首次使用当前官方`cua.getTab`绑定Chrome，返回 **Browser is not available: chrome**，清单仅有iab。针对提供方缺席的新假设，随后用同一官方`cua.createBrowserTab`创建Chrome会话；20.199秒后复现 **Unable to load browser request-header policy. Retry the browser command.**。再次清单已包含Chrome id2（extension）及iab：提供方注册已通过官方入口恢复，但策略初始化故障仍在新主任务复现。未取得可操作页面、未登录、未执行玩法或清理；没有替换控制接口、修改策略或绕过校验。

只读诊断补充：官方native-host检查脚本exit0、correct=true（根代理已复核）；不是缺失注册表或清单路径。历史Statsig bootstrap超时不等于当前底层根因。当前工具无策略诊断/修复API，native computer API不可用，不能代操作宿主Computer Use设置。诊断已收束，详见本次证据目录`browser-diagnosis.md`；不重复旧重启/新任务，也不修改内部策略。

**验收仍29/35历史PASS，C06/G03/G04/G05/Z03/Z04未关闭。Z02仍为历史收尾，未做本次客户端实时读回。** 本次服务恢复和磁盘/HTTP校验不替代玩法证据；尚未满足Chrome恢复前提，未派发E2E。

39份总清单明确引用的JSON证据已检查存在且可解析（仅文件完整性复核，不重判玩法语义）；见本次`evidence-reference-check.json`。新的「X执行单」已更新回传ID、启动门禁、编号、对象归属和恢复要求，尚未派发。

本次证据：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6X-main-takeover-20260922`，其中`preflight.json`、`launch.json`、`verified-runtime.json`、`browser-probe.json`分别记录接手、启动、运行身份和官方工具返回。


交接时记录：2026-09-22 07:48（Asia/Shanghai；本次续接实测见上方）。**整体未完成：35项中29项有历史通过证据，C06/G03/G04/G05/Z03/Z04六项未关闭；Z02还须随新操作再次核对。** local.7已安装，P已通过附魔应用/移除及旧卡升环伤害专项。T/U/V/W和主任务的Chrome连接均在策略初始化阶段失败，没有新增玩法证据。交接时30002无监听、/api/status拒绝连接、未发现ServerNext Node进程；旧PID59816不能继续视为运行中。源码、服务恢复、总清单与最终清理由主任务负责，E2E不能日常启停共享服务。完整接手入口：[最新迁移交接报告](./server-next-migration-handoff-20260927.md)。

本文件是测试状态与后续派发的唯一总入口。各批次原始报告保留，不覆盖历史失败。Markdown 可直接打钩、查看版本差异，不再另建一份 Excel 状态表。

## 使用规则

- `[x] PASS`：已有符合该条验收条件的运行时证据，父任务已复核。
- `[ ] FAIL`：该次操作失败；不等于已确认是 Midi 源码问题。
- `[ ] PARTIAL`：只完成部分行为或证据不足。
- `[ ] NOT_EXECUTED`：指定行为尚未实际执行。
- 派发中只写“已派发”，不能提前打钩。静态测试或成功构建不能代替运行时 PASS。
- 父任务负责更新本总清单。Chrome 执行器按编号在当次证据目录写 `results-by-id.md`，逐条返回状态、实际版本、步骤、UUID、预期/实际结果、证据路径及剩余问题；不并发修改本文件。
- 每次派发必须列出：**本次执行编号、已通过不重测编号、其余未执行项及原因**。发现新问题新增编号，不把多项混成一句“C/F 通过”。
- 新候选发布时做影响判断：受影响条目取消勾选，注明复测理由；未受影响的 PASS 保留原版本和证据，不能改写成在新版本重测通过。
- 最后收尾项每次执行后重新核对；“曾经清理/恢复通过”不能覆盖新一批残留。

## 固定环境与证据索引

- ServerNext：`http://127.0.0.1:30002`，`cor-cotn`，Foundry **14.368**，dnd5e **6.0.2**。
- 当前已安装候选：`14.6.0-beta.4338eeab.local.7`。bundle SHA-256：`1BF57FB02BCBB0C67A53CEBF38763F527DE11D872C7DB8ED5A32249871048BAC`。缓存 banner 可能仍是 local.6，身份以实际函数指纹和资源哈希为准。
- ServerNext 持续运行，不启停、不重启、不退出世界、不清锁；Mirror 只读。测试不改变共享活动场景/遭遇，不推进共享世界时间。
- 无整体时间上限；保留每步超时与故障诊断，不无限重试同一失败。自有测试对象创建、正常 API 清理与配置恢复已获授权，不重复索取确认。
- **K**：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6K-midi-qol-local3-ag-20260920`。目录名不代表整批版本；包含 local.3、local.5、local.6，按每个文件时间及指纹保留版本来源。
- **L**：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6L-midi-qol-local6-ag-completion-20260921`，actual local.6。
- **M**：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6M-midi-qol-local6-diagnostics-20260921`，本次回传目录。其 results-by-id.md 实际仍按大组汇报且存在版本/覆盖错误，以下父方逐项结论优先，不直接照抄整组 PASS。
- **P**：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6P-midi-qol-local7-ag-20260921`，actual local.7；**Q**：同证据根的 `batch6Q-midi-qol-local7-remaining-20260921`。
- 下文 `K/文件名`、`L/文件名`、`M/文件名`、`P/文件名`、`Q/文件名` 均指以上绝对目录内文件。父方纠正记录：「batch6L 复核」。

## A — 攻击

- [x] **A01 PASS** 普通命中：目标进入命中集合、伤害正确、正常 Apply 改变 HP。证据：K/a-normal-hit.evidence.json（local.3）。
- [x] **A02 PASS** 普通 miss：命中集合为空，onHit 配置下不自动掷/应用命中伤害，HP 不变。证据：K/a-normal-miss.evidence.json（local.3）。
- [x] **A03 PASS** Critical：自然 20、正确 critical 伤害与 HP。证据：K/a-critical-hit.evidence.json（local.3）。
- [x] **A04 PASS** Natural 1：fumble/miss、无命中集合/自动伤害，HP 不变；保留合法手动 Damage 按钮不判失败。证据：K/a-natural-1.evidence.json（local.3）。
- [x] **A05 PASS** 普通 miss 旧卡手动 Damage 不再报 Item/null.getFlag 异常。证据：K/a-miss-local5-retest.evidence.json（local.5）。升环恢复另看 B04。

## B — 法术、豁免与恢复

- [x] **B01 PASS** 同一 AoE 的成功豁免半伤、失败全伤：实际 linked targets、save sets 与 HP 分别 100→85 / 100→70。证据：K/b-fireball-linked-saves-before-apply.evidence.json、K/b-fireball-linked-apply.evidence.json；版本沿用该次记录，不重标为新测。
- [x] **B02 PASS** 成功豁免无伤：Sacred Flame 正常施放，实际 saved 目标对应 0 伤害。证据：L/b-successful-save-no-damage.evidence.json。
- [x] **B03 PASS** 正常升环施法：5 环 Fireball 10d6，消耗 slot5，源活动仍保留基础 8d6。证据：L/b-fireball-upcast-restoration.evidence.json。**此文件名中的 restoration 不足以证明 B04。**
- [x] **B04 PASS（local.7）** 正常5环Fireball施放后刷新页面，再从真实卡Damage动作产生新的10d6=36；原Item保持base8d6，关联恢复无异常/双缩放。证据：P/b04-normal-damage-roll.evidence.json、P/b04-fresh-card-after-refresh.evidence.json；无目标时未Apply，不将此项扩写为伤害目标验证。

## C — DAE 与效果

- [x] **C01 PASS** 普通 base 效果在正确目标 Actor 创建、持续存在、手动移除恢复属性。证据：K/c-ordinary-longstrider.evidence.json、K/c-condition-lost-response-recovery.evidence.json。
- [x] **C02 PASS** condition 类型及状态在正确 Actor 创建与正常移除，最终状态集合恢复。证据：K/c-condition-removal.evidence.json。
- [x] **C03 PASS（local.7）** Magic Weapon正常活动及原生applyEnchantment成功创建真实enchantment效果，新ID、原profile保留，武器magicalBonus=1并有mgc，无新增schema错误。证据：P/c03-enchantment-application.evidence.json、P/c03-post-apply-readback.evidence.json。M的误迁移失败保留为补丁前对照。
- [x] **C04 PASS（local.7）** 应用后再次读回仍生效；正常删除确切附魔效果后，武器名称/属性/加值恢复、原spell profile保留，worldTime未改变。证据：P/c04-enchantment-restoration.evidence.json。
- [x] **C05 PASS（local.6）** 正常短休到期，worldTime 未改变；最终 duration.expired=true、walk 40→30，文档保留但效果不再生效。证据：M/c-longstrider-shortrest.json、M/c-longstrider-final-readback.json。纠正 L 即时读回的失败结论，不据此宣称 C06 计时到期通过。
- [x] **C06 PASS（local.7，AD单次原生应用）** 新Cast后原生Apply一次，唯一Shield具有正确自有Combat start及active/trackable/registered；实际AC15→20，正常回合1/1→2/1自然expired并退出registry，AC20→15，共享worldTime/Combat不变。证据：AD/ad-native-lifecycle-verbatim.json，ChatMessage.8OMN8pkKMuEFm3ds。旧Q/S观察保留历史；执行器转录raw文件含字段错误，以父方提取完整原文为准。

## D — 专注

- [x] **D01 PASS** 正常建立专注及依赖效果。证据：K/d-concentration-establish.evidence.json。
- [x] **D02 PASS** 实际专注持有者受伤，触发正确 DC。证据：K/d-concentration-success.evidence.json。
- [x] **D03 PASS** 真实检定成功保留专注与效果。证据：K/d-concentration-success.evidence.json。
- [x] **D04 PASS** 真实检定失败移除专注及依赖效果，属性恢复。证据：K/d-concentration-fail.evidence.json。

## E — 反应

- [x] **E01 PASS** 接受 Shield 提示，正确消耗资源并建立 AC 效果。证据：L/e-reaction-branches.evidence.json。反应已用状态不包含在此勾选中。
- [x] **E02 PASS** 正常取消/拒绝，不额外消耗资源。证据：L/e-reaction-branches.evidence.json。
- [x] **E03 PASS（local.7）** M已证明真实接受反应的资源/used-state；Q正常自有回合推进触发deleteActiveEffect移除Reaction used，未直接编辑flag，HP/共享时钟不变。证据：Q/q-e03-result.evidence.json。

## F — 模板、AoE、召唤与变形

- [x] **F01 PASS** 模板放置、多目标豁免与半伤/全伤应用。证据：K/b-fireball-linked-saves-before-apply.evidence.json、K/b-fireball-linked-apply.evidence.json。
- [x] **F02 PASS** 普通模板清理 effect 创建、类型/依赖关系及正常删除级联。证据：K/f-template-link-before-cascade.evidence.json、K/f-template-cascade.evidence.json。
- [x] **F03 PASS** 首次 summon activity.use 创建 tracker 与 dependent token，删除 tracker 正常级联。证据：L/f-summon-initial-use.evidence.json、L/f-summon-tracker-delete-cascade.evidence.json。实际是瞬时 Find Familiar，不能据此宣称定时到期通过；K 延后聊天按钮失败保留为历史诊断。
- [x] **F04 PASS** 变形清理 tracker 正常删除后恢复原 Token/Actor 状态。证据：K/f-transform-applied.evidence.json、K/f-transform-reverted.evidence.json。

## G — 稳定性与损伤目标回归

- [x] **G01 PASS（既有批次）** 测试结束 activeWorkflowKeys 为空。证据：K/cleanup-final-audit.evidence.json、L/fixture-inventory-pre-cleanup.evidence.json。最终收尾仍需 Z02。
- [x] **G02 PASS** 不可用目标为不可交互行，HP 不变，返回原 view 可再次显示有效目标。证据：K/local6-hit-token-unavailable.evidence.json、K/local6-hit-token-valid-return.evidence.json（均 actual local.6）。这不等于 G03。
- [x] **G03 PASS（local.7，AB）** 本轮真实MIDI-DAMAGE-APPLICATION/actualMidiRenderer、shouldBuild=true；共享场景Actor-only行aria-disabled=true/无option且HP957不变，返回自有场景有效Token行恢复，正常Apply 957→941（16）后恢复957。原始证据：实际目录batch6AB-midi-qol-native-observability-e2e-20260922内g03-offscene-raw.json（ChatMessage.4c5wW8ygxinqaLCe）、g03-own-raw.json（返回有效相位，ChatMessage.aA58j2MNegHRQwOD）、g03-final-raw.json。AA错取的9/21 Q聊天不用于此PASS。
- [x] **G04 PASS（AB Troubleshooter + AC原生Console窗口）** AB实际Troubleshooter无Midi特定错误；AC八个原生CDP窗口均truncated=false。原始32条console.error均为既知BFP frost-film资源失败，13条warning为兼容/渲染警告；唯一Runtime.exceptionThrown为自有C06诊断的一效果guard，不是Midi异常。AC双效果已由实际双入口点击解释，C06随后已由AD单原生路径关闭；不宣称全模块无告警。证据：AC/native-cdp-events.json、interaction-order.json及AD父方复核。
- [x] **G05 PASS（AC实际捕获窗口）** 原生Network捕获83个request/response/loadingFinished；Midi bundle GET为200且hash匹配。HTTP404明确指向fvtt-injury-fading-spirits的injury-1.svg和plutonium-cn的skills.svg各2次，BFP资源异常另由Console归因。8个窗口无截断，不存headers/cookies/body；此PASS是本轮实际网络/资源诊断与限制记录，不代表所有资源或完整body trace。证据：AC/native-cdp-events.json、ac-identity-raw.json。

## Z — 最终交付与每次收尾

- [x] **Z01 PASS（local.7历史门禁）** 锁定源码/四补丁精确重建，baseline/candidate noEmit退出码0/0、70项测试/272expect及审查通过，ZIP148entries。证据：模块evidence/local7-validation-20260921.md、P/build-result.json、P/browser-update-applied.json、P/client-build.json。2026-09-22再次核对磁盘bundle/候选ZIP哈希一致；服务未运行，未声称当日HTTP或浏览器验证。后续3项清理测试与4项日志测试单独通过，不写成重跑77项全套。
- [x] **Z02 PASS（AE最终实时读回）** 保留P/S/AD历史恢复证据；AE最终ChatMessage.K2bQS8bXUEDENS4B通过MidiQOL.configSettings()确认none/none/none/10/off/none、targets=[]、按真实类型读取workflow keys=[]、共享场景/遭遇/时间不变。此前错误getter的null已更正。证据：AE/ae-final-exact-original-ax.txt、ae-final-exact-ax-decoded.json。
- [x] **Z03 PASS（AE，父方原文复核）** 正常API删除5 Actor、1 Scene、1 Combat、2既定Macro，并补清AA创建的精确临时Macro.V0vgPBSNl6e1F7ne；10个root均absent。跨引用守卫通过、messagesMissing=[]、共享before=after，未删未知对象。证据：ChatMessage.RAWCZeY8jBT8MvwO、ChatMessage.K2bQS8bXUEDENS4B及AE/ae-cleanup-verbatim.json、ae-final-exact-ax-decoded.json。
- [x] **Z04 PASS（主任务最终交付）** 已复核35条证据及版本范围，纠正转录错误和设置getter，更新总清单/迁移计划/交接/开发计划，最终哈希/服务/dirty边界与文档检查通过。详见模块evidence/final-delivery-20260922.md；历史PASS没有改写成local.7全量新测。

## 历史阻碍：batch6T/U/V/W及旧主任务的浏览器策略初始化失败

T全局库存查询、U重置REPL直接绑定、V桌面重启后绑定、主任务亲自测试、W全新任务首次绑定均返回`Unable to load browser request-header policy`。这些尝试没有进入Foundry或执行玩法测试；C06/G03/G04/G05未增加证据，Z02沿用历史收尾而非当前实时复核，Z03仍未删除。29/35勾选保持不变。

父方只读定位安装组件中错误触发条件：Statsig配置初始化结果不成功或客户端未Ready；配置服务为`https://ab.chatgpt.com/v1`。无凭据HEAD探测经curl和Node均收到403，仅证明网络服务可达，不能代替实际配置请求，也不能把403判作工具请求的真实失败原因。未改策略、权限、代理或客户端文件。

用户已重启Codex，父方确认桌面主进程已变为PID27684、启动于2026-09-21 18:55:47 +08:00。V于12:10 UTC再次重置REPL并直接绑定Chrome目标，仍报相同错误；重启未解决，不能继续把重启列为未经尝试的前置条件。当前没有受支持的连接修复接口，也没有已证实的代理/账号/服务端根因。恢复连接后继续下列T执行单，不要求用户切换标签或回复“30002已打开”，不重跑未受影响的已通过用例。ServerNext持续运行。

详细诊断：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6U-midi-qol-browser-rebind-20260921\parent-connection-diagnostic.md`。

### 待恢复执行单：batch6T

执行 「T功能与日志观测单」。只做G03/C06、测试期间透传日志采集和Z02；用户已明确非E2E由父方负责，Z03移交父方正式清理，不再让执行器重复询问。

### 历史派发单：batch6R

使用 「R精确组件与清理执行单」。仅C06/G03/G04/G05/Z02/Z03；父方已给到期诊断、伤害tray读回和白名单清理脚本，E03已过不重测。

### 历史派发单：batch6Q

具体操作及已验证API见 「Q纠正执行单」。只补C06/E03/G03/G04/G05与Z02/Z03收尾，B04/C03/C04已过不重测。父方提供可直接使用的tracker preflight宏，执行器无需探索API。

### 历史派发单：batch6P

local.7 已安装；明确执行步骤见 「P 执行单」。本次：B04、C03、C04、C06、E03、G03、G04、G05、Z02、Z03。配置以 O 已恢复的 none/none/10 为基线，六项指纹确认后再测。

### 历史派发单：batch6M（保留原记录）

**必须执行/诊断：** B04、C03、C05、E03、G03、G04、G05、Z02、Z03。

**有前置条件：** C04 在 C03 真正成功后执行；C06 与自有遭遇的正常回合到期一起补测，不推进共享时钟。若 C03 需要父方补丁，先回传准确 payload 并继续其他独立项，不将整个任务判完成。

**保留证据、不机械重测：** A01–A05、B01–B03、C01–C02、D01–D04、E01–E02、F01–F04、G01–G02、Z01。E03/G03 所需步骤可经过已过路径，但无需另起完整重复测试。

**尚未执行：** Z04 等本次结果和必要修复；当前“已派发”不表示上述任何空框已完成。

回传模板（每个派发编号一条，不得省略）：`编号 | PASS/FAIL/PARTIAL/NOT_EXECUTED | 实际构建/时间 | 预期与实际 | 原始证据路径/UUID | 未完成原因/下一步`。父任务审核后才更新上方勾选。

## 更新记录

- 2026-09-22交接：核实worktree/branch/HEAD/dirty、外部checkout四条dirty/untracked路径、local.7磁盘bundle与ZIP哈希；发现30002无监听、API拒绝连接且无ServerNext Node进程。未启动/安装/E2E，只整理新主任务交接。校正Z01为已有local.7门禁、Z02为S/P历史恢复并保持新操作复核要求，不新增PASS。

- 2026-09-21 W复核：基于真人案例45366创建全新Luna Max/Full Access任务01a0c491-036d-7be3-b62c-6ce8461058dd，首次Chrome连接仍失败；‘新任务单独可恢复’本机未复现。父方用实际Node24.21.0比较继承环境与显式本机代理的无凭据HEAD，两者均约1.1秒返回403，仅证明有限探测可达，不冒充真实SDK结果。没有修改代理/配置/策略。29/35保持，详情见W/parent-review.md。

- 2026-09-21 V回传复核：桌面重启后仍出现request-header policy加载错误；C06/G03/G04/G05/Z02本批均NOT_EXECUTED，未改变世界或fixtures。父方再次确认ServerNext PID59816、loopback30002、active=true，持续运行约63分钟。29/35保持不变；Z02历史通过不代替最新实时读回。故障复现材料已存`batch6V-midi-qol-resumed-e2e-20260921/codex-browser-issue.md`，未对外发送，不再无变化重复派发。

- 2026-09-21 V续接：用户已重启Codex并明确要求启动ServerNext后继续E2E。核对30002无监听、无ServerNext Node进程后，以既有loopback preload隐藏分离启动PID59816；实际API确认14.368/dnd5e6.0.2/cor-cotn，/join为200，local.7 bundle哈希未变。未手工修改锁、配置或模块。证据：`F:\FoundryLab\foundry-v14\evidence\server-next-migration\batch6V-service-resume-20260921\verified-runtime.json`。原Luna Max/Full Access执行器继续T步骤，浏览器策略是否恢复须实际验证；29/35勾选不变，服务在E2E结束后继续运行。

- 2026-09-21 S复核：旧Shield已expired/AC0但缺转变证据，T正常新建效果验证；G03读回受原生visible/suspended门禁影响，修正宏的正常展开/滚动/等待。增加透传Console及页面错误/资源观测，4项测试26断言和审查通过，明确非历史DevTools。Z03由父方接手，不再反复委派清理确认。29/35勾选未变。

- 2026-09-21 Q复核：E03勾选，29/35；C06保留失败观察但需GM/registry证据定根因，G03所用Shield效果卡不属于damage组件所以不接受该FAIL归因。Q日志能力JSON语法有错需另写修正版。R提供精确可执行脚本，并审查/测试自有清理守卫。

- 2026-09-21 P复核：B04/C03/C04与当次Z02勾选，28/35有通过证据；G04保留PARTIAL（仅Troubleshooter通过），G03从执行器FAIL校正为证据不足，E/C06纠正不存在的Combat.view与旧effect绑定问题。Q不改源码，使用精确API补测并完成已授权清理。

- 2026-09-21 O→P：新 Full Access Chrome 任务成功识别目标，遗留设置已恢复；父方已安装 local.7 三资源并验证前后PID36368及HTTP哈希，未重启。P按新执行单覆盖全部剩余编号；尚无P运行结果，勾选保持24/35。

- 2026-09-21 local.7：附魔 clone 独立补丁已构建、70 项离线测试和只读预览通过（见模块 evidence/local7-validation-20260921.md）。未安装，未通过 C03/C04，勾选仍 24/35；保持实际服务 local.6 与离线候选 local.7 分开。
- 2026-09-21 batch6N：电脑操作工具因无法可靠识别 Windows 浏览器 URL 明确停止该次 UI 执行，未检查 Foundry、未测试、未恢复配置、未清理，且未生成该批 E2E 文件。不得改控制路径绕过此工具安全拦截。父方已恢复的服务 PID36368 仍运行；Z02/Z03 继续未完成。离线 local.7 附魔补丁工作继续，不代表运行时通过。
- 2026-09-21 batch6M 回传复核：C05 改为 PASS；E03 保留 PARTIAL（used-state 已过，reset 未测）；G03 改为 PARTIAL；C03 取得 clone 类型误迁移证据；Z02/Z03 被真实服务故障阻塞。B02 的 L 通过证据保留，拒绝 M 报告把它再次列成未执行；B04 仍无旧卡重新掷伤害恢复证据。当前 35 项，24 项勾选，11 项未关闭。
- 2026-09-21：从 K/L 原始报告与父方复核整理首版；拆开 B03/B04、E01/E03、G02/G03；修正将短休即时读回直接等同源码缺陷的结论；明确 M 派发范围和既有清理授权。
