# 检定请求 Exploration Roll Requests

独立 Foundry 模组，目标为 Core 14.370 和 dnd5e 6.1.1。当前可从棋子右键面板发出敏捷豁免请求。

1. GM 在地图上选中参与的棋子，右键任意一枚已经选中的棋子，点「请求检定」。
2. 核对名单，可填写难度等级 DC，再点「发送请求」。被点名的玩家可以点地图底部提示或聊天请求，进入角色对应的原生投骰窗口。
3. GM 在检定请求面板看每个人的进度、原生聊天骰值和有 DC 时的成败。用名单上的「代掷」为 NPC 或离席角色掷骰。面板可从 GM 聊天里的请求重新打开。

关闭原生投骰窗口会保留待掷状态。请求与原生骰通过聊天记录关联。骰值从原生结果消息按权限读取。

dnd5e 世界的「挑战可见性」设为全部显示时，公开请求可显示 DC，玩家只在可读的骰值上看见成败。「仅显示其他玩家」和「隐藏全部」会隐藏 GM 请求的 DC 和成败，公开骰继续显示点数。隐藏的 DC 只保留在发起请求的 GM 页面，页面刷新、换设备或换 GM 后只能从聊天回查骰值。已经公开的 DC 属于历史公开记录。

```powershell
bun run test:exploration-roll-requests
bun run typecheck:exploration-roll-requests
bun run build:exploration-roll-requests
```

构建生成 `dist/module` 和 `dist/fvtt-exploration-roll-requests.zip`。
