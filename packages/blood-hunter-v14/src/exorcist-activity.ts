export const EXORCIST_DAMAGE_ID = 'bhExorcistDamage';

export function exorcistDamageActivity() {
  return {
    _id: EXORCIST_DAMAGE_ID,
    type: 'damage',
    name: '驱魔血咒：原控制者心灵伤害',
    activation: { type: 'special' },
    target: { affects: { type: 'creature', count: '1' }, prompt: false },
    consumption: { targets: [] },
    damage: { parts: [{ number: 3, denomination: 6, types: ['psychic'] }] },
    midiProperties: { automationOnly: true },
  };
}
