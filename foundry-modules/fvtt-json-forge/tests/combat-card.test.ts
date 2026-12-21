import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { endCardEffect, refreshCardTargets } from '../src/combatCard';
import { renderCombatRuleAssist } from '../src/combatAutomationRuntime';

function card() {
  const root = new JSDOM(
    '<li><div class="message-content"><midi-damage-application><button class="apply-button">应用</button></midi-damage-application><section data-bcr-bloodied-attack></section><effect-application><option value="Actor.s.Item.i.ActiveEffect.g"></option></effect-application></div></li>',
  ).window.document.querySelector('li')!;
  function token(id: string) {
    const actor: any = {
      name: id,
      uuid: 'Actor.' + id,
      effects: [],
      system: { traits: { size: 'med' } },
      async createEmbeddedDocuments(_: string, data: any[]) {
        const created = { ...data[0], id: 'effect' + actor.effects.length };
        actor.effects.push(created);
        return [created];
      },
      async deleteEmbeddedDocuments(_: string, ids: string[]) {
        actor.effects = actor.effects.filter((e: any) => !ids.includes(e.id));
      },
    };
    return { id, actor, name: id, uuid: 'Scene.s.Token.' + id };
  }
  const [source, a, b] = [token('s'), token('A'), token('B')] as const;
  const effect = {
    id: 'g',
    uuid: 'Actor.s.Item.i.ActiveEffect.g',
    statuses: new Set(['grappled']),
    flags: { fvttJsonGenerator: { conditionLifecycle: { version: 1, mode: 'gm' } } },
  };
  const activity: any = { id: 'attack', type: 'attack', effects: [{ _id: 'g' }] };
  const item: any = {
    id: 'i',
    uuid: 'Actor.s.Item.i',
    actor: source.actor,
    system: { activities: new Map([['attack', activity]]), description: { value: '目标陷入受擒状态（逃脱 DC 13）。' } },
    effects: new Map([['g', effect]]),
  };
  const message: any = {
    id: 'm',
    type: 'usage',
    speaker: { token: 's' },
    getAssociatedItem: () => item,
    getAssociatedActivity: () => activity,
    system: {
      targets: [{ token: a.uuid }],
      midi: { records: { s: { A: { uuid: a.uuid, targets: true, hit: true, hitClass: 'hit' } } } },
    },
  };
  const env: any = {
    game: { user: { isGM: true, targets: [b] }, actors: [a.actor, b.actor, source.actor] },
    canvas: { scene: { id: 's', tokens: [source, a, b] } },
  };
  const render = () => renderCombatRuleAssist(message, root, env);
  const action = (id: string) => root.querySelector<HTMLButtonElement>('[data-forge-combat-action="' + id + '"]');
  return { root, source, a, b, message, env, activity, item, effect, render, action };
}

const flush = () => new Promise((r) => setTimeout(r, 5));

test('a hit binds the recorded Token even after retargeting, once across rerenders and double clicks', async () => {
  const { root, a, b, render, action, effect } = card();
  Object.assign(effect, { duration: { value: Infinity, units: 'seconds' } });
  render();
  render();
  expect(root.querySelector('effect-application')).toBeNull();
  expect(root.querySelector('midi-damage-application .apply-button')).toBeTruthy();
  expect(root.querySelector('[data-bcr-bloodied-attack]')).toBeTruthy();
  expect(action('release-grapple')).toBeNull();
  const button = action('apply-grapple')!;
  button.click();
  button.click();
  await flush();
  expect(a.actor.effects).toHaveLength(1);
  expect(b.actor.effects).toHaveLength(0);
  root.querySelector('[data-forge-combat-assist]')!.remove();
  render();
  expect(action('apply-grapple')).toBeNull();
  action('release-grapple')!.click();
  await flush();
  expect(a.actor.effects).toHaveLength(0);
});

test('async native tray filters only the exact owned UUID, retaining another item with the same short ID', async () => {
  const { render, root, effect } = card();
  const tray: any = root.querySelector('effect-application')!;
  tray.replaceChildren();
  render();
  const foreign = { id: 'g', uuid: 'Actor.x.Item.x.ActiveEffect.g' };
  tray.effects = [effect, foreign];
  tray.innerHTML =
    '<ul><li class="effect" data-id="g" data-uuid="' +
    effect.uuid +
    '"></li><li class="effect" data-id="g" data-uuid="' +
    foreign.uuid +
    '"></li></ul>';
  await flush();
  expect(tray.effects).toEqual([foreign]);
  expect(root.querySelectorAll('.effect')).toHaveLength(1);
});

