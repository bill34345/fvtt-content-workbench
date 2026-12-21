import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { repeatSaveTemplate, recipients, resolveRepeatSave, sendRepeatSave, renderRepeatSave, bindRepeatOnCreate } from '../src/repeatSavePrompts';
import { applyRepeatSaveAssist, handleCombatTurnAdvance } from '../src/combatAutomationRuntime';

const scope='fvtt-json-forge';
function fixture() {
  const gm={id:'gm',isGM:true}, pc={id:'pc',isGM:false}, bystander={id:'other',isGM:false};
  const settings:any={ repeatSavePrompts:true,repeatSaveNotifyGM:true };
  const docs=new Map(), messages=new Map();
  const actor:any={id:'a',uuid:'Actor.a',type:'npc',name:'靶标',ownership:{default:3,pc:3,other:2},effects:[]};
  docs.set(actor.uuid,actor);
  const env:any={game:{users:[gm,pc,bystander],user:gm,messages,actors:[actor],settings:{get:(_:string,k:string)=>settings[k]}},
    fromUuidSync:(id:string)=>docs.get(id),
    ChatMessage:{create:async (data:any)=>{
      const m={...data,id:String(messages.size+1),author:gm,update:async(changes:any)=>{
        m.flags[scope].repeatPrompt.result=changes['flags.'+scope+'.repeatPrompt.result'];
      }};
      messages.set(m.id,m);return m;
    }}};
  const add=(id:string)=>{
    const effect:any={id,parent:actor,uuid:actor.uuid+'.ActiveEffect.'+id,statuses:new Set(['frightened']),flags:{},
      update:async (data:any)=>{effect.flags[scope]={combatEffect:data['flags.'+scope+'.combatEffect']};},
      delete:async ()=>{docs.delete(effect.uuid);actor.effects=actor.effects.filter((e:any)=>e!==effect);}};
    actor.effects.push(effect);docs.set(effect.uuid,effect);return effect;
  };
  const combat={id:'c',round:1,turn:2};
  const bind=async(effect:any)=>applyRepeatSaveAssist({sourceItem:{name:'恐惧凝视 DC 15',uuid:'Item.'+effect.id},
    targetActor:actor,effectId:effect.id,spec:{ability:'wis',dc:15,timing:'turnEnd'},environment:env});
  const answer=(id:string,total:number)=>({type:'save',author:pc,system:{ability:'wis'},speaker:{actor:'a'},
    rolls:[{total,dice:[{faces:20}]}],flags:{[scope]:{repeatAnswer:id}}});
  return {actor,add,env,bind,combat,messages,settings,answer,gm,pc,bystander};
}

test('explicit ownership, not type, default access or observer, controls repeat save whispers',()=>{
  const {env,actor,settings}=fixture();
  expect(recipients(actor,env)).toEqual(['pc','gm']);
  settings.repeatSaveNotifyGM=false;
  expect(recipients(actor,env)).toEqual(['pc']);
  actor.type='character';actor.ownership={default:3,pc:2};
  expect(recipients(actor,env)).toEqual(['gm']);
});

test('one private card per source and turn; no DC in markup, metadata or native roll request',async()=>{
  const {env,actor,add,bind,combat,messages,pc,settings}=fixture();
  const effect=add('a');await bind(effect);
  await handleCombatTurnAdvance(combat,actor.uuid,'Actor.b',env);
  await handleCombatTurnAdvance(combat,actor.uuid,'Actor.b',env);
  expect(messages.size).toBe(1);
  const m=messages.get('1');
  expect(JSON.stringify(m)).not.toContain('15');
  const root=new JSDOM('<article><div class="message-content"></div></article>').window.document.querySelector('article')!;
  env.game.user=pc;
  let args:any;
  actor.rollSavingThrow=async (...a:any[])=>{args=a;return [];};
  renderRepeatSave(env,m,root);
  const button=root.querySelector('button')!;
  expect(root.textContent).not.toContain('DC');
  button.click();await Promise.resolve();
  expect(args[0]).toEqual({ability:'wis'});
  expect(JSON.stringify(args)).not.toContain('15');
  expect(button.disabled).toBe(false);
  settings.repeatSavePrompts=false;
  await sendRepeatSave(env,actor,effect,{...combat,round:2});
  expect(messages.size).toBe(1);
});

