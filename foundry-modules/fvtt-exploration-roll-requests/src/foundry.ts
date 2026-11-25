import { RequestController } from './controller.ts';
import type { NativeMessage, RequestedRoll, RequestPlatform, RequestRollMode, RequestUser, ResultRecord } from './controller.ts';
import { RequestViews } from './views.ts';

export const MODULE_ID = 'fvtt-exploration-roll-requests';
const I18N = 'EXPLORATION_ROLL_REQUESTS';
const FLAG = 'record';
const CHALLENGE_VISIBILITY = 'challengeVisibility';
const MIDI_ID = 'midi-qol';
const MIDI_BLIND_CONFIG = {
  save: 'rollSavesBlind',
  skill: 'rollSkillsBlind',
  ability: 'rollChecksBlind',
} as const;

interface TokenDocument {
  documentName: 'Token';
  uuid: string;
  name: string;
  actor: NativeActor | null;
}

interface NativeRollProcess {
  event?: Event;
  [MODULE_ID]?: { result: ResultRecord; mode?: RequestRollMode; midiBlind: boolean };
}

interface NativeRollMessage {
  data: Record<string, unknown> & { flags?: Record<string, Record<string, unknown>> };
  rollMode?: string;
}

interface NativeRoll {
  options: Record<string, unknown>;
  ghost?: boolean;
}

interface DiceSoNiceRollStart {
  roll: NativeRoll;
  users: readonly (RequestUser | string)[] | null;
  blind: boolean;
  dsnRoll?: { dice: readonly unknown[] };
}

type NativeRollMethod<T> = (options: T & NativeRollProcess, dialog: object, message: NativeRollMessage) => Promise<unknown>;

interface NativeActor {
  uuid: string;
  type: string;
  testUserPermission(user: RequestUser, permission: 'OWNER'): boolean;
  rollSavingThrow: NativeRollMethod<{ ability: string }>;
  rollAbilityCheck: NativeRollMethod<{ ability: string }>;
  rollSkill: NativeRollMethod<{ skill: string }>;
}

interface ChatDocument {
  id: string;
  isRoll: boolean;
  isContentVisible: boolean;
  shouldDisplayChallenge: boolean;
  author: RequestUser | null;
  whisper: readonly string[];
  flags: Record<string, Record<string, unknown>>;
  type: string;
  system: { ability?: string; skill?: string | null; tool?: string | null; type?: string };
  speaker: { scene: string | null; token: string | null };
  rolls: ReadonlyArray<NativeRoll & { total: number | null }>;
  getFlag(scope: string, key: string): unknown;
  setFlag(scope: string, key: string, value: unknown): Promise<ChatDocument | undefined>;
}

type TokenHUD = {
  object?: { controlled: boolean };
  rendered: boolean;
  element: HTMLElement;
};

declare const Hooks: {
  on(name: string, callback: (...args: never[]) => void): void;
  once(name: string, callback: () => void): void;
};

declare const game: {
  system: { id: string };
  user?: RequestUser;
  users: { contents: readonly RequestUser[] };
  messages: { contents: readonly ChatDocument[]; get(id: string): ChatDocument | undefined };
  settings: { get(scope: string, key: string): unknown };
  modules: { get(id: string): { active: boolean; api?: { configSettings?(): Record<string, unknown> } } | undefined };
  i18n: {
    localize(key: string): string;
    format(key: string, data: Record<string, string | number>): string;
  };
};

declare const canvas: {
  tokens?: {
    controlled: ReadonlyArray<{ document: TokenDocument }>;
    hud?: TokenHUD;
  };
};

declare const foundry: {
  utils: {
    randomID(): string;
    fromUuidSync(uuid: string): { documentName: string } | null;
  };
  documents: {
    ChatMessage: {
      getSpeaker(options: { token: TokenDocument }): Record<string, unknown>;
      implementation: {
        createDocuments(data: ReadonlyArray<Record<string, unknown>>, options: { keepId: true }): Promise<ChatDocument[]>;
      };
    };
  };
};

type RollDefinitions = Record<string, { label: string }>;
declare const CONFIG: { DND5E: { abilities: RollDefinitions; skills: RollDefinitions } };
declare const ui: { notifications: { warn(message: string): void } };

