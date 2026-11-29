import { preferSelectedTokens, RequestController } from './controller.ts';
import type { NativeMessage, RequestedRoll, RequestPlatform, RequestRollMode, RequestUser, ResultRecord } from './controller.ts';
import { RequestViews } from './views.ts';
import type { DeckDraftChanged, RollChoiceEntry, ViewPlatform } from './views.ts';

export const MODULE_ID = 'fvtt-exploration-roll-requests';
const I18N = 'EXPLORATION_ROLL_REQUESTS';
const FLAG = 'record';
const CHALLENGE_VISIBILITY = 'challengeVisibility';
const MESSAGE_MODE = 'messageMode';
const MIDI_ID = 'midi-qol';
const MIDI_BLIND_CONFIG = {
  save: 'rollSavesBlind',
  skill: 'rollSkillsBlind',
  ability: 'rollChecksBlind',
} as const;
const SKIP_DIALOG_KEYS = ['skipDialogNormal', 'skipDialogAdvantage', 'skipDialogDisadvantage'];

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
  id: string;
  name: string;
  type: string;
  testUserPermission(user: RequestUser, permission: 'OWNER'): boolean;
  rollSavingThrow: NativeRollMethod<{ ability: string }>;
  rollAbilityCheck: NativeRollMethod<{ ability: string }>;
  rollSkill: NativeRollMethod<{ skill: string }>;
}

interface RollSpeaker {
  scene: string | null;
  token: string | null;
  actor: string | null;
  alias?: string;
}

interface RequestModuleApi {
  mountGmPanel(host: HTMLElement, selectedIds: () => readonly string[]): (() => void) | undefined;
  mountGmDock(host: HTMLElement, selectedIds: () => readonly string[], draftChanged: DeckDraftChanged): MountedGmPanel | undefined;
}

interface MountedGmPanel {
  toggleDraft(): void;
  selectionChanged(): void;
  dispose(): void;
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
  speaker: RollSpeaker;
  speakerActor: NativeActor | null;
  rolls: ReadonlyArray<NativeRoll & { total: number | null }>;
  getFlag(scope: string, key: string): unknown;
  updateSource(changes: { speaker: RollSpeaker }): void;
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
  dnd5e: { utils: { areKeysPressed(event: Event, action: string): boolean } };
  user?: RequestUser;
  users: { contents: readonly RequestUser[] };
  messages: { contents: readonly ChatDocument[]; get(id: string): ChatDocument | undefined };
  settings: { get(scope: string, key: string): unknown };
  modules: { get(id: string): { active: boolean; api?: Partial<RequestModuleApi> & { configSettings?(): Record<string, unknown> } } | undefined };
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
    getRoute?(path: string): string;
  };
  documents: {
    ChatMessage: {
      getSpeaker(options: { token: TokenDocument }): RollSpeaker;
      implementation: {
        createDocuments(data: ReadonlyArray<Record<string, unknown>>, options: { keepId: true }): Promise<ChatDocument[]>;
      };
    };
  };
};

type RollDefinitions = Record<string, { label: string; ability?: string }>;
declare const CONFIG: { DND5E: { abilities: RollDefinitions; skills: RollDefinitions } };
declare const ui: { notifications: { warn(message: string): void } };

