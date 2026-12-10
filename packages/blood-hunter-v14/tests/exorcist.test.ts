import { expect, test } from 'bun:test';
import { compileBloodHunterV14Package } from '../src/index.ts';
import { makeBloodHunter2024Fixture } from './fixture.ts';

test('does not export the legacy one-target save-and-damage shortcut on Exorcist', () => {
  const source = makeBloodHunter2024Fixture();
  const entry = source.optionalfeature.find(feature => feature.ENG_name === 'Blood Curse of the Exorcist')!;
  const amp = 'c56153370be72a57', loss = '820cb5c65fcdcab6';
  source.foundryOptionalfeature!.push({
    name:entry.name, source:entry.source,
    activities:[{
      _id:amp, name:'增幅：驱魔血咒', type:'save',
      activation:{type:'bonus',value:1},
      consumption:{targets:[{type:'itemUses',target:'blood-maledict',value:'1'}]},
      damage:{onSave:'none'}, save:{ability:['wis'],dc:{calculation:'int'}},
      midiProperties:{triggeredActivityId:loss},
    },{
      _id:loss, name:'增幅失血', type:'damage',
      activation:{type:'special',value:null},
    }],
    flags:{'midi-qol':{onUseMacroName:`[postActiveEffects]ActivityMacro-${amp},[preDamageApplication]ActivityMacro-${loss}`}},
  });
  const pkg = compileBloodHunterV14Package(source);
  const item = pkg.features.find((feat: any) => feat.system.activities[amp]) as any;
  const activated = item.system.activities[amp];
  expect(activated.type).toBe('utility');
  expect(activated.activation.type).toBe('bonus');
  expect(activated.consumption.targets[0]).toMatchObject({type:'itemUses', value:'1'});
  expect(activated).not.toHaveProperty('save');
  expect(activated).not.toHaveProperty('damage');
  expect(activated).not.toHaveProperty('midiProperties');
  expect(item.system.activities[loss].midiProperties).toEqual({automationOnly:true});
  expect(item.flags['midi-qol'].onUseMacroName).toBe('');
  expect(item.system.activities.bhExorcistDamage).toMatchObject({
    type: 'damage', target: { affects: { type: 'creature', count: '1' } }, consumption: { targets: [] },
    damage: { parts: [{ number: 3, denomination: 6, types: ['psychic'] }] },
    midiProperties: { automationOnly: true },
  });
});