test('a known miss, hidden card or undone use cannot be executed', () => {
  for (const mode of ['miss', 'hidden', 'undone']) {
    const { message, render, action } = card();
    if (mode === 'miss') message.system.midi.records.s.A.hit = false;
    if (mode === 'hidden') message.isContentVisible = false;
    if (mode === 'undone') message.flags = { 'midi-qol': { undone: true } };
    render();
    expect(action('apply-grapple')).toBeNull();
  }
});

test('native attack targets override usage targets, and a deleted token never falls back to a live map target', async () => {
  const { message, render, a, b, action, env, root } = card();
  message.system = { targets: [{ token: b.uuid }] };
  const attack = {
    ...message,
    id: 'hit',
    type: 'attack',
    system: { evaluatedTargets: [{ token: a.uuid, ac: 10, isMiss: false }] },
  };
  message.getAssociatedRolls = () => [attack];
  render();
  expect(root.querySelector('.forge-target')?.textContent).toContain('A');
  env.canvas.scene.tokens = env.canvas.scene.tokens.filter((token: any) => token !== a);
  action('apply-grapple')!.click();
  await flush();
  expect(b.actor.effects).toHaveLength(0);
  expect(a.actor.effects).toHaveLength(0);
  expect(action('apply-grapple')?.disabled).toBe(true);
});

test('a native condition applies through dnd5e to the recorded token, independently of the grapple', async () => {
  const { render, a, b, root, item, activity, message, action } = card();
  const view = root.ownerDocument.defaultView!;
  const applied: any[] = [];
  view.customElements.define(
    'effect-application',
    class extends view.HTMLElement {
      async _applyEffectToActor(effect: any, actor: any) {
        applied.push([effect.id, actor.uuid]);
        actor.effects.push({ id: 'applied' });
        return { id: 'applied' };
      }
    },
  );
  item.effects.set('p', {
    id: 'p',
    uuid: item.uuid + '.ActiveEffect.p',
    name: '倒地 Prone',
    statuses: ['prone'],
    flags: {
      fvttJsonGenerator: {
        conditionLifecycle: { version: 1, mode: 'gm', sourceText: '若目标为大型或更小，则目标陷入倒地状态。' },
      },
    },
  });
  activity.effects.push({ _id: 'p' });
  const calls: any[] = [];
  message.setFlag = async (...args: any[]) => calls.push(args);
  render();
  action('condition-attack-p')!.click();
  await flush();
  expect(applied).toEqual([['p', a.actor.uuid]]);
  expect(b.actor.effects).toHaveLength(0);
  expect(action('apply-grapple')).toBeTruthy();
  expect(calls[0][0]).toEqual('fvtt-json-forge');
  expect(calls[0][2]).toEqual({ effectId: 'applied' });
});

test('multi-target selection is explicit, and a release cannot touch the second target', async () => {
  const { render, action, message, root, a, b } = card();
  message.system.midi.records.s.B = { uuid: b.uuid, targets: true, hit: true };
  render();
  expect(action('apply-grapple')?.disabled).toBe(true);
  const choose = (uuid: string) => {
    if (!root.querySelector('select')) root.querySelector<HTMLButtonElement>('.forge-target')!.click();
    const select = root.querySelector('select')!;
    select.value = uuid;
    select.dispatchEvent(new root.ownerDocument.defaultView!.Event('change'));
  };
  choose(a.uuid);
  action('apply-grapple')!.click();
  await flush();
  choose(b.uuid);
  action('apply-grapple')!.click();
  await flush();
  expect(b.actor.effects).toHaveLength(1);
  choose(a.uuid);
  action('release-grapple')!.click();
  await flush();
  expect(a.actor.effects).toHaveLength(0);
  expect(b.actor.effects).toHaveLength(1);
});

test('a bloodied rider stays with Boss Combat Reminders for the base and its variant', () => {
  for (const id of ['attack', 'variant']) {
    const { item, env, render, root, activity } = card();
    const boss = 'fvtt-boss-combat-reminders';
    env.game.modules = new Map([[boss, { active: true }]]);
    item.actor.system.isNPC = true;
    item.flags = {
      [boss]: {
        bloodiedAttacks: { attack: { variant: { id: 'variant', mode: 'replace' }, rider: { effectId: 'g' } } },
      },
    };
    activity.id = id;
    render();
    expect(root.querySelector('[data-forge-combat-assist]')).toBeNull();
    expect(root.querySelector('[data-bcr-bloodied-attack]')).toBeTruthy();
  }
});

