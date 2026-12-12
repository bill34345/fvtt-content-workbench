
# Forge 独立法术来源

GM 从角色目录或物品目录打开 Forge，在顶部选择 **法术**。一次准备一条法术。

- **已有标准资料**。选择 Markdown 文件、展开「粘贴或编辑标准资料」，或点击「载入疗伤术示例」。预览和创建都在本地处理，不需要 AI。
- **只有普通原文**。在「普通原文 · AI 整理」粘贴完整规则，或选择文字文件。先保存并测试 AI 连接，再点「使用 AI 整理原文」。这一步会把原文发送给所选模型，可能产生费用。整理成功会替换标准资料。模型只整理 YAML 头，原文保留为正文。发现遗漏时可直接改标准资料，不必重发。若改动了普通原文，请重新整理或同步修改标准资料，再保存或预览。

只改环阶、伤害骰、每档增加骰数或模板尺寸时，可以点「快速编辑」。这里仅列出已填写且可直接修改的字段。「应用修改」会写回标准资料，正文仍需手动核对。要添加字段或修改完整说明，点「编辑完整资料」。

点击「预览法术」后，对照原文检查施法时间、范围、伤害、豁免成功时的结果、升环及后续活动。若「差异待核对」列出问题，点「核对成长」或「核对豁免」可回到编辑区检查对应字段。此提示只覆盖能明确识别的表述，仍需核对多活动规则与 GM 裁定。点「创建法术」后可打开卡片。新卡默认在物品目录 **Forge → Spell**，也可在工作台的「归档位置」另选文件夹。

法术优先使用同名系统法术的图标。也可点击「图库」或上传 12 MB 以下的 PNG、JPEG、WebP。在同一窗口切换对象后重新预览同一份法术，保留已选图标。改用另一个法术标识时需重新选图。自选图片在确认创建时上传，保存资料不包含上传的图片。

## 来源契约

YAML 头用两行 `---` 包围，后面接完整规则正文。一次处理一条法术。名称按来源填写，双语名称采用「中文 English」。`identifier` 使用小写英文字母、数字和连字符。以下示例可直接生成。

```yaml
---
kind: spell
rules: 2024
name: 疗伤术 Cure Wounds
identifier: cure-wounds
source: SRD 5.2.1
level: 1
school: abj
activation: {type: action}
duration: {units: inst}
range: {units: touch}
components: [vocal, somatic]
target: {type: creature, count: 1}
activity:
  type: heal
  healing: {type: healing, dice: 2d8, bonus: '@mod', scaling: 2}
---
你触碰的一个生物恢复 2d8 加上你的施法属性调整值的生命值。

**使用更高环阶的法术位。** 法术位每比 1 环高一环，治疗量增加 2d8。
```

| 字段 | 可填写内容 |
| --- | --- |
| `kind`、`rules`、`level`、`school` | 固定 `spell` 与 `2024`。环阶为 0–9，0 代表戏法。学派为 `abj`、`con`、`div`、`enc`、`evo`、`ill`、`nec`、`trs`。 |
| `source` | 可选的出处。正文保留完整规则，常用 Markdown 标记渲染为 HTML。 |
| `activation` | `action`、`bonus`、`reaction`、`minute`、`hour`。以分钟或小时计时填写正整数 `value`，反应填写 `condition`。 |
| `duration`、`range` | 时长支持 `inst`、`round`、`minute`、`hour`、`day`、`disp`、`dstr`、`perm`、`spec`。距离支持 `self`、`touch`、`ft`、`mi`、`spec`、`any`。按单位填写数值。 |
| `components`、`materials` | 列出 `vocal`、`somatic`、`material`、`ritual`、`concentration`。有材料成分时填写 `materials.value`，可附 `cost`（GP）和 `consumed`。 |
| `target` | `type` 支持 `self`、`creature`、`creatureOrObject`、`willing`、`ally`、`enemy`、`object`、`space`、`any`。可填写 `count`、`special`。范围模板支持锥形 `cone`、立方 `cube`、柱形 `cylinder`、线形 `line`、弥漫 `radius`、球形 `sphere`。填 `template.size`，线形加 `width`，柱形加 `height`，尺寸单位都是英尺。 |
| `gm` | 填写需要人工裁定的规则。正文和提示会一起出现在法术说明中，预览的「GM 裁定」区域显示提示。核对后可直接创建。 |

