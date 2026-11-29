# 项目通用动效技能采用 rng-vfx

用户在霜棱冲击与炽矢冲击两次同条件试做后决定“我们用这个做我们的特效skill，其他2个进入归档。我们本地的 `foundry-vfx-workflow` 也进入归档”。项目入口为 [rng-vfx](../../.agents/skills/rng-vfx/SKILL.md)，在打开包含此入口的项目工作区后可点选或用 `$rng-vfx` 调用。其他支持项目级 Agent Skills 的客户端可直接阅读同一入口。

## 来源和本仓适配

- 固定上游试做版本 `4d906cff49a82aeb7c0b3a99b82b193320934fa0`，保留原始英文入口、参考、捕帧脚本和 MIT 许可。中文主动入口保留上游的力与材质、实际机位的主形、参考分拍、分层制作和同条件自审。 [固定源版本](https://github.com/MRRengi/rng-vfx/tree/4d906cff49a82aeb7c0b3a99b82b193320934fa0/skills/rng-vfx) · [本地许可](../../.agents/skills/rng-vfx/LICENSE)
- [可执行制作与审片](../../.agents/skills/rng-vfx/references/foundry-production.md)复用原项目的时间轴、离线透明合成和原速对照工具，提供新样例。四季案例目录和旧入口的完整工具留在归档中。
- 霜棱冲击主测范围和离场，炽矢冲击主测跨格飞行和触点交接。两次均保留首版、定版和修改记录，以用户对 C 路线的选择决定采用。每路实现和渲染器有差异。离线成片和实际 Foundry 播放分别验证。

## 本机历史位置

- `20261121-112037-vfx-reference-bakeoff` 工作树的 `docs/archive/foundry-vfx-workflow/` 保存原流程、案例、工具及资产。四季和裂地的具体工程依旧可从该工作树打开。
- `20261126-143238-frost-impact-skill-bakeoff` 工作树的 `.local/vfx-skill-trial/effekseer/` 保存 Effekseer 固定版本、工具链和原生配方。该副本属于历史试验资料。
- 项目资料 `acceptance/2026-11-26-ice-vfx-skill-bakeoff/` 与 `acceptance/2026-11-26-ember-bolt-skill-bakeoff/` 各自保存三路的原速影片、修改记录与可读回的源文件。归档按原位置保留两轮证据。