export function registerFoundry(): void {
  Hooks.once('ready', () => {
    if (game.system.id !== 'dnd5e' || !game.user) return;
    const format = (key: string, data?: Record<string, string | number>) =>
      data ? game.i18n.format(`${I18N}.${key}`, data) : game.i18n.localize(`${I18N}.${key}`);
    const user = () => game.user!;
    const platform: RequestPlatform = {
      user,
      users: () => game.users.contents,
      messages: function* () {
        for (const message of game.messages.contents) {
          const record = message.getFlag(MODULE_ID, FLAG);
          if (record) yield nativeMessage(message, record);
        }
      },
      target: resolveTarget,
      id: () => foundry.utils.randomID(),
      supportsRoll: ({ type, key }) => Object.hasOwn(rollDefinitions(type), key),
      shareChallenge: roll => game.settings.get('dnd5e', CHALLENGE_VISIBILITY) === 'all' && !midiForcesBlind(roll),
      publish: async entries => {
        const created = await foundry.documents.ChatMessage.implementation.createDocuments(entries.map(entry => ({
          ...(entry.id ? { _id: entry.id } : {}),
          content: format('RequestMessage'),
          whisper: entry.recipients,
          flags: { [MODULE_ID]: { [FLAG]: entry.record } },
        })), { keepId: true });
        if (created.length !== entries.length) throw new Error('Foundry did not create every request message.');
      },
      updateRequest: async (id, record) => {
        if (!await game.messages.get(id)?.setFlag(MODULE_ID, FLAG, record)) {
          throw new Error('Foundry did not update the request message.');
        }
      },
      rollNative: async (target, roll, result, event, rollMode) => {
        const { token, actor } = target as NonNullable<ReturnType<typeof resolveTarget>>;
        const config = { event, [MODULE_ID]: { result, mode: rollMode, midiBlind: midiForcesBlind(roll) } };
        const message: NativeRollMessage = {
          ...(rollMode ? { rollMode } : {}),
          data: {
            speaker: foundry.documents.ChatMessage.getSpeaker({ token }),
            flags: { [MODULE_ID]: { [FLAG]: result } },
          },
        };
        if (roll.type === 'skill') await actor.rollSkill({ skill: roll.key, ...config }, {}, message);
        else if (roll.type === 'ability') await actor.rollAbilityCheck({ ability: roll.key, ...config }, {}, message);
        else await actor.rollSavingThrow({ ability: roll.key, ...config }, {}, message);
      },
    };
    const controller = new RequestController(platform);
    const views = new RequestViews(document, controller, {
      isGM: () => user().isGM,
      format,
      rollChoices: type => Object.entries(rollDefinitions(type)).map(([key, definition]) => ({
        key, label: game.i18n.localize(definition.label),
      })),
      rollLabel: ({ type, key }) => {
        const label = game.i18n.localize(rollDefinitions(type)[key]?.label ?? key);
        if (type === 'skill') return format('SkillRollLabel', { skill: label });
        const prompt = type === 'ability' ? 'DND5E.AbilityPromptTitle' : 'DND5E.SavePromptTitle';
        return game.i18n.format(prompt, { ability: label });
      },
      selectedParticipants: selectedMapParticipants,
      warn: key => ui.notifications.warn(format(key)),
    });

    function renderTokenHud(hud: TokenHUD, html: HTMLElement): void {
      views.renderTokenHud(html, () => hud.object?.controlled ? selectedMapParticipants() : []);
    }

    function renderChat(message: ChatDocument, html: HTMLElement): void {
      const record = message.getFlag(MODULE_ID, FLAG) as { kind?: string } | undefined;
      if (record?.kind === 'request' || record?.kind === 'delivery') views.renderChatMessage(html, message.id);
      if (record?.kind === 'result') views.renderResultMessage(html, message.id);
    }

    Hooks.on('renderTokenHUD', renderTokenHud);
    // The native dialog can change rollMode. Midi's type-specific hook runs before this final hook.
    Hooks.on('dnd5e.postRollConfiguration', (rolls: readonly NativeRoll[], config: NativeRollProcess, _dialog, message: NativeRollMessage) => {
      const privacy = config[MODULE_ID];
      if (!privacy) return;
      const { requestId, participantId } = privacy.result;
      if (rolls.length && !controller.isRollPending(requestId, participantId)) {
        ui.notifications.warn(format('RollNoLongerPending'));
        return false;
      }
      // Midi only applies its blind rule to public/GM mode, so self would still expose the dice to the roller.
      if (privacy.mode === 'blind' || (privacy.midiBlind && message.rollMode === 'self')) message.rollMode = 'blind';
      else if (privacy.mode === 'gm' && message.rollMode !== 'blind') message.rollMode = 'gm';
      if ((message.rollMode ?? game.settings.get('core', 'messageMode')) === 'blind'
        || message.data.flags?.[MIDI_ID]?.obscureRoll) {
        // Midi calls Dice So Nice with a JSON copy before the chat message exists.
        for (const roll of rolls) roll.options[MODULE_ID] = true;
      }
    });
    Hooks.on('diceSoNiceRollStart', (messageId: string | null, context: DiceSoNiceRollStart) => {
      if (messageId || context.roll.options?.[MODULE_ID] !== true || !context.roll.ghost) return;
      // Midi also requests a ghost animation for all players. DSN's blind flag skips only the local animation.
      context.users = [];
      context.blind = true;
      // DSN still sends a socket packet for this call; keep dice and their results out of it.
      context.dsnRoll = { dice: [] };
    });
    Hooks.on('diceSoNiceMessagePreProcess', (messageId: string, animation: { willTrigger3DRoll: boolean }) => {
      if (user().isGM) return;
      const message = game.messages.get(messageId);
      if (message?.rolls.some(roll => roll.options?.[MODULE_ID] === true)) animation.willTrigger3DRoll = false;
    });
    Hooks.on('controlToken', () => {
      const hud = canvas.tokens?.hud;
      if (hud?.rendered) renderTokenHud(hud, hud.element);
    });
    Hooks.on('renderChatMessageHTML', renderChat);
    for (const hook of ['createChatMessage', 'updateChatMessage', 'deleteChatMessage']) {
      Hooks.on(hook, (message: ChatDocument) => {
        if (message.getFlag(MODULE_ID, FLAG)) views.refresh();
      });
    }
    for (const hook of ['createSetting', 'updateSetting', 'deleteSetting']) {
      Hooks.on(hook, (setting: { key: string }) => {
        if (setting.key === `dnd5e.${CHALLENGE_VISIBILITY}`) views.refresh();
      });
    }
    Hooks.on('canvasReady', () => views.refresh());

    for (const html of document.querySelectorAll<HTMLElement>('.chat-message[data-message-id]')) {
      const message = game.messages.get(html.dataset.messageId ?? '');
      if (message) renderChat(message, html);
    }
    views.refresh();
  });
}

