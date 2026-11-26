# Foundry 动效制作与审片

## 草演到透明图层

在仓库根执行。需要 Python、Pillow、FFmpeg 和 FFprobe。可先直接跑 [固定目标工程](../assets/fixed-contact/project.json)，工具自带格板和两枚棋子。正式草演传入 `--background <地图文件>` 和 `--token <目标头像>`，核对实际比例及遮挡。背景不含已绘棋子。

```powershell
$skill = '.agents/skills/rng-vfx'
$project = "$skill/assets/fixed-contact/project.json"
$evidence = 'I:/OpenCode/fvttV12JsonGenerator-data/acceptance/my-vfx'
python -B -X utf8 "$skill/scripts/make_vfx.py" $project --stage blockout --out "$evidence/blockout"
python -B -X utf8 "$skill/scripts/make_vfx.py" $project --stage export --out "$evidence/v1"
```

复制工程和透明素材到本次资料目录再编辑。按每层的 `[秒, x, y, 宽度, 旋转角, 透明度]` 调姿态。坐标可锚在场景、目标、实时扫边或落点；每层指定画在棋子前方或背后。先审动作，确认后在同一时间轴替换透明素材。每轮输出用新目录。

草演生成 `blockout-1x.mp4`。导出生成 `preview-1x.mp4`、`rear.webm`、`front.webm`、按锚点拆出的透明片及 `layers.json`。运行时依赖真实遮挡、位移或显形时，核对关键交接前后以及双端实际播放。

## 原速审片

复制 [审片输入模板](review.example.json)，填旧版、候选和关键时间。视频路径相对于清单目录，也可通过 `--media-root` 指定。遇到画面尺寸不同，按同一机位裁剪对应画面。

```powershell
python -B -X utf8 "$skill/scripts/review_vfx.py" compare "$evidence/review.json" --out "$evidence/comparison"
```

工具生成原速并排视频、关键帧和审片记录。先看动作全程，再看接触前后、遮挡变化和退场。记录能指到秒数的差别、是否通过、继续修改或换方向的理由。

上游 [`capture_strip.py`](../scripts/capture_strip.py) 适用于独立的 `window.fx` 原型页。它需要 Playwright 和 Chromium。本仓默认用离线视频审片；实际 Foundry 页面按项目浏览器和环境约定取证。