### 主活动与后续活动

在 `activity` 填写主活动。主活动继承法术的施法时间、时长、范围和目标。带环阶的主活动使用法术位，戏法不消耗法术位。法术攻击加值和豁免 DC 由施法者决定。

| `activity.type` | 需要的信息 |
| --- | --- |
| `attack` | `attack: melee` 或 `ranged`，加 `damage` 列表。 |
| `save` | `save` 为 `str`、`dex`、`con`、`int`、`wis` 或 `cha`，`onSave` 为 `none`、`half` 或 `full`，以及 `damage` 列表。只有豁免无伤害时用 `onSave: none`，省略 `damage` 并填写 `gm`。 |
| `damage` | 有伤害并且没有攻击或豁免时，填写 `damage` 列表。 |
| `heal` | `healing` 一项，类型为 `healing` 或 `temphp`。 |
| `utility` | 只提供原生施法入口并保留规则说明。需填写 `gm`。 |

伤害每项填写确定的伤害类型与 `dice: NdM`，例如 `{type: fire, dice: 8d6, scaling: 1}`。治疗使用同样的骰式。可选 `bonus` 为整数或 `'@mod'`，`scaling` 为每档额外增加的同种骰数。带环法术按高环法术位成长，戏法按角色等级档成长。例如 3 环法术的伤害为 8d6、`scaling: 1` 时，4 环为 9d6。需要选择伤害类型、使用复合公式、增加目标、应用状态或召唤时，保留完整正文，并在 `gm` 中写明手动步骤。

同一次施法还有后续动作、持续伤害或再次豁免时，可在 YAML 头中增加与 `activity` 同级的 `followups` 列表。每项使用上表相同的活动字段，另填不重复的 `name`。有指定动作时写 `activation`，省略表示由 GM 按时机手动触发。后续活动不再扣法术位，不会自动开始另一段专注。后续活动不再提示放置模板，也不会记住首次施法的目标和环阶。GM 应按原文核对目标、时限、升环和触发条件，再点击相应活动。

以下是自制法术「回响印记 Sustained Echo」的部分 YAML，演示主活动与后续活动的配合。[完整可预览资料](../tests/fixtures/forge-spells/sustained-echo.md)还包含施法时间、目标及原文。

```yaml
activity:
  type: save
  save: wis
  onSave: half
  damage: [{type: psychic, dice: 3d6, scaling: 1}]
followups:
  - name: 脉冲 Pulse
    type: damage
    activation: {type: bonus}
    damage: [{type: psychic, dice: 1d6}]
  - name: 再次豁免 Repeat Save
    type: save
    save: wis
    onSave: none
  - name: 余响 Echo
    type: damage
    damage: [{type: thunder, dice: 1d4}]
gm: 由 GM 判断印记是否仍生效，按时机使用后续活动，并在豁免成功时结束。
```

## 交付范围

点「保存到资料库」留存原文或标准资料。调整后再次保存，可在资料详情的「已保存版本」中切换同一 `identifier` 的版本。仅有普通原文的草稿尚无标识，单独列为「法术原文草稿」。跨浏览器使用时，导出资料库后需在支持法术资料的 Forge 中导入。关闭工作台时若提示放弃未保存的法术草稿，请取消关闭并返回保存。保存资料不会创建世界卡片。相同 `identifier` 和预览内容再次确认时复用已核对的卡片。相同标识的内容若有变化，需给变体另取标识，已有卡片不会被覆盖。

独立法术入口不支持 PDF、批量、单卡 JSON 下载、CLI/Web 生成、旧版投影或自动更新已有角色及装备的法术引用。[首批实机记录](reviews/2026-11-17-forge-standalone-spell.md)仅涵盖当时的功能。

样例根据 [Wizards of the Coast SRD 5.2.1](https://www.dndbeyond.com/srd) 改写为中文，依据 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。