test('an unrelated damage roll, a player, or a plain attack gets no footer', () => {
  for (const mode of ['damage', 'player', 'plain']) {
    const { item, message, env, render, root } = card();
    if (mode === 'damage') message.type = 'damage';
    if (mode === 'player') env.game.user.isGM = false;
    if (mode === 'plain') {
      item.flags = { fvttJsonGenerator: { manualRule: { version: 1 } } };
      item.system.description.value = '普通攻击';
      item.effects.clear();
    }
    render();
    expect(root.querySelector('[data-forge-combat-assist]')).toBeNull();
    expect(root.querySelector('effect-application')).toBeTruthy();
  }
});

test('GM target override survives a card update, skip is independent, and scene swaps cannot redirect an action', async () => {
  const { render, action, root, a, b, env } = card();
  render();
  root.querySelector<HTMLButtonElement>('.forge-target')!.click();
  root.querySelector<HTMLButtonElement>('.forge-adjudication button')!.click();
  expect(root.querySelector('.forge-target')!.textContent).toBe('B');
  root.querySelector('[data-forge-combat-assist]')!.remove();
  render();
  expect(root.querySelector('.forge-target')!.textContent).toBe('B');
  root.querySelector<HTMLButtonElement>('.forge-target')!.click();
  root.querySelector<HTMLButtonElement>('.forge-action-row button:last-child')!.click();
  await flush();
  expect(action('apply-grapple')).toBeNull();
  expect(root.textContent).toContain('已跳过');
  expect(b.actor.effects).toHaveLength(0);
  env.game.user.targets = [a];
  root.querySelector<HTMLButtonElement>('.forge-adjudication button')!.click();
  env.canvas.scene = { id: 'new', tokens: [{ ...a, uuid: 'Scene.new.Token.A' }] };
  action('apply-grapple')!.click();
  await flush();
  expect(a.actor.effects).toHaveLength(0);
});

test('a failed ActiveEffect creation does not produce a successful receipt', async () => {
  const { render, action, a, root } = card();
  a.actor.createEmbeddedDocuments = async () => [];
  render();
  action('apply-grapple')!.click();
  await flush();
  expect(action('apply-grapple')?.disabled).toBe(false);
  expect(root.textContent).toContain('受擒效果未创建');
  expect(root.textContent).not.toContain('已受擒');
});

test('an activity on a different branch cannot claim another activity’s grapple, nor a timed effect', () => {
  for (const mode of ['timed', 'other', 'native']) {
    const { activity, effect, render, root, action } = card();
    if (mode === 'other') activity.effects = [];
    if (mode === 'timed') Object.assign(effect, { duration: { units: 'round', value: 1 } });
    if (mode === 'native') effect.flags.fvttJsonGenerator.conditionLifecycle.mode = 'native';
    render();
    expect(action('apply-grapple')).toBeNull();
    expect(root.querySelector('effect-application')).toBeTruthy();
  }
});

test('an explicit reassignment shows the new name in the picker and keeps its receipt after a client reload', async () => {
  const { root, message, render, action, env, a, b } = card();
  const stored: Record<string, unknown> = {};
  message.setFlag = async (_scope: string, key: string, data: any) => {
    stored[key.slice('settlements.'.length)] = data;
  };
  render();
  root.querySelector<HTMLButtonElement>('.forge-target')!.click();
  root.querySelector<HTMLButtonElement>('.forge-adjudication button')!.click();
  root.querySelector<HTMLButtonElement>('.forge-target')!.click();
  expect(root.querySelector('select')!.value).toBe(b.uuid);
  action('apply-grapple')!.click();
  await flush();
  const fresh = { ...message, flags: { 'fvtt-json-forge': { settlements: structuredClone(stored) } } };
  root.querySelector('[data-forge-combat-assist]')!.remove();
  const scene = env.canvas.scene;
  env.canvas.scene = { id: 'unrelated', tokens: [] };
  renderCombatRuleAssist(fresh, root, env);
  expect(action('apply-grapple')?.disabled).toBe(true);
  const damage = root.querySelector('midi-damage-application');
  env.canvas.scene = scene;
  refreshCardTargets(root.ownerDocument);
  refreshCardTargets(root.ownerDocument);
  expect(root.querySelectorAll('[data-forge-combat-assist]')).toHaveLength(1);
  expect(root.querySelector('midi-damage-application')).toBe(damage);
  expect(root.querySelector('.forge-target')!.textContent).toBe(b.name);
  expect(action('apply-grapple')).toBeNull();
  action('release-grapple')!.click();
  await flush();
  expect(a.actor.effects).toHaveLength(0);
  expect(b.actor.effects).toHaveLength(0);
});
test('native usage ignores live controlled tokens when reading the original targets', async () => {
  const {message, a, b, render, action, root} = card();
  message.system = { targets:[{token:a.uuid}], evaluatedTargets:[b] };
  render();
  expect(root.querySelector('.forge-target')?.textContent).toBe(a.name);
  action('apply-grapple')!.click();
  await flush();
  expect(a.actor.effects).toHaveLength(1);
  expect(b.actor.effects).toHaveLength(0);
});

