import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { MODULE_ID, registerFoundry } from '../src/foundry.ts';

test('map, Deck and player chat share requests while retaining native roll identity and visibility', async () => {
  const { window } = new JSDOM(
    '<div id="ui-bottom"></div><div id="token-hud"><div class="col right"></div></div>'
    + '<li id="chat"><div class="message-content"></div></li>'
    + '<li id="result"><div class="message-content"></div></li>',
    { url: 'https://foundry.test/prefix/game' },
  );
  const { document } = window;
  const popup = new JSDOM('<main></main>', { url: 'https://foundry.test/prefix/modules/deck/templates/popout.html' });
  const gm = { id: 'gm', isGM: true };
  const player = { id: 'player', isGM: false };
  const spectator = { id: 'spectator', isGM: false };
  const users = [gm, player, spectator];
  const hooks = new Map<string, (...args: never[]) => unknown>();
  const on = (name: string, callback: (...args: never[]) => unknown) => hooks.set(name, callback);
  const dispatch = (name: string, ...args: unknown[]) => hooks.get(name)?.(...args as never[]);
  type ChatData = {
    _id?: string;
    type?: string;
    system?: { ability?: string; skill?: string; tool?: string; type?: string };
    speaker?: { scene: string | null; token: string | null; actor?: string };
    flags: Record<string, Record<string, unknown>>;
    whisper?: readonly string[];
    blind?: boolean;
    rollOptions?: Record<string, unknown>;
  };
  let midiDisplay: 'hidden' | 'obscured' | undefined;
  const diceAnimations: { userId: string; total: number; ghost: boolean }[] = [];
  let nativeModeSelection: string | undefined = 'public';
  const defaultModes = new Map<string, string>();
  const defaultMode = () => defaultModes.get(user.id) ?? 'public';
  let challengeVisibility = 'all';
  let expectedInitialMode: 'blind' | 'gm' | 'public' | undefined;
  let skipDialogKey = false;
  let waitForSave = false;
  let rewriteNativeSpeaker = false;
  const nativeSaves: { token?: string; ability: string; settle: (submit: boolean) => void }[] = [];
  let nextId = 0;
  const messages: ReturnType<typeof chatDocument>[] = [];
  let user = gm;
  const requestModule: {
    active: boolean;
    api?: {
      mountGmPanel(host: HTMLElement, selection: () => readonly string[]): (() => void) | undefined;
      mountGmDock(host: HTMLElement, selection: () => readonly string[], draftChanged: (open: boolean) => void): {
        toggleDraft(): void; selectionChanged(): void; dispose(): void;
      } | undefined;
    };
  } = { active: true };
  function chatDocument(data: ChatData, total?: number) {
    const author = user;
    const whisper = data.whisper ?? [];
    return {
      ...data,
      id: data._id ?? String(nextId++),
      author,
      whisper,
      speaker: data.speaker ?? { scene: null, token: null },
      get isContentVisible() { return !whisper.length || whisper.includes(user.id) || (author === user && !data.blind); },
      get shouldDisplayChallenge() { return user.isGM || challengeVisibility === 'all'; },
      isRoll: total !== undefined,
      rolls: total === undefined ? [] : [{ total, options: data.rollOptions ?? {} }],
      getFlag(scope: string, key: string) {
        if (scope === 'midi-qol' && !midiDisplay) throw new Error('Inactive flag scope');
        return data.flags[scope]?.[key];
      },
      async setFlag(scope: string, key: string, value: unknown) {
        (data.flags[scope] ??= {})[key] = value;
        dispatch('updateChatMessage', this);
        return this;
      },
    };
  }
  function addMessage(data: ChatData, total?: number) {
    if (total !== undefined && rewriteNativeSpeaker) {
      const speaker = data.speaker!;
      const actor = actors.find(candidate => candidate.id === speaker.actor)!;
      const speakerActor = actor.type === 'npc' ? { ...actor, uuid: 'Scene.study.Token.guide.Actor.guide' } : actor;
      // Midi calls getSpeaker with the world Actor, which picks a different active linked token.
      data.speaker = { scene: 'study', token: actor.id, actor: actor.id };
      dispatch('preCreateChatMessage', {
        isRoll: true, speaker: data.speaker, speakerActor,
        getFlag: (scope: string, key: string) => data.flags[scope]?.[key],
        updateSource: (change: Pick<ChatData, 'speaker'>) => Object.assign(data, change),
      }, data, {}, user.id);
    }
    const message = chatDocument(data, total);
    messages.push(message);
    dispatch('createChatMessage', message);
    return message;
  }
  function showDice(roll: { options: Record<string, unknown>; dice: number[]; ghost?: boolean },
    recipients: readonly (string | typeof gm)[] | null = null, blind = false) {
    const context = { roll, user, users: recipients, blind, dsnRoll: undefined as { dice: number[] } | undefined };
    dispatch('diceSoNiceRollStart', null, context);
    const viewers = users.filter(viewer => viewer === user ? !context.blind
      : context.users === null || context.users.some(recipient => (typeof recipient === 'string' ? recipient : recipient.id) === viewer.id));
    for (const viewer of viewers) {
      for (const total of (context.dsnRoll ?? context.roll).dice) {
        diceAnimations.push({ userId: viewer.id, total, ghost: Boolean(roll.ghost) });
      }
    }
  }
  function postRollConfiguration<T>(config: T, dialog: object, message: { data: ChatData; rollMode?: string }, total?: number) {
    const roll = { options: {}, dice: total === undefined ? [] : [total] };
    if (dispatch('dnd5e.postRollConfiguration', [roll], config, dialog, message) === false) return undefined;
    if (total !== undefined && midiDisplay) {
      const displayRoll = JSON.parse(JSON.stringify(roll)) as typeof roll;
      if (message.rollMode === 'blind' || message.data.flags['midi-qol']?.obscureRoll) {
        showDice(displayRoll, [gm], true);
        showDice({ ...displayRoll, ghost: true }, [player.id, spectator.id]);
      } else {
        showDice(displayRoll);
      }
    }
    return {
      whisper: message.rollMode === 'public' ? [] : message.rollMode === 'self' ? [player.id] : [gm.id],
      blind: message.rollMode === 'blind',
      rollOptions: roll.options,
    };
  }
  function rollSkill(config: { skill: string; event?: Event }, dialog: object, message: { data: ChatData; rollMode?: string }) {
    expect(message.data.speaker?.token).toBe('lina');
    expect(config.event?.type).toBe('click');
    expect(dialog).toEqual({ configure: true });
    expect(message.rollMode).toBe(expectedInitialMode);
    message.rollMode = nativeModeSelection ?? message.rollMode ?? defaultMode();
    if (config.skill === 'ins' && midiDisplay) {
      // Midi's type-specific hook runs before the generic post-configuration hook.
      if (message.rollMode !== 'self') {
        if (midiDisplay === 'hidden') message.rollMode = 'blind';
        else message.data.flags['midi-qol'] = { obscureRoll: true };
      }
      addMessage({
        ...message.data, ...postRollConfiguration(config, dialog, message, 11),
        type: 'check', system: { ability: 'wis', skill: 'ins' },
      }, 11);
      return;
    }
    expect(config.skill).toBe('prc');
    addMessage({ ...message.data, type: 'check', system: { ability: 'wis' } }, 3);
    addMessage({
      ...message.data, ...postRollConfiguration(config, dialog, message, 17),
      type: 'check', system: { ability: 'int', skill: 'prc' },
    }, 17);
  }
  function rollAbilityCheck(config: { ability: string; event?: Event }, dialog: object, message: { data: ChatData }) {
    expect(message.data.speaker?.token).toBe('ari');
    expect(config.ability).toBe('str');
    expect(config.event?.type).toBe('click');
    expect(dialog).toEqual({ configure: true });
    addMessage({ ...message.data, type: 'check', system: { ability: 'str', skill: 'ath' } }, 4);
    addMessage({ ...message.data, type: 'check', system: { ability: 'str', tool: 'thief' } }, 6);
    addMessage({ ...message.data, type: 'check', system: { ability: 'str', type: 'initiative' } }, 9);
    addMessage({ ...message.data, type: 'check', system: { ability: 'str' } }, 12);
  }
  function rollSavingThrow(config: { ability: string }, dialog: object, message: { data: ChatData; rollMode?: string }) {
    expect(dialog).toEqual(rewriteNativeSpeaker && user === gm
      ? { configure: false } : skipDialogKey ? {} : { configure: true });
    expect(message.rollMode).toBe(expectedInitialMode);
    const submit = () => {
      message.rollMode = nativeModeSelection ?? message.rollMode ?? defaultMode();
      const visibility = postRollConfiguration(config, dialog, message, 11);
      if (!visibility) return;
      addMessage({
        ...message.data, ...visibility,
        type: 'save', system: { ability: config.ability },
      }, 11);
    };
    if (!waitForSave) return submit();
    return new Promise<void>(resolve => {
      nativeSaves.push({
        token: message.data.speaker?.token ?? undefined,
        ability: config.ability,
        settle: shouldSubmit => {
          if (shouldSubmit) submit();
          resolve();
        },
      });
    });
  }
  const tokens = Object.entries({ lina: 'Lina', ari: 'Ari', guide: 'Guide' }).map(([id, name]) => ({
    id, name, uuid: `Scene.study.Token.${id}`, documentName: 'Token',
    actor: {
      uuid: `Actor.${id}`, id, name, documentName: 'Actor', type: id === 'guide' ? 'npc' : 'character',
      testUserPermission: (owner: typeof player) => owner === player,
      rollSkill, rollAbilityCheck, rollSavingThrow,
    },
  }));
  const actors = tokens.map(token => token.actor);
  const linked = { ...tokens[0]!, id: 'lina-side', uuid: 'Scene.study.Token.lina-side', name: 'Lina by the side door' };
  const labels: Record<string, string> = {
    'EXPLORATION_ROLL_REQUESTS.SkillRollLabel': '{skill} Check',
    'EXPLORATION_ROLL_REQUESTS.MorePending': '还有 {count} 条',
    'EXPLORATION_ROLL_REQUESTS.HidePlayerCard': '暂时收起 {participant} 的卡片 · {title}',
    'DND5E.AbilityPromptTitle': '{ability} Ability Check',
    'DND5E.SavePromptTitle': '{ability} Saving Throw',
  };
  const canvas = { tokens: { controlled: [{ document: tokens[0]! }, { document: tokens[2]! }] } };
  const warnings: string[] = [];
  const globals = {
    document, canvas,
    Hooks: { on, once: on },
    CONFIG: { DND5E: {
      skills: {
        prc: { label: 'Perception', ability: 'wis' }, ath: { label: 'Athletics', ability: 'str' },
        ins: { label: 'Insight', ability: 'wis' }, music: { label: 'Music' }, sailing: { label: 'Sailing', ability: 'missing' },
      },
      abilities: { str: { label: 'Strength' }, dex: { label: 'Dexterity' }, wis: { label: 'Wisdom' } },
    } },
    game: {
      system: { id: 'dnd5e' },
      dnd5e: { utils: { areKeysPressed: (event: MouseEvent, key: string) => event.shiftKey && key === 'skipDialogNormal' } },
      get user() { return user; },
      users: { contents: users },
      messages: { contents: messages, get: (id: string) => messages.find(message => message.id === id) },
      modules: {
        get: (id: string) => id === MODULE_ID ? requestModule : id === 'midi-qol' && midiDisplay ? {
          active: true, api: { configSettings: () => ({ rollSkillsBlind: ['ins'] }) },
        } : undefined,
      },
      settings: { get: (scope: string) => scope === 'dnd5e' ? challengeVisibility : defaultMode() },
      i18n: {
        localize: (label: string) => label,
        format: (key: string, data: Record<string, string>) => Object.entries(data).reduce(
          (value, [name, entry]) => value.replace(`{${name}}`, entry), labels[key] ?? `${key} ${Object.values(data).join(' ')}`,
        ),
      },
    },
    ui: { notifications: { warn: (warning: string) => { warnings.push(warning); } } },
    foundry: {
      utils: {
        randomID: () => `request-${messages.length}`,
        fromUuidSync: (id: string) => [...tokens, linked, ...actors].find(target => target.uuid === id),
      },
      documents: { ChatMessage: {
        getSpeaker: ({ token }: { token: typeof tokens[number] }) => ({ scene: 'study', token: token.id, actor: token.actor.id }),
        implementation: { createDocuments: async (entries: ChatData[]) => entries.map(entry => addMessage(entry)) },
      } },
    },
  };
  const original = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  Object.assign(globalThis, globals);
  try {
    const query = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
    const click = (selector: string) => query<HTMLButtonElement>(selector).click();
    const choices = (host: ParentNode) => [...host.querySelectorAll<HTMLButtonElement>('.fvtt-choice-option')];
    const choose = (selector: string, value: string) => choices(query(selector)).find(option => option.value === value)!.click();
    const renderHud = () => dispatch('renderTokenHUD', { object: { controlled: true } }, query('#token-hud'));
    const skillGroups = (host: ParentNode) => [...host.querySelectorAll('.fvtt-choice-group')].map(group => [
      group.getAttribute('aria-label'),
      choices(group).map(option => option.value),
    ]);
    const groupedSkills = [['Strength', ['ath']], ['Wisdom', ['prc', 'ins']], ['EXPLORATION_ROLL_REQUESTS.OtherSkills', ['music', 'sailing']]];
    const send = async (type: string, key: string, note: string, mode?: string, dc?: number) => {
      renderHud();
      click('.err-hud-button');
      expect(choices(query('.err-roll-type')).map(option => option.value)).toEqual([
        'save', 'skill', 'ability',
      ]);
      expect(choices(query('.err-roll-mode')).map(option => option.value)).toEqual([
        '', 'public', 'gm', 'blind',
      ]);
      choose('.err-roll-type', type);
      if (type === 'skill') {
        expect(skillGroups(document)).toEqual(groupedSkills);
        expect(query('.err-roll-key .fvtt-choice-option[aria-pressed="true"]').textContent).toBe('Athletics');
        choose('.err-roll-key', key);
        expect(query<HTMLButtonElement>('.err-roll-key .fvtt-choice-option[aria-pressed="true"]').value).toBe(key);
      } else {
        expect(document.querySelector('.fvtt-choice-menu--grouped')).toBeNull();
        expect(choices(query('.err-roll-key')).map(option => option.value)).toEqual(['str', 'dex', 'wis']);
        choose('.err-roll-key', key);
      }
      if (mode) choose('.err-roll-mode', mode);
      if (dc !== undefined) query<HTMLInputElement>('.err-dc-input').value = String(dc);
      query<HTMLInputElement>('.err-note-input').value = note;
      click('.err-send');
      await Bun.sleep(0);
    };
    registerFoundry();
    dispatch('ready');
    midiDisplay = 'hidden';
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
    expect(diceAnimations.splice(0)).toEqual([
      { userId: 'gm', total: 17, ghost: false },
      { userId: 'player', total: 17, ghost: false },
      { userId: 'spectator', total: 17, ghost: false },
    ]);
    showDice({ options: {}, dice: [9], ghost: true }, [player.id, spectator.id]);
    expect(diceAnimations.splice(0)).toEqual([
      { userId: 'player', total: 9, ghost: true }, { userId: 'spectator', total: 9, ghost: true },
    ]);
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

    canvas.tokens.controlled = [{ document: tokens[0]! }];
    for (const [display, mode, dialogMode, rollerSeesTotal] of [
      [undefined, 'blind', 'public', false],
      [undefined, 'gm', 'public', true],
      ['hidden', undefined, 'public', false],
      ['hidden', 'public', 'public', false],
      ['hidden', 'gm', 'public', false],
      ['hidden', 'gm', 'self', false],
      ['obscured', undefined, 'public', false],
    ] as const) {
      midiDisplay = display;
      expectedInitialMode = mode;
      nativeModeSelection = dialogMode;
      const countBeforeRequest = messages.length;
      await send(display ? 'skill' : 'save', display ? 'ins' : 'dex', '', mode, 15);
      const [request, delivery] = messages.slice(countBeforeRequest);
      expect(request!.getFlag(MODULE_ID, 'record')).toEqual({
        kind: 'request', roll: display ? { type: 'skill', key: 'ins' } : { type: 'save', key: 'dex' },
        participants: [{ id: tokens[0]!.uuid, actorUuid: tokens[0]!.actor.uuid, name: 'Lina', recipients: [player.id] }],
        ...(mode ? { rollMode: mode } : {}), ...(rollerSeesTotal ? { publicDc: 15 } : {}),
      });
      user = player;
      dispatch('canvasReady');
      expect(Boolean(query('.err-player-card .err-challenge-dc'))).toBe(rollerSeesTotal);
      dispatch('renderChatMessageHTML', delivery, query('#chat'));
      click('.err-player-card');
      await Bun.sleep(0);
      if (display) expect(diceAnimations.splice(0)).toEqual([{ userId: 'gm', total: 11, ghost: false }]);
      expect(query('#chat .err-roll-result').textContent).toBe(rollerSeesTotal
        ? 'EXPLORATION_ROLL_REQUESTS.CompletedTotal 11'
        : 'EXPLORATION_ROLL_REQUESTS.Completed');
      expect(Boolean(query('#chat .err-outcome'))).toBe(rollerSeesTotal);
      expect(query('.err-player-card')).toBeNull();
      const result = messages.at(-1)!;
      if (mode === 'blind' && !display) {
        const rollerAnimation = { willTrigger3DRoll: true };
        dispatch('diceSoNiceMessagePreProcess', result.id, rollerAnimation);
        user = spectator;
        const spectatorAnimation = { willTrigger3DRoll: true };
        dispatch('diceSoNiceMessagePreProcess', result.id, spectatorAnimation);
        user = gm;
        const gmAnimation = { willTrigger3DRoll: true };
        dispatch('diceSoNiceMessagePreProcess', result.id, gmAnimation);
        expect([rollerAnimation, spectatorAnimation, gmAnimation].map(animation => animation.willTrigger3DRoll))
          .toEqual([false, false, true]);
        user = player;
      }
      expect(result.getFlag(MODULE_ID, 'record')).toEqual({
        kind: 'result', requestId: request!.id, participantId: tokens[0]!.uuid,
      });
      expect(messages.length - countBeforeRequest).toBe(3);
      if (display !== 'obscured') expect(result.isContentVisible).toBe(rollerSeesTotal);
      dispatch('renderChatMessageHTML', result, query('#result'));
      expect(Boolean(query('#result .err-outcome'))).toBe(rollerSeesTotal);

      user = spectator;
      dispatch('canvasReady');
      if (display !== 'obscured') expect(result.isContentVisible).toBe(false);
      expect(query('#chat').classList.contains('err-chat-suppressed')).toBe(true);
      expect(query('#result .err-outcome')).toBeNull();
      user = gm;
      renderHud();
      click('.err-hud-button');
      expect(query('.err-gm-panel .err-roll-result').textContent).toBe('EXPLORATION_ROLL_REQUESTS.CompletedTotal 11');
      expect(query('.err-gm-panel .err-outcome').textContent).toBe('EXPLORATION_ROLL_REQUESTS.Failed');
    }

    midiDisplay = undefined;
    nativeModeSelection = undefined;
    defaultModes.set(gm.id, 'blind');
    defaultModes.set(player.id, 'blind');
    const blindStart = messages.length;
    await send('save', 'dex', 'GM 原生默认秘骰', undefined, 15);
    const [blindRequest, blindDelivery] = messages.slice(blindStart);
    expect(blindRequest!.getFlag(MODULE_ID, 'record')).not.toHaveProperty('publicDc');
    user = player;
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', blindDelivery, query('#chat'));
    expect(query('.err-player-card .err-challenge-dc, #chat .err-challenge-dc')).toBeNull();
    click('.err-player-card');
    await Bun.sleep(0);
    expect(messages.at(-1)?.blind).toBe(true);
    expect(query('#chat .err-roll-result').textContent).toBe('EXPLORATION_ROLL_REQUESTS.Completed');
    user = gm;
    dispatch('canvasReady');
    renderHud();
    click('.err-hud-button');
    expect(query('.err-gm-panel .err-outcome').textContent).toBe('EXPLORATION_ROLL_REQUESTS.Failed');

    defaultModes.set(gm.id, 'public');
    const playerBlindStart = messages.length;
    await send('save', 'dex', '玩家原生默认秘骰', undefined, 15);
    const [playerBlindRequest, playerBlindDelivery] = messages.slice(playerBlindStart);
    expect(playerBlindRequest!.getFlag(MODULE_ID, 'record')).toHaveProperty('publicDc', 15);
    user = player;
    defaultModes.set(player.id, 'public');
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', playerBlindDelivery, query('#chat'));
    expect(query('#chat .err-challenge-dc')).not.toBeNull();
    defaultModes.set(player.id, 'blind');
    dispatch('clientSettingChanged', 'core.messageMode', 'blind');
    expect(query('.err-player-card .err-challenge-dc, #chat .err-challenge-dc')).toBeNull();
    click('.err-player-card');
    await Bun.sleep(0);
    expect(messages.at(-1)?.blind).toBe(true);
    expect(query('#chat .err-challenge-dc, #chat .err-outcome')).toBeNull();

    user = gm;
    defaultModes.set(gm.id, 'blind');
    expectedInitialMode = 'public';
    const publicStart = messages.length;
    await send('save', 'dex', '主动选公开骰', 'public', 10);
    const [publicRequest, publicDelivery] = messages.slice(publicStart);
    expect(publicRequest!.getFlag(MODULE_ID, 'record')).toHaveProperty('publicDc', 10);
    user = player;
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', publicDelivery, query('#chat'));
    expect(query('.err-player-card .err-challenge-dc')).not.toBeNull();
    skipDialogKey = true;
    query('.err-player-card').dispatchEvent(new window.MouseEvent('click', { shiftKey: true }));
    await Bun.sleep(0);
    skipDialogKey = false;
    expect(query('#chat .err-outcome')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.Succeeded');
    user = spectator;
    const publicResult = messages.at(-1)!;
    expect(publicResult.isContentVisible).toBe(true);
    dispatch('renderChatMessageHTML', publicResult, query('#result'));
    expect(query('#result .err-outcome')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.Succeeded');
    user = gm;
    expectedInitialMode = undefined;
    nativeModeSelection = 'public';
    defaultModes.clear();

    waitForSave = true;
    const queueStart = messages.length;
    canvas.tokens.controlled = tokens.slice(0, 2).map(token => ({ document: token }));
    await send('save', 'dex', '断桥');
    canvas.tokens.controlled = [{ document: tokens[0]! }];
    await send('save', 'wis', '落石');
    canvas.tokens.controlled = [{ document: tokens[1]! }];
    await send('save', 'str', '地板塌陷');
    const queueMessages = messages.slice(queueStart);
    expect(queueMessages.filter(message => message.whisper.includes(player.id))).toHaveLength(4);
    expect(queueMessages.some(message => message.whisper.includes(spectator.id))).toBe(false);
    const linaBridge = queueMessages.find(message =>
      (message.getFlag(MODULE_ID, 'record') as { participant?: { name: string } }).participant?.name === 'Lina')!;
    user = spectator;
    dispatch('canvasReady');
    expect(query('.err-player-tray')).toBeNull();
    expect(linaBridge.isContentVisible).toBe(false);

    user = player;
    dispatch('canvasReady');
    const playerCards = () => [...document.querySelectorAll<HTMLButtonElement>('#ui-bottom .err-player-card')];
    const cardText = () => playerCards().map(card => card.textContent);
    const firstThree: [string, string, string] = [
      '断桥Dexterity Saving ThrowLina', '断桥Dexterity Saving ThrowAri', '落石Wisdom Saving ThrowLina',
    ];
    const waiting = () => [...document.querySelectorAll('#ui-bottom .err-player-tray *')]
      .filter(element => element.textContent === '还有 1 条');
    expect(cardText()).toEqual(firstThree);
    expect(waiting()).toHaveLength(1);
    expect(waiting()[0]!.closest('button, a, [role="button"], [tabindex]')).toBeNull();

    playerCards()[1]!.click();
    expect(nativeSaves).toEqual([{ token: 'ari', ability: 'dex', settle: expect.any(Function) }]);
    nativeSaves.shift()!.settle(false);
    await Bun.sleep(0);
    expect(cardText()).toEqual(firstThree);
    expect(waiting()).toHaveLength(1);

    playerCards()[1]!.click();
    expect(nativeSaves).toEqual([{ token: 'ari', ability: 'dex', settle: expect.any(Function) }]);
    nativeSaves.shift()!.settle(true);
    await Bun.sleep(0);
    expect(cardText()).toEqual([firstThree[0], firstThree[2], '地板塌陷Strength Saving ThrowAri']);
    expect(waiting()).toHaveLength(0);

    user = gm;
    await send('save', 'wis', '刺耳钟声');
    user = player;
    dispatch('canvasReady');
    expect(waiting()).toHaveLength(1);

    const hideBridge = query<HTMLButtonElement>('#ui-bottom button.err-player-hide');
    expect(hideBridge?.getAttribute('aria-label')).toBe('暂时收起 Lina 的卡片 · 断桥');
    hideBridge.focus();
    expect(document.activeElement).toBe(hideBridge);
    hideBridge.click();
    expect(nativeSaves).toHaveLength(0);
    const bell = '刺耳钟声Wisdom Saving ThrowAri';
    expect(cardText()).toEqual([firstThree[2], '地板塌陷Strength Saving ThrowAri', bell]);
    expect(waiting()).toHaveLength(0);
    expect(document.activeElement).toBe(playerCards()[0]!);

    playerCards()[1]!.click();
    expect(nativeSaves).toEqual([{ token: 'ari', ability: 'str', settle: expect.any(Function) }]);
    nativeSaves.shift()!.settle(true);
    await Bun.sleep(0);
    expect(cardText()).toEqual([firstThree[2], bell]);

    dispatch('renderChatMessageHTML', linaBridge, query('#chat'));
    click('#chat .err-roll');
    expect(nativeSaves).toEqual([{ token: 'lina', ability: 'dex', settle: expect.any(Function) }]);
    nativeSaves.shift()!.settle(true);
    await Bun.sleep(0);
    expect(query('#chat .err-roll-result').textContent).toBe('EXPLORATION_ROLL_REQUESTS.CompletedTotal 11');
    expect(cardText()).toEqual([firstThree[2], bell]);

    const bridgeRequest = queueMessages[0]!;
    const bridgeResult = messages.at(-1)!;
    user = gm;
    dispatch('renderChatMessageHTML', bridgeRequest, query('#chat'));
    click('#chat .err-open-progress');
    const gmRequest = (note: string) => [...document.querySelectorAll<HTMLElement>('.err-gm-panel .err-request-progress')]
      .find(section => section.querySelector('strong')?.textContent === note);
    const requestAction = (note: string, selector: string) =>
      gmRequest(note)!.querySelector<HTMLButtonElement>(selector)!.click();
    canvas.tokens.controlled = [{ document: tokens[2]! }];
    requestAction('断桥', '.err-add-selected');
    await Bun.sleep(0);
    expect([...gmRequest('断桥')!.querySelectorAll('.err-participant-name')].map(name => name.textContent))
      .toEqual(['Lina', 'Ari', 'Guide']);
    expect(gmRequest('断桥')!.querySelectorAll('.err-roll-result')).toHaveLength(2);
    expect(gmRequest('落石')!.querySelector('.err-participant-name')?.textContent).toBe('Lina');

    requestAction('断桥', '.err-remove-participant');
    await Bun.sleep(0);
    expect([...gmRequest('断桥')!.querySelectorAll('.err-participant-name')].map(name => name.textContent))
      .toEqual(['Ari', 'Guide']);
    expect(gmRequest('断桥')!.querySelectorAll('.err-roll-result')).toHaveLength(1);
    waitForSave = false;
    requestAction('断桥', '.err-roll');
    await Bun.sleep(0);
    expect(gmRequest('断桥')!.querySelectorAll('.err-roll-result')).toHaveLength(2);
    requestAction('断桥', '.err-dismiss-request');
    await Bun.sleep(0);
    expect(gmRequest('断桥')).toBeUndefined();
    expect(query('#chat .err-request-status').textContent).toBe('EXPLORATION_ROLL_REQUESTS.RequestDismissed');
    expect(messages.find(message => message.id === bridgeResult.id)).toBe(bridgeResult);
    expect(bridgeResult.rolls[0]?.total).toBe(11);

    const fallingRock = queueMessages.find(message => message.whisper.includes(player.id)
      && (message.getFlag(MODULE_ID, 'record') as { note?: string }).note === '落石')!;
    waitForSave = true;
    user = player;
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', fallingRock, query('#chat'));
    click('#chat .err-roll');
    expect(nativeSaves).toEqual([{ token: 'lina', ability: 'wis', settle: expect.any(Function) }]);

    user = gm;
    dispatch('renderChatMessageHTML', bridgeRequest, query('#chat'));
    click('#chat .err-open-progress');
    requestAction('落石', '.err-end-request');
    await Bun.sleep(0);
    expect(gmRequest('落石')!.querySelector('.err-request-status')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.RequestEnded');
    expect(gmRequest('落石')!.querySelector('.err-roll')).toBeNull();
    expect(gmRequest('刺耳钟声')!.querySelector('.err-roll')).not.toBeNull();
    user = player;
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', fallingRock, query('#chat'));
    expect(query('#chat .err-roll')).toBeNull();
    expect(cardText()).toEqual([bell]);

    const countBeforeStaleSubmit = messages.length;
    nativeSaves.shift()!.settle(true);
    await Bun.sleep(0);
    expect(messages).toHaveLength(countBeforeStaleSubmit);
    expect(warnings).toEqual(['EXPLORATION_ROLL_REQUESTS.RollNoLongerPending']);

    playerCards()[0]!.click();
    expect(nativeSaves).toEqual([{ token: 'ari', ability: 'wis', settle: expect.any(Function) }]);
    nativeSaves.shift()!.settle(false);
    await Bun.sleep(0);

    const host = popup.window.document.querySelector('main')!;
    expect(requestModule.api?.mountGmPanel(host, () => [])).toBeUndefined();
    expect(host.children).toHaveLength(0);
    user = gm;
    dispatch('renderChatMessageHTML', bridgeRequest, query('#chat'));
    click('#chat .err-open-progress');
    let deckSelection = [tokens[2]!.uuid];
    const detach = requestModule.api!.mountGmPanel(host, () => deckSelection)!;
    const popupRequest = (note: string) => [...host.querySelectorAll<HTMLElement>('.err-request-progress')]
      .find(section => section.querySelector('strong')?.textContent === note);
    expect(popupRequest('刺耳钟声')?.ownerDocument).toBe(host.ownerDocument);
    expect(popup.window.document.querySelector<HTMLLinkElement>('link[rel="stylesheet"]')?.href)
      .toBe(`https://foundry.test/prefix/modules/${MODULE_ID}/styles/requests.css`);
    host.querySelector<HTMLButtonElement>('.err-request-selected')!.click();
    expect(host.querySelector('.err-confirm-list li')?.textContent).toBe('Guide');
    host.querySelector<HTMLInputElement>('.err-note-input')!.value = '副屏请求';
    host.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    expect(popupRequest('副屏请求')?.dataset.errRequestId).toBe(gmRequest('副屏请求')?.dataset.errRequestId);
    expect(gmRequest('副屏请求')?.querySelector('.err-participant-name')?.textContent).toBe('Guide');
    const popupAction = (note: string, selector: string) =>
      popupRequest(note)!.querySelector<HTMLButtonElement>(selector)!.click();
    deckSelection = [tokens[1]!.uuid];
    popupAction('副屏请求', '.err-add-selected');
    await Bun.sleep(0);
    expect([...gmRequest('副屏请求')!.querySelectorAll('.err-participant-name')].map(li => li.textContent)).toEqual(['Guide', 'Ari']);
    requestAction('副屏请求', '.err-remove-participant');
    await Bun.sleep(0);
    expect(popupRequest('副屏请求')?.querySelector('.err-participant-name')?.textContent).toBe('Ari');
    popupAction('副屏请求', '.err-end-request');
    await Bun.sleep(0);
    expect(gmRequest('副屏请求')?.querySelector('.err-request-status')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.RequestEnded');
    requestAction('副屏请求', '.err-dismiss-request');
    await Bun.sleep(0);
    expect(popupRequest('副屏请求')).toBeUndefined();

    challengeVisibility = 'none';
    deckSelection = ['Actor.ari', linked.uuid];
    host.querySelector<HTMLButtonElement>('.err-request-selected')!.click();
    expect([...host.querySelectorAll('.err-confirm-list li')].map(li => li.textContent))
      .toEqual(['Ari', 'Lina by the side door']);
    host.querySelector<HTMLInputElement>('.err-note-input')!.value = '关联棋子与队伍角色';
    host.querySelector<HTMLInputElement>('.err-dc-input')!.value = '12';
    host.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    const linkedRequestId = popupRequest('关联棋子与队伍角色')!.dataset.errRequestId;
    const rosterDelivery = messages.find(message => {
      const record = message.getFlag(MODULE_ID, 'record') as { requestId?: string; participant?: { id: string } };
      return record.requestId === linkedRequestId && record.participant?.id === 'Actor.ari';
    })!;
    expect(rosterDelivery.whisper).toEqual([player.id]);
    user = player;
    rewriteNativeSpeaker = true;
    dispatch('renderChatMessageHTML', rosterDelivery, query('#chat'));
    click('#chat .err-roll');
    expect(nativeSaves).toEqual([{ token: undefined, ability: 'dex', settle: expect.any(Function) }]);
    nativeSaves.shift()!.settle(true);
    await Bun.sleep(0);
    expect(messages.at(-1)?.speaker).toMatchObject({ token: null, actor: 'ari' });
    expect(query('#chat .err-roll-result')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.CompletedTotal 11');
    expect(query('#chat .err-outcome, #chat .err-challenge-dc')).toBeNull();

    user = gm;
    waitForSave = false;
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', bridgeRequest, query('#chat'));
    click('#chat .err-open-progress');
    popupRequest('关联棋子与队伍角色')!.querySelector<HTMLButtonElement>('.err-roll')!.click();
    await Bun.sleep(0);
    expect(messages.at(-1)?.speaker).toMatchObject({ token: 'lina-side', actor: 'lina' });
    expect(gmRequest('关联棋子与队伍角色')?.querySelectorAll('.err-roll-result')).toHaveLength(2);
    expect(popupRequest('关联棋子与队伍角色')?.querySelectorAll('.err-roll-result')).toHaveLength(2);
    expect(popupRequest('关联棋子与队伍角色')?.querySelector('.err-outcome')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.Failed');

    midiDisplay = 'hidden';
    challengeVisibility = 'all';
    deckSelection = [tokens[0]!.uuid];
    host.querySelector<HTMLButtonElement>('.err-request-selected')!.click();
    host.querySelector<HTMLButtonElement>('.err-roll-type .fvtt-choice-option[value="skill"]')!.click();
    host.querySelector<HTMLButtonElement>('.err-roll-key .fvtt-choice-option[value="ins"]')!.click();
    host.querySelector<HTMLInputElement>('.err-note-input')!.value = '副屏洞悉';
    host.querySelector<HTMLInputElement>('.err-dc-input')!.value = '10';
    host.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    const insight = messages.find(message => message.whisper.includes(player.id)
      && (message.getFlag(MODULE_ID, 'record') as { note?: string }).note === '副屏洞悉')!;
    user = player;
    dispatch('canvasReady');
    dispatch('renderChatMessageHTML', insight, query('#chat'));
    click('#chat .err-roll');
    await Bun.sleep(0);
    expect(query('#chat .err-roll-result')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.Completed');
    expect(query('#chat .err-outcome, #chat .err-challenge-dc')).toBeNull();
    user = gm;
    dispatch('canvasReady');
    expect(popupRequest('副屏洞悉')?.querySelector('.err-roll-result')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.CompletedTotal 11');
    dispatch('renderChatMessageHTML', bridgeRequest, query('#chat'));
    click('#chat .err-open-progress');
    expect(gmRequest('副屏洞悉')?.querySelector('.err-outcome')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.Succeeded');

    deckSelection = ['Actor.guide'];
    host.querySelector<HTMLButtonElement>('.err-request-selected')!.click();
    host.querySelector<HTMLInputElement>('.err-note-input')!.value = '仅名册向导';
    host.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    popupAction('仅名册向导', '.err-roll');
    await Bun.sleep(0);
    expect(messages.at(-1)?.speaker).toMatchObject({ token: null, actor: 'guide' });
    expect(popupRequest('仅名册向导')?.querySelector('.err-roll-result')?.textContent)
      .toBe('EXPLORATION_ROLL_REQUESTS.CompletedTotal 11');

    deckSelection = ['Actor.lina', tokens[0]!.uuid, linked.uuid];
    host.querySelector<HTMLButtonElement>('.err-request-selected')!.click();
    expect([...host.querySelectorAll('.err-confirm-list li')].map(row => row.textContent))
      .toEqual(['Lina', 'Lina by the side door']);
    host.querySelector<HTMLInputElement>('.err-note-input')!.value = '同一角色的两枚棋子';
    const tokenBatchStart = messages.length;
    host.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    const [tokenBatchRequest, ...tokenBatchDeliveries] = messages.slice(tokenBatchStart);
    expect(tokenBatchRequest!.getFlag(MODULE_ID, 'record')).toMatchObject({
      participants: [{ id: tokens[0]!.uuid }, { id: linked.uuid }],
    });
    expect(tokenBatchDeliveries).toHaveLength(2);

    detach();
    expect(host.children).toHaveLength(0);
    const draftChanges: boolean[] = [];
    deckSelection = [];
    const dock = requestModule.api!.mountGmDock(host, () => deckSelection, open => draftChanges.push(open))!;
    const dockProgress = host.querySelector<HTMLDetailsElement>('details')!;
    const draft = host.querySelector<HTMLElement>('.err-deck-draft')!;
    expect(dockProgress.querySelector('summary')?.textContent).toContain('DeckProgress');
    expect(Number(dockProgress.querySelector('.err-deck-progress-count')?.textContent?.match(/\d+$/)?.[0])).toBeGreaterThan(0);
    expect(host.querySelector('.err-request-selected')).toBeNull();
    expect(draft.hidden).toBeTrue();
    dockProgress.open = true;

    deckSelection = [tokens[0]!.uuid, tokens[2]!.uuid];
    dock.toggleDraft();
    expect(draft.hidden).toBeFalse();
    expect(dockProgress.hidden).toBeTrue();
    const draftNames = () => [...draft.querySelectorAll('.err-confirm-list li')].map(li => li.textContent);
    expect(draftNames()).toEqual(['Lina', 'Guide']);
    const draftNote = draft.querySelector<HTMLInputElement>('.err-note-input')!;
    draft.querySelector<HTMLButtonElement>('.err-roll-type .fvtt-choice-option[value="skill"]')!.click();
    expect(skillGroups(draft)).toEqual(groupedSkills);
    const perception = draft.querySelector<HTMLButtonElement>('.err-roll-key .fvtt-choice-option[value="prc"]')!;
    let gameReceivedTab = false;
    const gameShortcut = () => { gameReceivedTab = true; };
    popup.window.addEventListener('keydown', gameShortcut);
    const tab = new popup.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    perception.dispatchEvent(tab);
    popup.window.removeEventListener('keydown', gameShortcut);
    expect(gameReceivedTab).toBeFalse();
    expect(tab.defaultPrevented).toBeFalse();
    perception.click();
    draftNote.value = '留意台阶';

    deckSelection = [tokens[0]!.uuid, 'Actor.ari'];
    dock.selectionChanged();
    expect(draftNames()).toEqual(['Lina', 'Ari']);
    expect(perception.getAttribute('aria-pressed')).toBe('true');
    expect(draft.querySelector('.err-roll-key .fvtt-choice-trigger')?.textContent).toBe('Perception');
    expect(draftNote.value).toBe('留意台阶');
    const dockStart = messages.length;
    // A Deck snapshot can remove a target before its asynchronous render finishes.
    deckSelection = [tokens[0]!.uuid];
    draft.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    expect(messages).toHaveLength(dockStart);
    expect(draftNames()).toEqual(['Lina']);
    expect(host.querySelector('[role="status"]')?.textContent).toContain('DeckSelectionChanged');
    draft.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    expect(messages[dockStart]!.getFlag(MODULE_ID, 'record')).toMatchObject({
      note: '留意台阶', roll: { type: 'skill', key: 'prc' },
      participants: [{ id: tokens[0]!.uuid }],
    });
    expect(draftChanges).toEqual([true, false]);
    expect(dockProgress.open).toBeTrue();
    expect(dockProgress.hidden).toBeFalse();
    expect(popupRequest('留意台阶')).toBeDefined();

    dock.toggleDraft();
    deckSelection = [];
    dock.selectionChanged();
    expect(draft.hidden).toBeTrue();
    expect(dockProgress.open).toBeTrue();
    expect(popupRequest('留意台阶')).toBeDefined();
    user = player;
    dispatch('renderChatMessageHTML', messages[dockStart + 1], query('#chat'));
    click('#chat .err-roll');
    await Bun.sleep(0);
    expect(query('#chat .err-roll-result')?.textContent).toBe('EXPLORATION_ROLL_REQUESTS.CompletedTotal 17');
    expect(requestModule.api!.mountGmDock(host, () => [], () => {})).toBeUndefined();
    dock.dispose();
  } finally {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    window.close();
    popup.window.close();
  }
});
