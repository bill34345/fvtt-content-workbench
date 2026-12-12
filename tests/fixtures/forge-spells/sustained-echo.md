---
kind: spell
rules: 2024
name: 回响印记 Sustained Echo
identifier: sustained-echo
level: 2
school: evo
activation: {type: action}
duration: {units: minute, value: 1}
range: {units: ft, value: 60}
components: [vocal, concentration]
target: {type: creature, count: 1}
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
---
60 尺内一个生物进行感知豁免，失败受到 3d6 心灵伤害并被标记，成功伤害减半且不会被标记。
每高一环，初次伤害增加 1d6。专注至多一分钟。你的后续回合可以用附赠动作令其受到 1d6 心灵伤害。
目标每回合结束重复豁免，成功终止印记，失败受到 1d4 雷鸣伤害。