test('merged Midi usage preserves a delegated native effect and explains the missing separate Boss card', () => {
  const {item, message, env, render, root, action}=card();
  const boss='fvtt-boss-combat-reminders';
  env.game.modules=new Map([[boss,{active:true}]]);
  item.actor.system.isNPC=true;
  item.flags={[boss]:{bloodiedAttacks:{attack:{rider:{effectId:'g'}}}}};
  message.rolls=[{total:15,dice:[{faces:20}],options:{'midi-qol':{rollType:'attack'}}}];
  root.querySelector('[data-bcr-bloodied-attack]')!.remove();
  render();render();
  expect(action('apply-grapple')).toBeNull();
  expect(root.querySelector('effect-application option')).toBeTruthy();
  expect(root.querySelectorAll('[data-forge-bloodied-note]')).toHaveLength(1);
  expect(root.textContent).toContain('浴血');
});

test('a second activity reads its own grapple DC, reach and extra eligibility text', async()=>{
  const {activity,item,root,action,effect,a,b,render,env,message}=card();
  item.system.description.value += '一次只能擒抱一个生物。';
  Object.assign(effect.flags.fvttJsonGenerator.conditionLifecycle,{escapeDc:12});
  const second=structuredClone(effect);
  Object.assign(second,{id:'g2',uuid:item.uuid+'.ActiveEffect.g2',description:'额外条件：仅在护盾破裂后。'});
  Object.assign(second.flags.fvttJsonGenerator.conditionLifecycle,{escapeDc:17,sourceText:'目标陷入受擒状态。'});
  item.effects.set('g2',second);
  activity.range={value:15};
  activity.attack={type:{value:'melee'}};
  activity.effects=[{_id:'g2'}];
  item.system.activities=new Map([['first',{...activity,id:'first',effects:[{_id:'g'}],range:{value:5}}],['attack',activity]]);
  render();
  expect(action('apply-grapple')!.textContent).toContain('17');
  root.querySelector<HTMLButtonElement>('.forge-target')!.click();
  expect(root.textContent).toContain('护盾破裂');
  action('apply-grapple')!.click();await flush();
  expect(a.actor.effects[0].flags['fvtt-json-forge'].combatEffect).toMatchObject({escapeDc:17,reachFt:15,singleHandLimit:true});
  root.querySelector('[data-forge-combat-assist]')!.remove();
  renderCombatRuleAssist({...message,id:'other',system:{targets:[{token:b.uuid}]}},root,env);
  action('apply-grapple')!.click(); await flush();
  expect(b.actor.effects).toHaveLength(0);
});

test('disabling an existing grapple frees the hand and does not settle a new attack', async()=>{
  const {item, message, env, render, action, root,a,b}=card();
  item.system.description.value+='一次只能擒抱一个。';
  render();
  action('apply-grapple')!.click();await flush();
  const existing=a.actor.effects[0];
  existing.uuid=a.actor.uuid+'.ActiveEffect.'+existing.id;
  refreshCardTargets(root.ownerDocument);
  existing.disabled=true;
  endCardEffect(root.ownerDocument, existing, true);
  expect(root.textContent).toContain('已停用');
  existing.disabled=false;
  endCardEffect(root.ownerDocument, existing, true);
  expect(action('release-grapple')).toBeTruthy();
  existing.disabled=true;
  root.querySelector('[data-forge-combat-assist]')!.remove();
  renderCombatRuleAssist({...message,id:'second',system:{targets:[{token:b.uuid}]}},root,env);
  action('apply-grapple')!.click();await flush();
  expect(b.actor.effects).toHaveLength(1);
  expect(a.actor.effects[0]).toBe(existing);
});

