# Foundry v14 画墙工具与模块核对方法

三个环境的实际模块清单、运行版本和采样记录已归档至私有运维仓。

## 模块状态的核对口径

已安装包、已保存的世界配置和当前运行状态是三个证据层级。安装包以 manifest 为依据，当前运行状态可以读取 GM 模块管理器的初始状态。分别比较各层证据，避免把界面缺席推断为磁盘上没有安装。

## 自由画墙工具的官方核对

最吻合描述的是Monk’s Wall Enhancement，但用户回忆不能单独证明唯一身份。官方[功能说明](https://github.com/ironmonk108/monks-wall-enhancement#usage--current-features)包含Freehand Wall Drawing和Convert Drawing to Walls；[14.01手绘实现](https://github.com/ironmonk108/monks-wall-enhancement/blob/14.01/monks-wall-enhancement.js#L484-L513)把手绘轨迹简化为Wall；[Drawing转换路径](https://github.com/ironmonk108/monks-wall-enhancement/blob/14.01/monks-wall-enhancement.js#L1146-L1238)创建墙，并删除原被转换Drawing。这是行为说明，当前任务未执行转换或绘图。

| 模块 | 准确发布来源 | V14声明／系统依赖 |
|---|---|---|---|
| Monk’s Wall Enhancement／monks-wall-enhancement | [14.01发布，2026-04-20](https://github.com/ironmonk108/monks-wall-enhancement/releases/tag/14.01)；[manifest](https://github.com/ironmonk108/monks-wall-enhancement/releases/latest/download/module.json) | minimum14／verified14，无systems限制、relationships为空；libWrapper源码路径可选 |
| Advanced Drawing Tools／advanced-drawing-tools | [v14.0.0发布，2026-06-29](https://github.com/DawidIzydor/advanced-drawing-tools/releases/tag/v14.0.0)；[准确发布manifest](https://github.com/DawidIzydor/advanced-drawing-tools/releases/download/v14.0.0/module.json) | minimum14／verified14，无systems限制，要求lib-wrapper |

ADT的[功能表](https://github.com/DawidIzydor/advanced-drawing-tools#feature-overview)主要是Drawing图形／样式／多边形编辑，没有把自由画墙列为主要功能；[发行说明](https://github.com/DawidIzydor/advanced-drawing-tools/blob/v14.0.0/RELEASE_NOTES.md)说明V14／PixiJS8适配。其Foundry展示页Verified13与精确发布manifest不一致，不能据展示页判定v14.0.0不支持V14。

两者的相关实现使用 Foundry 的 Drawing、Wall 和 Scene 接口，已核对的代码未发现 dnd5e 专属调用或系统版本限制。兼容性结论以发布说明、manifest 和源码为依据。手绘与 Drawing 转墙仍需在受控场景中验收墙段生成、预览和清理。
