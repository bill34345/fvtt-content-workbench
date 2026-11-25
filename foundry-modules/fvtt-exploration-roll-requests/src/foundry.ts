import { RequestController } from './controller.ts';
import type { NativeMessage, RequestPlatform, RequestUser } from './controller.ts';
import { RequestViews } from './views.ts';

export const MODULE_ID = 'fvtt-exploration-roll-requests';
const I18N = 'EXPLORATION_ROLL_REQUESTS';
const FLAG = 'record';
const CHALLENGE_VISIBILITY = 'challengeVisibility';

interface TokenDocument {
  documentName: 'Token';
  uuid: string;
  name: string;
  actor: NativeActor | null;
}

interface NativeActor {
  uuid: string;
  type: string;
  testUserPermission(user: RequestUser, permission: 'OWNER'): boolean;
  rollSavingThrow(
    options: { ability: string; event?: Event },
    dialog: object,
    message: { data: Record<string, unknown> },
  ): Promise<unknown>;
}

interface ChatDocument {
  id: string;
  isRoll: boolean;
  isContentVisible: boolean;
  shouldDisplayChallenge: boolean;
  author: RequestUser | null;
  whisper: readonly string[];
  type: string;
  system: { ability?: string };
  speaker: { scene: string | null; token: string | null };
  rolls: ReadonlyArray<{ total: number | null }>;
  getFlag(scope: string, key: string): unknown;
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

declare const CONFIG: { DND5E: { abilities: Record<string, { label: string }> } };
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
      shareChallenge: () => game.settings.get('dnd5e', CHALLENGE_VISIBILITY) === 'all',
      publish: async entries => {
        const created = await foundry.documents.ChatMessage.implementation.createDocuments(entries.map(entry => ({
          ...(entry.id ? { _id: entry.id } : {}),
          content: format('RequestMessage'),
          whisper: entry.recipients,
          flags: { [MODULE_ID]: { [FLAG]: entry.record } },
        })), { keepId: true });
        if (created.length !== entries.length) throw new Error('Foundry did not create every request message.');
      },
      rollNative: async (target, roll, result, event) => {
        const { token, actor } = target as NonNullable<ReturnType<typeof resolveTarget>>;
        await actor.rollSavingThrow({ ability: roll.key, event }, {}, {
          data: {
            speaker: foundry.documents.ChatMessage.getSpeaker({ token }),
            flags: { [MODULE_ID]: { [FLAG]: result } },
          },
        });
      },
    };
    const views = new RequestViews(document, new RequestController(platform), {
      isGM: () => user().isGM,
      format,
      rollLabel: roll => game.i18n.format('DND5E.SavePromptTitle', {
        ability: game.i18n.localize(CONFIG.DND5E.abilities[roll.key]?.label ?? roll.key),
      }),
      warn: key => ui.notifications.warn(format(key)),
    });

    function renderTokenHud(hud: TokenHUD, html: HTMLElement): void {
      views.renderTokenHud(html, () => hud.object?.controlled
        ? (canvas.tokens?.controlled ?? []).flatMap(({ document: token }) =>
          token.actor?.rollSavingThrow ? [{ id: token.uuid, actorUuid: token.actor.uuid, name: token.name }] : [])
        : []);
    }

    function renderChat(message: ChatDocument, html: HTMLElement): void {
      const record = message.getFlag(MODULE_ID, FLAG) as { kind?: string } | undefined;
      if (record?.kind === 'request' || record?.kind === 'delivery') views.renderChatMessage(html, message.id);
      if (record?.kind === 'result') views.renderResultMessage(html, message.id);
    }

    Hooks.on('renderTokenHUD', renderTokenHud);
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
  const key = message.system.ability;
  const roll = message.isRoll && key && scene && token ? {
    type: message.type,
    key,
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
    contentVisible: message.isContentVisible,
    challengeVisible: message.shouldDisplayChallenge,
    record,
    roll,
  };
}