test('GM attack rules are private even without an accessible item or a Midi effect button', () => {
  for (const viewer of ['gm', 'observer', 'player-attack', 'non-attack']) {
    const { root, env, message, render } = card();
    env.game.user.isGM = viewer === 'gm';
    message.author = { isGM: viewer !== 'player-attack' };
    message.system.activity = { type: viewer === 'non-attack' ? 'utility' : 'attack' };
    message.getAssociatedItem = () => undefined;
    root.innerHTML = `
      <header class="message-header"><span class="flavor-text">+7</span></header>
      <div class="message-content"><div class="chat-card">
        <section class="card-header" data-action="toggleDescription">
          <span class="title">爪击</span><span class="subtitle">+7</span><i class="chevron"></i>
        </section>
        <section class="card-flavor">命中 +7</section>
        <section class="card-description collapsed">2d8+4</section>
        <p class="supplement">触发 DC 14</p>
        <button data-action="rollSave">豁免</button>
      </div><div class="midi-attack-roll"><span class="dice-total">16</span></div></div>`;
    const original = root.innerHTML;
    render();
    render();
    if (viewer !== 'observer') {
      expect(root.innerHTML).toBe(original);
      continue;
    }
    expect(root.textContent).not.toMatch(/\+7|2d8|DC 14/u);
    expect(root.querySelector('[data-action="toggleDescription"], .chevron')).toBeNull();
    expect(root.querySelector('.title')?.textContent).toBe('爪击');
    expect(root.querySelector('.dice-total')?.textContent).toBe('16');
    expect(root.querySelector('[data-action="rollSave"]')).toBeTruthy();
  }
});

function midiCard() {
  const fixture = card();
  const {root, message} = fixture;
  message.author = { isGM: true };
  const content = root.querySelector('.message-content')!;
  content.querySelector('effect-application')!.remove();
  content.insertAdjacentHTML('afterbegin', '<button data-action="midiApplyEffects">Apply Active Effects</button>');
  const apply = () => content.querySelector('button[data-action="midiApplyEffects"]');
  return { ...fixture, content, apply };
}

test('a Midi bulk button covering just the Forge condition cannot reapply it or bypass a miss', () => {
  for (const hit of [true, false]) {
    const { message, render, root, action, apply } = midiCard();
    message.system.midi.records.s.A.hit = hit;
    render();
    render();
    expect(apply()).toBeNull();
    expect(!!action('apply-grapple')).toBe(hit);
    expect(root.querySelector('midi-damage-application .apply-button')).toBeTruthy();
  }
});

test('Midi manual buttons only yield the exact status on the current activity, including on a second render hook', () => {
  const { render, content, apply, action } = midiCard();
  apply()!.remove();
  render();
  content.insertAdjacentHTML('beforeend',
    '<button data-manual-status="g">手动 · 受擒</button><button data-manual-status="save">豁免失败 · 麻痹</button>' +
    '<button data-manual-status="prone">倒地</button><div><button data-manual-status="g">other module</button></div>');
  render();
  expect(content.querySelector(':scope > [data-manual-status="g"]')).toBeNull();
  expect(content.querySelectorAll('[data-manual-status]')).toHaveLength(3);
  expect(action('apply-grapple')).toBeTruthy();
});

test('a mixed Midi action, a linked save, ammunition and a missing Forge provider keep their fallback', () => {
  for (const mode of ['mixed', 'save', 'ammo', 'unavailable', 'bloodied', 'ordinary']) {
    const { render, item, activity, effect, env, apply } = midiCard();
    if (mode === 'mixed') activity.effects.push({_id: 'another'});
    if (mode === 'save') activity.otherActivity = {effects: [{_id: 'save'}]};
    if (mode === 'ammo') activity.ammunition = 'ammo';
    if (mode === 'unavailable') Object.assign(effect, { duration: {value: 10} });
    if (mode === 'ordinary') effect.flags.fvttJsonGenerator.conditionLifecycle.mode = 'automatic';
    if (mode === 'bloodied') {
      const boss = 'fvtt-boss-combat-reminders';
      env.game.modules = new Map([[boss, { active: true }]]);
      item.flags = { [boss]: { bloodiedAttacks: { attack: { rider: { effectId: 'g' } } } } };
    }
    render();
    expect(apply()).toBeTruthy();
  }
});

test('only a GM-authored duplicate disappears on the player side, with no Forge controls', () => {
  for (const gmSource of [true, false]) {
    const { message, env, render, apply, root } = midiCard();
    env.game.user.isGM = false;
    message.author.isGM = gmSource;
    render();
    expect(!!apply()).toBe(!gmSource);
    expect(root.querySelector('[data-forge-combat-assist]')).toBeNull();
  }
});