export function registerFoundry(): void {
  Hooks.once('ready', () => {
    if (game.system.id !== 'dnd5e' || !game.user) return;
    const format = (key: string, data?: Record<string, string | number>) =>
      data ? game.i18n.format(`${I18N}.${key}`, data) : game.i18n.localize(`${I18N}.${key}`);
    const user = () => game.user!;
    const defaultRollIsBlind = () => game.settings.get('core', MESSAGE_MODE) === 'blind';
    const nativeTargets = new Map<string, { actorUuid: string; speaker: RollSpeaker }>();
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
      defaultRollIsBlind,
      shareChallenge: (roll, { rollMode }) => game.settings.get('dnd5e', CHALLENGE_VISIBILITY) === 'all'
        && (rollMode !== undefined || !defaultRollIsBlind()) && !midiForcesBlind(roll),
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
      rollNative: async (target, roll, result, event, rollMode, withoutDialog) => {
        const { token, actor } = target as NonNullable<ReturnType<typeof resolveTarget>>;
        // Midi can use event modifiers to reopen configuration and can prompt for optional bonuses after rolling.
        const config = {
          ...(withoutDialog ? { midiOptions: { unattended: true } } : { event }),
          [MODULE_ID]: { result, mode: rollMode, midiBlind: midiForcesBlind(roll) },
        };
        const skipDialogKey = event && SKIP_DIALOG_KEYS.some(key => game.dnd5e.utils.areKeysPressed(event, key));
        const dialog = withoutDialog ? { configure: false } : skipDialogKey ? {} : { configure: true };
        const speaker = token ? foundry.documents.ChatMessage.getSpeaker({ token })
          : { actor: actor.id, token: null, scene: null, alias: actor.name };
        const message: NativeRollMessage = {
          ...(rollMode ? { rollMode } : {}),
          data: {
            speaker,
            flags: { [MODULE_ID]: { [FLAG]: result } },
          },
        };
        const key = rollResultKey(result.requestId, result.participantId);
        nativeTargets.set(key, { actorUuid: actor.uuid, speaker });
        try {
          if (roll.type === 'skill') await actor.rollSkill({ skill: roll.key, ...config }, dialog, message);
          else if (roll.type === 'ability') await actor.rollAbilityCheck({ ability: roll.key, ...config }, dialog, message);
          else await actor.rollSavingThrow({ ability: roll.key, ...config }, dialog, message);
        } finally {
          nativeTargets.delete(key);
        }
      },
    };
    const controller = new RequestController(platform);
    const viewPlatform: ViewPlatform = {
      isGM: () => user().isGM,
      format,
      rollChoices,
      rollLabel: ({ type, key }) => {
        const label = game.i18n.localize(rollDefinitions(type)[key]?.label ?? key);
        if (type === 'skill') return format('SkillRollLabel', { skill: label });
        const prompt = type === 'ability' ? 'DND5E.AbilityPromptTitle' : 'DND5E.SavePromptTitle';
        return game.i18n.format(prompt, { ability: label });
      },
      selectedParticipants: selectedMapParticipants,
      warn: key => ui.notifications.warn(format(key)),
    };
    const views = new RequestViews(document, controller, viewPlatform);
    const embeddedViews = new Set<RequestViews>();
    const module = game.modules.get(MODULE_ID);
    if (module?.active && user().isGM) {
      const mountEmbedded = (host: HTMLElement, selectedIds: () => readonly string[], draftChanged?: DeckDraftChanged): MountedGmPanel | undefined => {
        if (!module.active || !user().isGM) return undefined;
        const owner = host.ownerDocument;
        if (owner !== document) addRequestStylesheet(owner);
        const status = owner.createElement('div');
        status.className = 'err-deck-status';
        status.setAttribute('role', 'status');
        let mounted = true;
        const embedded = new RequestViews(owner, controller, {
          ...viewPlatform,
          isGM: () => mounted && module.active && user().isGM,
          selectedParticipants: () => {
            const ids = [...new Set(selectedIds())];
            const targets = ids.map(resolveTarget);
            if (targets.some(target => !target)) return undefined;
            return preferSelectedTokens(targets.flatMap(target => target ? [target.participant] : []));
          },
          warn: key => { status.textContent = format(key); },
          clearNotice: () => { status.textContent = ''; },
        }, true, owner !== document);
        host.append(status);
        embedded.mountGm(host, draftChanged);
        embeddedViews.add(embedded);
        return {
          toggleDraft: () => embedded.toggleDeckDraft(),
          selectionChanged: () => embedded.syncDeckSelection(),
          dispose: () => {
            mounted = false;
            embeddedViews.delete(embedded);
            host.replaceChildren();
          },
        };
      };
      module.api = Object.freeze({
        mountGmPanel: (host: HTMLElement, selectedIds: () => readonly string[]) => mountEmbedded(host, selectedIds)?.dispose,
        mountGmDock: mountEmbedded,
      });
    }

    function refresh(): void {
      views.refresh();
      for (const embedded of embeddedViews) embedded.refresh();
    }

    function renderTokenHud(hud: TokenHUD, html: HTMLElement): void {
      views.renderTokenHud(html, () => hud.object?.controlled ? selectedMapParticipants() : []);
    }

    function renderChat(message: ChatDocument, html: HTMLElement): void {
      const record = message.getFlag(MODULE_ID, FLAG) as { kind?: string } | undefined;
      if (record?.kind === 'request' || record?.kind === 'delivery') views.renderChatMessage(html, message.id);
      if (record?.kind === 'result') views.renderResultMessage(html, message.id);
    }

    Hooks.on('renderTokenHUD', renderTokenHud);
    Hooks.on('preCreateChatMessage', (message: ChatDocument, _data, _options, userId: string) => {
      if (!message.isRoll || userId !== user().id) return;
      const result = message.getFlag(MODULE_ID, FLAG) as Partial<ResultRecord> | undefined;
      if (result?.kind !== 'result' || typeof result.requestId !== 'string' || typeof result.participantId !== 'string') return;
      const target = nativeTargets.get(rollResultKey(result.requestId, result.participantId));
      if (!target) return;
      // Midi may rebuild a world Actor's speaker using an active unlinked Token.
      const actorId = target.speaker.actor;
      const fromWorldActor = target.speaker.token === null && actorId && target.actorUuid === `Actor.${actorId}`
        && message.speaker.actor === actorId;
      if (message.speakerActor?.uuid === target.actorUuid || fromWorldActor) {
        message.updateSource({ speaker: target.speaker });
      }
    });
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
      if ((message.rollMode ?? game.settings.get('core', MESSAGE_MODE)) === 'blind'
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
        if (message.getFlag(MODULE_ID, FLAG)) refresh();
      });
    }
    for (const hook of ['createSetting', 'updateSetting', 'deleteSetting']) {
      Hooks.on(hook, (setting: { key: string }) => {
        if (setting.key === `dnd5e.${CHALLENGE_VISIBILITY}`) refresh();
      });
    }
    Hooks.on('clientSettingChanged', (key: string) => {
      if (key === `core.${MESSAGE_MODE}`) refresh();
    });
    Hooks.on('canvasReady', refresh);

    for (const html of document.querySelectorAll<HTMLElement>('.chat-message[data-message-id]')) {
      const message = game.messages.get(html.dataset.messageId ?? '');
      if (message) renderChat(message, html);
    }
    views.refresh();
  });
}

