# 2026-11-24 付费 Foundry 模组复查：下一项自研功能

## 先看这四个模组在桌上做什么

### Handouts · 给玩家看几张线索图

你在 Foundry 的备团笔记里放了四张图。玩家翻到两封信，你勾选这两张，再选谁能看，点一次就发过去。想让玩家当场看，可以弹出图片。放进聊天，玩家以后也能翻回来。

![作者演示，四张里勾三张，猫头鹰留在 GM 的笔记里](https://talesanvil.com/images/handouts-foundry-v1/journal.webp)

![作者演示，左侧选谁能看，右侧预览会发出去的三张图](https://talesanvil.com/images/handouts-foundry-v1/share.webp)

[Foundry 官方目录里的操作图](https://foundryvtt.com/packages/tales-handouts) · [作者视频](https://www.youtube.com/watch?v=MxEMkjHYFrk)

### Exalted Scenes · 给酒馆谈话配背景和人物立绘

队伍和旅店老板说话时，玩家屏幕上出现酒馆背景和老板立绘。谈着谈着，大家走到码头。GM 换一张背景，画面里的人物还在，可以接着演。作者演示中先从 GM 的窗口挑背景，之后玩家看到新地点和原班人物。背景和立绘用自己备团的图片。

![作者演示，换了背景，原来的人物仍在画面里](https://cdn.jsdelivr.net/gh/wand-and-widgets/marketing-assets@6b324e2f0d26dc6f550fcf891f7d330d847b5f6c/exalted-scenes/8.0/carry-your-cast.webp)

[作者的两分钟演示](https://www.youtube.com/watch?v=Xn0dQZQ3D8I) · [Foundry 官方目录](https://foundryvtt.com/packages/exalted-scenes)

### Hearthbound · 把走路、扎营、守夜按天记下来

去下一座城要三天。早上选谁领路、谁探路、谁找补给。白天点开始行军，Foundry 的世界时间往前走，路程也加上去。晚上安排扎营、口粮和守夜。到目的地时，它把这趟路写进日志。

**按作者教程整理的流程**　选分工 → 行军，记里程和时间 → 扎营、守夜 → 次日继续 → 到达后写日志。

[Foundry 官方目录里的五步教程](https://foundryvtt.com/packages/hearthbound#quick-start-tutorial)。作者的两张外链图本次未能加载。

### Time to Roll · 一眼看清还有谁没掷骰

你说「过吊桥的人各掷一次敏捷豁免」。GM 选参与的人，发出一次请求。玩家各自点自己那一份，画面逐人显示结果。有人离席，GM 可以代掷。作者截图里发的是察觉，四人的数值排在一行。现有 Monk’s TokenBar 也能发请求和汇总，最该对照的是这种窗口用起来省多少翻聊天的功夫。

![作者演示，四人的察觉结果和完成进度集中显示](https://talesanvil.com/images/demos/roll/overlay-foundry-20261118.png)

[作者的配置图与短演示](https://talesanvil.com/en/modules/time-to-roll/) · [Foundry 官方目录](https://foundryvtt.com/packages/tales-time-to-roll)

## 选哪个方向

**只选一个，我选「定向发一组线索图」。** GM 从自己的同一页日志勾选几张图，看一眼将发出的图片、说明和收件人，点一次发送。收件人之后可以翻回这条消息。现有工具已能定向发单图，这个设计在发第二、第三张时才拉开差距，也能减少误揭后续线索的机会。

| 顺序 | 付费参考 | 值得讨论的首版 | 决定优先级的桌上条件 |
| --- | --- | --- | --- |
| 1 | Tales’ Anvil: Handouts | 从 GM 日志挑图，给指定玩家发一条可回看的图文私聊 | 同一幕有多份证物，或不同玩家先看到不同线索。单图沿用现有工具已经很快。 |
| 2 | Exalted Scenes | GM 预览对话画面，切换地点时保留在场人物 | 多 NPC 对话常从一处转到另一处，GM 手里已有背景和肖像。四项中这一项的作者采用信号最强。 |
| 3 | Hearthbound: Journey Manager | 确认一段行程时一起记下里程、世界时间和旅行日志 | 近期有逐日旅行、守夜或按时抵达的场次。用叙述跳过数天行程的团，收益小。 |
| 4 | Tales’ Anvil: Time to Roll | 从原生多人请求卡重开窄窗，显示还有谁没掷 | 团检本身已有两条本地路径。只有聊天滚动确实让 GM 漏掉回报时，才有新增价值。 |

接续 [11 月 23 日复查](2026-11-23-paid-module-design-watch.md) 与 [9 月基准](2026-09-22-paid-module-evaluation.md)。Boss 战提醒 0.5.0 已按本次任务说明上线，本机 ServerNext 清单也读到 0.5.0。前三项分别解决线索分发、对话换景和旅行记账三个问题。Exalted Scenes 上轮只作为 SessionFlow 的可选联动出现，本轮评的是它自身的 8.x 换景操作。其余三项均未进入前两轮短名单。各团的实际使用频率尚未计数，排序按场景、现装替代和首版成本判断。

## 1. 定向发一组线索图 · Tales’ Anvil: Handouts

**桌上差异。** 搜查一间书房后，只给搜查者看信封和印章，把暗格图留给下一幕。原生 Journal 可向指定用户展示单页，也可把材料拆成多页、逐页给权限。现装 Share Media 3.14.3 可从日志里对一张图选择收件人、弹窗／全屏／发聊天，还有分享历史。作者的实际截图里，鸭、啄羊鹦鹉和麻雀被勾选，猫头鹰留在日志；发送前并排列出玩家开关和三张缩略图，聊天截图也只有这三张。示例图中的收件人开关全开，指定一人的结果留给下面的用例验证。首版取「勾图 → 预览所选内容和收件人 → 一条私聊」，只用已有图片；这样发两张图只需一次收件人确认。此处的操作量是流程比较，尚无本地计时。[作者操作图](https://foundryvtt.com/packages/tales-handouts) · [收件人和三图预览](https://talesanvil.com/images/handouts-foundry-v1/share.webp) · [发出的三图消息](https://talesanvil.com/images/handouts-foundry-v1/chat-selection.webp) · [Foundry 原生 Journal](https://foundryvtt.com/article/journal/) · [Share Media](https://github.com/mech-tools/share-media#features)

**实操证据。** 一位 GM 报告本想逐页揭示，实际把整本线索展示了。回帖中 Fresh_Feesh 用截图说明如何把未揭页隐藏；BabyFestus 在自己的团里将每名 NPC 单独建条目，初见时先亮肖像，之后授予 Observer，玩家能自己回查。两者支持「当场给谁看」和「日后还能找到」这两个需求。Handouts 本身目前核到作者的连续操作图，尚缺独立用户使用这个 beta 上桌的记录。[独立 GM 的失误与成功做法](https://www.reddit.com/r/FoundryVTT/comments/18nusp5/explain_showing_handouts_to_players_like_im_5/) · [发行方操作与版本史](https://talesanvil.com/en/modules/handouts/)

**在 14.370 / 6.1.1 做首版，难度中低。** 本机 Core 已有 Journal 的定向展示和 ChatMessage 的私聊收件人。首版从当前 GM 日志的现有图片生成独立消息，只带所选图片与确认过的标题／说明，保留源页所有权。难点是保证预览和实际消息内容一致。此处控制的是 Foundry 界面内的披露，已知媒体直链的访问另受文件服务约束。**最小验收**用一页三图、玩家甲乙：只选其中两张给甲，发前看到两张与甲的名字。甲刷新后能从同一条聊天回看，乙没有该消息，第三张的图、标题及 GM 私注均未随消息发出。对照原生和现装 Share Media，分别记收件人选择次数。[Core 私聊文档](https://foundryvtt.com/api/v14/classes/foundry.documents.ChatMessage.html) · [发行方对文件直链的说明](https://foundryvtt.com/packages/tales-handouts)

## 2. 换地点时保留对话人物 · Exalted Scenes

**桌上差异。** 两名证人从酒馆来到码头，先让玩家看酒馆背景与两张脸，再换码头背景。原生可以切 Scene 并从 Actor 或 Journal 展示肖像，免费 Theatre Inserts 也能把演员和表情放在画面上。8.0 作者演示把背景、人物和播放控制放进一个窗口，GM 私下预览后公开，换背景时原班人物和表情跟过去；也可为地点另存阵容。这轮值得借的是「换地点保留两张脸」和「预览后公开」两个连贯动作，现有插画就能用。[作者目录演示图](https://foundryvtt.com/packages/exalted-scenes) · [作者换景实录片段](https://cdn.jsdelivr.net/gh/wand-and-widgets/marketing-assets@6b324e2f0d26dc6f550fcf891f7d330d847b5f6c/exalted-scenes/8.0/carry-your-cast.webp) · [8.0 作者演示](https://www.youtube.com/watch?v=Xn0dQZQ3D8I) · [Theatre Inserts](https://foundryvtt.com/packages/theatre)

**实操证据。** 独立 GM MuneRoons 的团用 Theatre Inserts 放人物、由玩家切表情，另用空画布和媒体分享快速换背景；fireflybabe 则切场景，再从日志或角色卡出示 NPC。前者证明免费组合已经能达到类似桌面效果，也给一窗预览提供了有意义的操作对照。另有独立用户在 v6 帖明确说已用于新战役的叙事；该反馈没有复现 8.x 的跨背景操作。8.0 改动依据作者演示说明及目录截图，8.0.1 的独立逐项更新说明未核到。[两种真人操作](https://www.reddit.com/r/FoundryVTT/comments/1c4oa1q/varieties_of_theatre_of_the_mind_play_in_foundry/) · [付费包旧版使用反馈](https://www.reddit.com/r/FoundryVTT/comments/1rq5n6h/system_agnostic_exalted_scenes_v6_is_finally_out/) · [作者 8.0 更新入口](https://www.patreon.com/WandAndWidgets/posts/exalted-scenes-8-171926639)

**首版难度中等。** 本机 14.370 的 Actor 目录已能取角色画并打开 ImagePopout。另做一层只展示背景和肖像的对话画面，由 GM 发布当前组合。工作量集中在 GM 草稿、玩家已见画面及重连同步。**最小验收**用两地、两张 NPC 肖像、一名普通玩家。GM 在草稿中先换地点，玩家仍见原地点；按公开后玩家只换背景，两张脸顺序保留；玩家重连仍见已公开版本。对照手动换 Scene 再亮肖像所需的操作。音乐、天气与多表情素材都不是这次验证的前提。[Core ImagePopout](https://foundryvtt.com/api/v14/classes/foundry.applications.apps.ImagePopout.html) · [作者的预览与发布操作](https://foundryvtt.com/packages/exalted-scenes)

## 3. 行军里程、时钟和日志一次记完 · Hearthbound

**桌上差异。** 三天路程途中遇雨、提前扎营。dnd5e 6.1.1 的 Group 已能给出队伍旅行步调。GM 可以分别做原生检定，在 Calendaria 推进时间，再把走了多远、谁守夜写进 Journal。作者教程让向导、斥候和补给员完成各自的事，点 Start March 后同时累计里程和推进世界时间，接着扎营、值夜，抵达时生成日志。首版最值得做的是让 GM 确认本段实际里程和耗时，再一起更新时钟与记录。角色分工供提醒，具体速度、检定和休息由 GM 按本桌 2024 规则裁定。[作者逐步操作](https://foundryvtt.com/packages/hearthbound) · [6.1.1 原生队伍旅行步调](https://github.com/foundryvtt/dnd5e/blob/release-6.1.1/module/data/actor/group.mjs) · [2024 旅行规则](https://www.dndbeyond.com/sources/dnd/br-2024/playing-the-game#Travel)

**实操证据。** 独立 GM Govoflove 在自己的六英里格地图用宏询问速度和地形，把遭遇结果只发给 GM，给队员显示里程与耗时，并同步日历。他举出的显示结果是六英里、两小时四十二分。这个案例支持「一次确认，时间和里程一起记」；数字来自其团的算法。Hearthbound 自身只有作者教程和图，未核到独立同版上桌结果。[真人操作与结果](https://www.reddit.com/r/FoundryVTT/comments/1ewc6cf/system_agnostic_player_map_movement/)

**首版难度中等。** Core 14.370 已有 `game.time.advance`。复用世界时钟和 Journal，当前段保留向导与守夜人，整段由 GM 确认一次。Calendaria 只负责已有日历的显示，本轮无需另接 Midi-QOL。**最小验收**用两日旅程，第一日走 12 英里、6 小时并指定守夜人，随后 GM 另用原生时钟推进 18 小时到次日。刷新后再走 8 英里、4 小时，确认抵达。日志应有两段、共 20 英里，世界时钟从出发共过 28 小时，重开摘要后数值一致。[Core 世界时钟](https://foundryvtt.com/api/v14/classes/foundry.helpers.GameTime.html#advance)

## 4. 多人检定的待掷名单 · Tales’ Anvil: Time to Roll

2026-11-25 已确认自研首版的交互、Open Session Deck 联动及隐私验收。首版规格已迁入本地 Markdown tracker。[探索检定请求首版规格](../../.scratch/exploration-roll-requests/spec.md)

**2026-11-25 用户反馈。** “time to roll 我感觉还不错 但是我不希望做成他这个占满全屏的功能”。记录的要求是，若借鉴 Time to Roll，界面应为地图和其他桌上操作留出空间。

**后续用户反馈。** “我是希望同时可以做在 dm 副屏这个 mod 也可以做兼容。玩家端怎么呈现也需要构思下”。已确认的方向是考虑 DM 副屏联动和玩家呈现。以下是交互提案，副屏接入方式和功能归属仍待选定。

- **DM 副屏。** 沿用现有队伍名单的勾选。选三名角色后点「请求检定」，发出后在队伍栏顶端显示「敏捷豁免 · 1/3 已掷」。这一行可展开看每人的结果、为未掷者代掷，也能收回一行。建议 Foundry 主屏的小面板和副屏共用同一条原生请求。副屏目前是 GM 专用、与主屏共用当前会话，现有公开接口尚无请求检定入口。若独立成模组，建议由副屏在启用时提供入口。[副屏现有队伍操作](../../foundry-modules/open-session-deck/README.zh-CN.md#选择生物与统一操作台) · [副屏当前接口](../../foundry-modules/open-session-deck/src/api.ts)
- **玩家端。** 被点名时在地图边缘出现一条「敏捷豁免 · 米拉　[掷骰]」，点下去走原生投骰。提示可收起，聊天卡一直可以回找。掷完后角落提示收起，聊天留下已掷状态；一个玩家控制多名被点中的角色时，按角色列出各自的按钮。未被点名的玩家无需出现提示。私密请求由原生可见性决定，待验证的私密样本包括隐藏 DC 和其他玩家的结果。

**桌上差异。** 全队过摇晃的吊桥，两人已经回骰，一人离席。6.1.1 原生 Group 的技能检定和豁免已有共享请求卡，能逐人回填结果，GM 可以代掷。现装 Monk’s TokenBar 也能从所选 Token 点名、设 DC、代掷和汇总。付费版的增量是可自动打开、可从聊天重开的浮窗，集中呈现谁完成了、谁还没掷。作者的演示使用示例角色；独立用户在 Core 14 / dnd5e 6.0.5 / TokenBar 14.01 给至少两名玩家发过察觉请求，玩家正常投骰，GM 窄卡的两位数被判定按钮遮挡。这个复现说明汇总界面值得讲究，也说明已有办法相当接近。另有免费 Flash Token Bar 5e 提供多人请求弹窗。[付费版演示](https://talesanvil.com/en/modules/time-to-roll/) · [原生 Group 源码](https://github.com/foundryvtt/dnd5e/blob/release-6.1.1/module/data/actor/group.mjs) · [原生结果卡](https://github.com/foundryvtt/dnd5e/blob/release-6.1.1/module/data/chat-message/request-message-data.mjs) · [独立用户复现](https://github.com/ironmonk108/monks-tokenbar/issues/626) · [免费浮窗对照](https://foundryvtt.com/packages/flash-rolls-5e)

**首版难度中等。** 在 Core 14.370 / dnd5e 6.1.1 复用原生投骰；新增副屏入口与玩家提示，两个 GM 界面共用请求及结果。**最小验收**是在副屏勾选两名玩家的角色和一名向导，发出一次公开敏捷豁免。一人点角落提示，另一人从聊天卡掷，GM 再为向导代掷。主副屏依次显示 1/3、2/3、3/3，最终每个角色各一份结果。普通玩家收到提示时还能操作地图；收起提示后仍可用原聊天卡完成同一请求。[原生请求卡模板](https://github.com/foundryvtt/dnd5e/blob/release-6.1.1/templates/chat/request-card.hbs)

## 付费、采用信号与待判断本地化

下列是 11 月 24 日所读公开信息。沿用 9 月的约 300–1,000 人中等档，以**作者付费会员**比较；单独记录作者总会员、产品讨论和单包销量。四项都没有可核的单包销量或活跃安装数。Foundry Hub 对这四个包各显示 0 条评论、0 个 endorse，只描述该站互动。四项原包均未在两套本地模块目录查到，按[本地健康矩阵](../acceptance/foundry-v14-module-health.md)均为 `Untested`；下面的用例是拟议验收。[Handouts 互动](https://www.foundryvtt-hub.com/package/tales-handouts/) · [Exalted Scenes 互动](https://www.foundryvtt-hub.com/package/exalted-scenes/) · [Hearthbound 互动](https://www.foundryvtt-hub.com/package/hearthbound/) · [Time to Roll 互动](https://www.foundryvtt-hub.com/package/tales-time-to-roll/)

| 待判断顺序 | 精确付费范围与热度 | 清单、依赖与中文 |
| --- | --- | --- |
| 1 · Handouts | 0.1.0-beta.1 是受保护的付费测试版，安装及更新需订阅。Tales’ Anvil Founder 为 US$5/月，包含 Premium 模组。发布者隐藏会员数。公开版本史记载 beta.1 迁至 Foundry 保护发行，移除先前的模块内 Patreon 校验。[付费档](https://talesanvil.com/en/#membership) · [版本史](https://talesanvil.com/en/modules/handouts/) | Core 仅 14，验证 14.368；未声明系统或模块硬依赖。英语、巴葡语。若借鉴，中文优先处理收件人、随图说明和发送预览。无需 AI 服务。[固定清单](https://r2.foundryvtt.com/packages-public/tales-handouts/module-0.1.0-beta.1.json) |
| 2 · Exalted Scenes | 8.0.1 付费，W&W Adventurer US$7/月或 Arcane Circle US$13/月，US$3 的 Supporter 未列入本包授权。作者会员页公开数据为 **615 名付费、2,478 名总会员**，属中等付费规模。产品本身另有前述独立旧版用户反馈。[档位与会员数据](https://www.patreon.com/WandAndWidgets/membership) · [产品准入档](https://foundryvtt.com/packages/exalted-scenes) | Core 13 起、验证 14，跨系统，无硬依赖。Narrator Jukebox 用于音频，Monk’s Common Display 用于共屏，两者可选。七种语言，未列中文。中文首版重点是区分「仅我预览」与「向玩家公开」。[固定清单](https://r2.foundryvtt.com/packages-public/exalted-scenes/module-8.0.1.json) |
| 3 · Hearthbound | 目录列 0.9.2 订阅获取。作者 Patreon 唯一公开付费档是 Pathfinder US$8/月，含 Premium Modules。该档与目录购买入口对应。作者会员页当次公开数据为 0 名付费、0 名总会员，缺少采用样本，无法推断单包销量。[会员页](https://www.patreon.com/c/talesofdan/membership) · [官方目录](https://foundryvtt.com/packages/hearthbound) | 目录标 Core 14+、支持 dnd5e／PF2e，推荐 Calendaria。目录下载清单实返 **0.9.1**，Core 最低及验证均 14，未列硬依赖，英／巴葡／西／世界语，未列中文。0.9.2 固定清单未取得，GitLab 发行日志要求登录；该版精确依赖与修订仍未知。[目录实际链接的清单](https://r2.foundryvtt.com/packages-public/hearthbound/module.json) · [发行日志入口](https://gitlab.com/tales-of-dan/hearthbound/-/releases) |
| 4 · Time to Roll | 1.3.0-beta.4 为受保护付费版，同为 Founder US$5/月。beta.1 日志称一名 GM 授权全桌参加，授权失效会阻止发起新操作，已有原生结果保留。公开日志最高只到 beta.1，beta.4 的具体变化、离线表现未证。与 Handouts 共用同一发布者的会员数缺口。[付费档](https://www.patreon.com/talesanvil/membership) · [更新日志](https://talesanvil.com/modules/time-to-roll/CHANGELOG.md) | Core 仅 14，验证 14.368。要求 dnd5e，未限定系统小版本，无必需第三方模块；与 abyss-roll-prompt 显式冲突。Dice So Nice 只影响表现。英／葡语，未列中文。拟借鉴原生请求、GM 两处入口与玩家的轻提示。[固定清单](https://r2.foundryvtt.com/packages-public/tales-time-to-roll/module-1.3.0-beta.4.json) |

## 查过但未列入下一项的方向

- **Mob Actor 1.3.2** 把多名杂兵放到一个 Token，作者展示的设计含顺序分摊伤害与存活数。11 月 11 日日志修了动作显示和伤害计算。其独立对照是一位 GM 用 Mob Attack 和 Quick Encounters 跑完四名角色对 60 名敌人的战斗，且保留逐个 Token。若目标只是少掷几轮，免费 Mob Attack Tool 已有批量处理；合并为一只 Token 还要决定谁实际进了法术范围、个体身上的条件怎么算。本轮缺少本桌经常跑这种规模战斗的依据。[付费产品](https://foundryvtt.com/packages/foundry-mob-actor) · [作者的处理方式](https://www.patreon.com/r2plays/posts/everything-160385216) · [更新日志](https://downloads.r2plays.games/futurehax/foundry-mob-actor/CHANGELOG.md) · [独立 GM 实战](https://www.reddit.com/r/FoundryVTT/comments/pv7mat/) · [免费对照](https://foundryvtt.com/packages/mob-attack-tool)
- **Mindful Encounters 1.3.7** 的火把倒计时和游荡遭遇检查确有桌上价值，但 8 月的作者记录已写到威胁时钟，早于 9 月基准。没有证据把这部分列为本轮的新功能。其地城探索回合也有别于 Hearthbound 的跨日行军。[威胁、火把与掷表流程](https://wiki.3deathsaves.com/mindful-encounters/doom-clock/) · [作者 8 月记录](https://www.patreon.com/3deathsaves/posts/third-save-entry-168160809)

## 后续复查入口

1. 本轮用 AnySearch 通用搜索和 Reddit 垂直搜索找发行方、旧版操作和独立用户，再读原文。另逐页读取官方付费目录第 1–22 页标题，共 1,102 条目录行，含置顶、素材和冒险。下次先对照本页和两份旧评审的包 ID，只有新工具或能说明桌上差异的更新才重开。[官方付费目录](https://foundryvtt.com/packages/premium) · [本次范围末页](https://foundryvtt.com/packages/premium?page=22)
2. 对照资料来自本机 Core 14.370 源文件、两套 dnd5e 6.1.1 清单和 ServerNext 的 6.1.1 源码映射。两套目录均有 Share Media 3.14.3、Calendaria 1.4.10、Monk’s TokenBar 14.01+local.1；这是文件与源码证据。下次若版本改变，重读清单和发行日志。尤其复核 Hearthbound 的可下载版本和 Time to Roll 的 beta.4 之后授权记录，分别查中文、作者付费会员与单包实操。
3. 用户选定方向并授权后，再按对应一节的最小用例比较。记录 GM 的实际操作次数、普通玩家所见和刷新读回；如现有工具同样省事，撤下该项优先级。原包试装另核合法授权和离线运行，按实际结果更新健康矩阵。本次仅新增选型记录，尚无开发、试装或本地玩法验收。