test('a failed save keeps the source; success clears exactly one; stale and unrelated rolls do nothing',async()=>{
  const {env,actor,add,bind,combat,messages,answer,bystander}=fixture();
  const a=add('a'), b=add('b');await bind(a);await bind(b);
  await sendRepeatSave(env,actor,a,combat);
  for (const change of [{author:bystander},{system:{ability:'str'}},{speaker:{actor:'x'}},{type:'check'}]) {
    await resolveRepeatSave(env,{...answer('1',18),...change});
  }
  expect(actor.effects.length).toBe(2);
  await resolveRepeatSave(env,answer('1',14));
  expect(messages.get('1').flags[scope].repeatPrompt.result).toBe('failure');
  await resolveRepeatSave(env,answer('1',19));
  expect(actor.effects.length).toBe(2);
  await sendRepeatSave(env,actor,a,{...combat,round:2});
  await resolveRepeatSave(env,answer('2',15));
  expect(actor.effects.map((e:any)=>e.id)).toEqual(['b']);
  await sendRepeatSave(env,actor,b,combat);
  await b.delete();
  await resolveRepeatSave(env,answer('3',20));
  expect(messages.get('3').flags[scope].repeatPrompt.result).toBeUndefined();
});

test('an actual source template binds on creation, never the matching DAE projection',()=>{
  const {env,add}=fixture();
  const a=add('a');
  const item={uuid:'Item.i',name:'凝视',flags:{fvttJsonGenerator:{manualRule:{version:1}}},
    system:{description:{value:'目标须进行一次 DC 15 感知豁免。目标可在其每个回合结束时重复该豁免。'},
      activities:[{type:'save',effects:[{_id:'f'}],save:{ability:['wis'],dc:{formula:'15'}}}]},
    effects:[{id:'f',statuses:['frightened']}]};
  a.origin=item.uuid;env.fromUuidSync=()=>item;
  let change:any;a.updateSource=(c:any)=>{change=c;};
  a.flags.dae={autoCreated:true};bindRepeatOnCreate(env,a);expect(change).toBeUndefined();
  a.flags.dae={};bindRepeatOnCreate(env,a);
  expect(change['flags.'+scope+'.combatEffect']).toMatchObject({kind:'repeat-save',bound:true,dc:15});
});
test('stale prompts cannot affect the next application, or be reused after a combat rewind',async()=>{
  const {env,actor,add,bind,combat,messages,answer}=fixture();
  const a=add('a');a._source={start:{time:20}};await bind(a);
  await sendRepeatSave(env,actor,a,combat);
  await resolveRepeatSave(env,answer('1',13));
  await sendRepeatSave(env,actor,a,combat);
  expect(messages.size).toBe(1);
  await sendRepeatSave(env,actor,a,{...combat,round:2});
  a._source.start.time=30;
  await resolveRepeatSave(env,answer('2',18));
  expect(actor.effects).toHaveLength(1);
  await sendRepeatSave(env,actor,a,{...combat,round:3});
  a.duration={expired:true};
  await resolveRepeatSave(env,answer('3',20));
  expect(actor.effects).toHaveLength(1);
});

test('an unlinked save never claims the only unrelated status on a different attack',()=>{
  const effect={id:'p',statuses:['prone']};
  const attack={type:'attack',effects:[{_id:'p'}],otherActivityId:''};
  const item={effects:[effect],system:{activities:[attack,{type:'save',id:'s',effects:[]}]}};
  expect(repeatSaveTemplate(item)).toBeUndefined();
  attack.otherActivityId='s';
  expect(repeatSaveTemplate(item)).toBe(effect);
});

test('a second activity cannot inherit another status save',()=>{
  const {env,add}=fixture();
  const a=add('b');a.statuses=new Set(['prone']);
  a.origin='Item.i';a.system={origin:{profile:'b'}};
  env.fromUuidSync=()=>({uuid:a.origin,flags:{fvttJsonGenerator:{manualRule:{version:1}}},
    system:{description:{value:'目标须进行一次 DC 15 感知豁免。目标可在其每个回合结束时重复该豁免。'},
      activities:[{type:'save',effects:[{_id:'a'}],save:{ability:['wis'],dc:{formula:'15'}}},{type:'attack',effects:[{_id:'b'}]}]},
    effects:[{id:'a',statuses:['frightened']},{id:'b',statuses:['prone']}]});
  a.updateSource=()=>{throw Error('wrong effect');};
  bindRepeatOnCreate(env,a);
});
