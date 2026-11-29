# Issue tracker：本地 Markdown

本项目的规格、实施票据和评论保存在当前工作树下的 `.scratch/`。Matt Pocock 的工程技能读取本文件确定 Tracker。

## 文件约定

- 一个功能一个目录 `.scratch/<feature-slug>/`，规格写入 `spec.md`。
- 每个实施票据占一个 `issues/<NN>-<slug>.md`，编号从 `01` 起。
- 在票据开头附近用 `Status:` 记录状态。在末尾的 `## Comments` 追加评论和讨论记录。
- 技能要求发布到 Issue Tracker 时，在对应的功能目录写入 Markdown。技能要求读取票据时，按路径或编号读取相应文件。

## Wayfinder

- 地图用 `.scratch/<effort>/map.md`，包含说明、已定事项及待查问题。
- 子票据用同目录的 `issues/<NN>-<slug>.md`，以 `Type:` 标注类别，`Status:` 标注 `claimed` 或 `resolved`。
- `Blocked by: NN, NN` 记录前置票据。前置均为 `resolved` 时可处理该票据。开工前写 `Status: claimed`。
- 解决时在票据追加 `## Answer`，置为 `resolved`，在地图的已定事项里记结论和链接。
