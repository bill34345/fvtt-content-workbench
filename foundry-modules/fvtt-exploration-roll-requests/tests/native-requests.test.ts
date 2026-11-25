import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { MODULE_ID, registerFoundry } from '../src/foundry.ts';

test('selected characters complete a skill request from the map and a separate ability check from chat', async () => {
  const { window } = new JSDOM(
    '<div id="ui-bottom"></div><div id="token-hud"><div class="col right"></div></div>'
    + '<li id="chat"><div class="message-content"></div></li>',
  );
  const { document } = window;
  const gm = { id: 'gm', isGM: true };
  const player = { id: 'player', isGM: false };
  const users = [gm, player];
  const hooks = new Map<string, (...args: never[]) => void>();
  const on = (name: string, callback: (...args: never[]) => void) => hooks.set(name, callback);
  const dispatch = (name: string, ...args: unknown[]) => hooks.get(name)?.(...args as never[]);
  type ChatData = {
    _id?: string;
    type?: string;
    system?: { ability?: string; skill?: string; tool?: string; type?: string };
    speaker?: { scene: string; token: string };
    flags: Record<string, { record: unknown }>;
    whisper?: readonly string[];
  };
  let nextId = 0;
  const messages: ReturnType<typeof chatDocument>[] = [];
  let user = gm;
  function chatDocument(data: ChatData, total?: number) {
    const author = user;
    const whisper = data.whisper ?? [];
    return {
      ...data,
      id: data._id ?? String(nextId++),
      author,
      whisper,
      speaker: data.speaker ?? { scene: null, token: null },
      get isContentVisible() { return !whisper.length || whisper.includes(user.id) || author === user; },
      shouldDisplayChallenge: true,
      isRoll: total !== undefined,
      rolls: total === undefined ? [] : [{ total }],
      getFlag(scope: string, key: 'record') { return data.flags[scope]?.[key]; },
    };
  }
  function addMessage(data: ChatData, total?: number) {
    const message = chatDocument(data, total);
    messages.push(message);
    dispatch('createChatMessage', message);
    return message;
  }
  function rollSkill(config: { skill: string; event?: Event }, dialog: object, message: { data: ChatData }) {
    expect(message.data.speaker?.token).toBe('lina');
    expect(config.skill).toBe('prc');
    expect(config.event?.type).toBe('click');
    expect(dialog).toEqual({});
    addMessage({ ...message.data, type: 'check', system: { ability: 'wis' } }, 3);
    addMessage({ ...message.data, type: 'check', system: { ability: 'int', skill: 'prc' } }, 17);
  }
  function rollAbilityCheck(config: { ability: string; event?: Event }, dialog: object, message: { data: ChatData }) {
    expect(message.data.speaker?.token).toBe('ari');
    expect(config.ability).toBe('str');
    expect(config.event?.type).toBe('click');
    expect(dialog).toEqual({});
    addMessage({ ...message.data, type: 'check', system: { ability: 'str', skill: 'ath' } }, 4);
    addMessage({ ...message.data, type: 'check', system: { ability: 'str', tool: 'thief' } }, 6);
    addMessage({ ...message.data, type: 'check', system: { ability: 'str', type: 'initiative' } }, 9);
    addMessage({ ...message.data, type: 'check', system: { ability: 'str' } }, 12);
  }
  const tokens = Object.entries({ lina: 'Lina', ari: 'Ari', guide: 'Guide' }).map(([id, name]) => ({
    id, name, uuid: `Scene.study.Token.${id}`, documentName: 'Token',
    actor: {
      uuid: `Actor.${id}`, type: id === 'guide' ? 'npc' : 'character',
      testUserPermission: (owner: typeof player) => owner === player,
      rollSkill, rollAbilityCheck, rollSavingThrow: () => { throw new Error('Unexpected saving throw'); },
    },
  }));
  const labels: Record<string, string> = {
    'EXPLORATION_ROLL_REQUESTS.SkillRollLabel': '{skill} Check',
    'DND5E.AbilityPromptTitle': '{ability} Ability Check',
    'DND5E.SavePromptTitle': '{ability} Saving Throw',
  };
  const canvas = { tokens: { controlled: [{ document: tokens[0]! }, { document: tokens[2]! }] } };
  const globals = {
    document, canvas,
    Hooks: { on, once: on },
    CONFIG: { DND5E: {
      skills: { prc: { label: 'Perception' }, ath: { label: 'Athletics' } },
      abilities: { str: { label: 'Strength' }, dex: { label: 'Dexterity' }, wis: { label: 'Wisdom' } },
    } },
    game: {
      system: { id: 'dnd5e' },
      get user() { return user; },
      users: { contents: users },
      messages: { contents: messages, get: (id: string) => messages.find(message => message.id === id) },
      settings: { get: () => 'none' },
      i18n: {
        localize: (label: string) => label,
        format: (key: string, data: Record<string, string>) => Object.entries(data).reduce(
          (value, [name, entry]) => value.replace(`{${name}}`, entry), labels[key] ?? `${key} ${Object.values(data).join(' ')}`,
        ),
      },
    },
    ui: { notifications: { warn: (warning: string) => { throw new Error(warning); } } },
    foundry: {
      utils: { randomID: () => `request-${messages.length}`, fromUuidSync: (id: string) => tokens.find(token => token.uuid === id) },
      documents: { ChatMessage: {
        getSpeaker: ({ token }: { token: typeof tokens[number] }) => ({ scene: 'study', token: token.id }),
        implementation: { createDocuments: async (entries: ChatData[]) => entries.map(entry => addMessage(entry)) },
      } },
    },
  };
  const original = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, globals);
  try {
    const query = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
    const click = (selector: string) => query<HTMLButtonElement>(selector).click();
    const choose = (selector: string, value: string) => {
      const select = query<HTMLSelectElement>(selector);
      select.value = value;
      select.dispatchEvent(new window.Event('change'));
    };
    const renderHud = () => dispatch('renderTokenHUD', { object: { controlled: true } }, query('#token-hud'));
    const send = async (type: string, key: string, note: string) => {
      renderHud();
      click('.err-hud-button');
      expect([...query<HTMLSelectElement>('.err-roll-type').options].map(option => option.value)).toEqual([
        'save', 'skill', 'ability',
      ]);
      choose('.err-roll-type', type);
      choose('.err-roll-key', key);
      query<HTMLInputElement>('.err-note-input').value = note;
      click('.err-send');
      await Bun.sleep(0);
    };
    registerFoundry();
    dispatch('ready');
    await send('skill', 'prc', '  搜书房  ');
    expect([...document.querySelectorAll('.err-participant-name')].map(row => row.textContent)).toEqual(['Lina', 'Guide']);

    canvas.tokens.controlled = [{ document: tokens[1]! }];
    await send('ability', 'str', '  ');
    user = player;
    dispatch('canvasReady');
    expect(query('.err-player-title').textContent).toBe('搜书房');
    expect(query('.err-player-card').textContent).toContain('Perception Check');
    expect(query('.err-player-card').textContent).toContain('Lina');
    click('.err-player-card');
    await Bun.sleep(0);
    expect(query('.err-player-title').textContent).toBe('Strength Ability Check');

    const skillDelivery = messages.find(message => message.whisper.includes(player.id)
      && (message.getFlag(MODULE_ID, 'record') as { participant?: { name: string } }).participant?.name === 'Lina')!;
    dispatch('renderChatMessageHTML', skillDelivery, query('#chat'));
    expect(query('.err-roll-result').textContent).toContain('17');

    const abilityDelivery = messages.findLast(message => message.whisper.includes(player.id))!;
    dispatch('renderChatMessageHTML', abilityDelivery, query('#chat'));
    expect(query('#chat .err-request-header strong').textContent).toBe('Strength Ability Check');
    click('#chat .err-roll');
    await Bun.sleep(0);
    expect(query('.err-roll-result').textContent).toContain('12');

    user = gm;
    dispatch('canvasReady');
    renderHud();
    click('.err-hud-button');
    const requests = [...document.querySelectorAll('.err-gm-panel .err-request-progress')];
    expect(requests.map(row => row.querySelector('.err-roll-result')?.textContent)).toEqual([
      'EXPLORATION_ROLL_REQUESTS.CompletedTotal 12', 'EXPLORATION_ROLL_REQUESTS.CompletedTotal 17',
    ]);
    expect(requests[1]!.querySelector('.err-pending')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.Pending');
  } finally {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    window.close();
  }
});