function selectedMapParticipants() {
  return (canvas.tokens?.controlled ?? []).flatMap(({ document: token }) =>
    token.actor?.rollSavingThrow ? [{ id: token.uuid, actorUuid: token.actor.uuid, name: token.name }] : []);
}

function rollDefinitions(type: RequestedRoll['type']): RollDefinitions {
  return type === 'skill' ? CONFIG.DND5E.skills : CONFIG.DND5E.abilities;
}

function midiForcesBlind(roll: RequestedRoll): boolean {
  const midi = game.modules.get(MIDI_ID);
  const configured = midi?.active ? midi.api?.configSettings?.()[MIDI_BLIND_CONFIG[roll.type]] : undefined;
  return Array.isArray(configured) && (configured.includes('all') || configured.includes(roll.key));
}

function resolveTarget(id: string) {
  const doc = foundry.utils.fromUuidSync(id);
  if (doc?.documentName !== 'Token') return undefined;
  const token = doc as TokenDocument;
  const actor = token.actor;
  if (!actor?.rollSavingThrow) return undefined;
  return {
    token,
    actor,
    participant: { id: token.uuid, actorUuid: actor.uuid, name: token.name },
    gmOnly: actor.type === 'npc',
    ownedBy: (user: RequestUser) => actor.testUserPermission(user, 'OWNER'),
  };
}

function nativeMessage(message: ChatDocument, record: unknown): NativeMessage {
  const { scene, token } = message.speaker;
  const midiPrivacy = message.flags[MIDI_ID];
  const rollIdentity = message.isRoll ? nativeRollIdentity(message) : undefined;
  const roll = rollIdentity && scene && token ? {
    ...rollIdentity,
    participantId: `Scene.${scene}.Token.${token}`,
    readTotal: () => {
      const total = message.rolls[0]?.total;
      return typeof total === 'number' && Number.isFinite(total) ? total : null;
    },
  } : undefined;
  return {
    id: message.id,
    author: message.author ?? undefined,
    recipients: message.whisper,
    contentVisible: message.isContentVisible && (game.user?.isGM === true
      || (!midiPrivacy?.forcedBlind && !midiPrivacy?.obscureRoll)),
    challengeVisible: message.shouldDisplayChallenge,
    record,
    roll,
  };
}

function nativeRollIdentity(message: ChatDocument): RequestedRoll | undefined {
  const { ability, skill, tool } = message.system;
  if (message.type === 'save' && ability) return { type: 'save', key: ability };
  if (message.type !== 'check' || tool || message.system.type === 'initiative') return undefined;
  // dnd5e skill checks carry both the skill and its chosen ability.
  if (skill) return { type: 'skill', key: skill };
  if (ability) return { type: 'ability', key: ability };
  return undefined;
}
