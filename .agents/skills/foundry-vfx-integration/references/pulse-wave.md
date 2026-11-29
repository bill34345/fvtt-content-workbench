# 脉冲波动 Pulse Wave 案例

历史用例为本地 30002 的既有 `cor-cotn`，Core 14.370、dnd5e 6.1.1。下列证据相对于 [项目资料目录](../../../../docs/runbooks/worktree-development.md#纯资料转换) 中的 `acceptance/2026-11-26-pulse-wave-vfx/`，另有单独的基线与部署目录。后续任务按现场版本和授权选择实例。

| 阶段 | 本次结果与可复用教训 | 证据 |
|---|---|---|
| 基线 | 雾凇霜缚实放由 AA 播放，脉冲波动无既有 AA 匹配，原 ClassPack 提供推拉结算，基线实测推离 15 尺。正式角色卡缺该能力时，专用角色嵌入原合集条目，从普通角色卡验证。 | `acceptance/2026-11-26-rime-binding-ice-baseline/chrome-native-cast-receipt.json`、`acceptance/2026-11-26-pulse-wave-baseline/chrome-pulse-baseline-receipt.json` |
| 审片 | 发光扇面和地尘带曾连续被否决。出手阶段获认可后，固定其时长与机位，单独对照蓄力；同时检查正常缩放下形体是否连续。 | `comparison-ground-pressure/审片记录.md`、`pulse-push-charge-review/审片记录.md` |
| 时机与锚点 | 主波在确认锥形后按原生区域放置。GM 在原法术卡上裁定失败，实际向外移动才起尘。末段擦地在减速时产生，停稳后只剩已起的尘散去。起尘在移动中发生这一点由双端事件与录像核对。 | `live-ground-gm-20261127/验收记录.md`、`live-push-scrape-20261127/验收记录.md` |
| 真实画面与界面 | 早期有播放事件但画布视频纹理停在首帧；之后用画布实录确认。卡片重绘曾覆盖插件按钮，修正后在原卡实放。复选框对齐以右栏近图检查。 | `design.md`、`live-card-direction-20261127/r3-05-gm-card-direction.png`、`live-card-direction-20261127/r5-checkbox-aligned.png` |
| AA 对照 | 改了内部标识的双语条目仍触发自研。AA 明确匹配后被当次阻止，另一次雾凇霜缚正常启动 AA。纯中文与纯英文分别有自动测试，本次双开实测是双语名。 | `aa-priority-20261128/aa-runtime-trace.json` |
| 恢复与上线 | 特效与触发的本地证据继续保留。线上另查实际安装包与模组启用。测试法术位补充前漏记原值，收尾未能精确恢复。 | `maintenance/2026-11-28-8080-feature-cinematics/gm-enable-receipt.json`（相对于项目资料目录） |

本例的格数、曲线、素材和按钮选择属于脉冲波动。后续效果可以复用验证方法，并按自己的规则、接触材质与使用场景决定画面和操作。