function rollResultKey(requestId: string, participantId: string): string {
  return `${requestId}:${participantId}`;
}

function addRequestStylesheet(owner: Document): void {
  const path = `modules/${MODULE_ID}/styles/requests.css`;
  const href = new URL(foundry.utils.getRoute?.(path) ?? path, document.baseURI).href;
  if ([...owner.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some(link => link.href === href)) return;
  const link = owner.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  owner.head.append(link);
}

function selectedMapParticipants() {
  return (canvas.tokens?.controlled ?? []).flatMap(({ document: token }) =>
    token.actor?.rollSavingThrow ? [{ id: token.uuid, actorUuid: token.actor.uuid, name: token.name }] : []);
}

function rollDefinitions(type: RequestedRoll['type']): RollDefinitions {
  return type === 'skill' ? CONFIG.DND5E.skills : CONFIG.DND5E.abilities;
}

function rollChoices(type: RequestedRoll['type']): RollChoiceEntry[] {
  const definitions = Object.entries(rollDefinitions(type));
  const option = ([key, definition]: typeof definitions[number]) => ({ key, label: game.i18n.localize(definition.label) });
  if (type !== 'skill') return definitions.map(option);
  const abilities = CONFIG.DND5E.abilities;
  return [
    ...Object.entries(abilities).flatMap(([ability, definition]) => {
      const choices = definitions.filter(([, skill]) => skill.ability === ability).map(option);
      return choices.length ? [{ label: game.i18n.localize(definition.label), choices }] : [];
    }),
    ...definitions.filter(([, { ability }]) => !ability || !Object.hasOwn(abilities, ability)).map(option),
  ];
}

function midiForcesBlind(roll: RequestedRoll): boolean {
  const midi = game.modules.get(MIDI_ID);
  const configured = midi?.active ? midi.api?.configSettings?.()[MIDI_BLIND_CONFIG[roll.type]] : undefined;
  return Array.isArray(configured) && (configured.includes('all') || configured.includes(roll.key));
}

function resolveTarget(id: string) {
  const doc = foundry.utils.fromUuidSync(id);
  const token = doc?.documentName === 'Token' ? doc as TokenDocument : undefined;
  const actor = token?.actor ?? (doc?.documentName === 'Actor' ? doc as unknown as NativeActor : undefined);
  if (!actor?.rollSavingThrow) return undefined;
  if (!token && id !== `Actor.${actor.id}`) return undefined;
  return {
    token,
    actor,
    participant: { id, actorUuid: actor.uuid, name: token?.name ?? actor.name },
    gmOnly: actor.type === 'npc',
    ownedBy: (user: RequestUser) => actor.testUserPermission(user, 'OWNER'),
  };
}

function nativeMessage(message: ChatDocument, record: unknown): NativeMessage {
  const { scene, token, actor } = message.speaker;
  const participantId = token && scene ? `Scene.${scene}.Token.${token}` : !token && actor ? `Actor.${actor}` : undefined;
  const midiPrivacy = message.flags[MIDI_ID];
  const rollIdentity = message.isRoll ? nativeRollIdentity(message) : undefined;
  const roll = rollIdentity && participantId ? {
    ...rollIdentity,
    participantId,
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
