export interface RequestUser {
  id: string;
  isGM: boolean;
}

export interface Participant {
  id: string;
  actorUuid: string;
  name: string;
}

export interface RollTarget {
  participant: Participant;
  gmOnly: boolean;
  ownedBy(user: RequestUser): boolean;
}

export interface RequestedRoll {
  type: 'save' | 'skill' | 'ability';
  key: string;
}

export type RequestRollMode = 'gm' | 'blind';

interface RequestParticipant extends Participant {
  recipients: readonly string[];
}

export interface RequestRecord {
  kind: 'request';
  roll: RequestedRoll;
  note?: string;
  rollMode?: RequestRollMode;
  participants: readonly RequestParticipant[];
  publicDc?: number;
}

export interface DeliveryRecord {
  kind: 'delivery';
  requestId: string;
  roll: RequestedRoll;
  note?: string;
  rollMode?: RequestRollMode;
  participant: Participant;
}

export interface ResultRecord {
  kind: 'result';
  requestId: string;
  participantId: string;
}

export interface NativeMessage {
  id: string;
  author?: RequestUser;
  contentVisible: boolean;
  challengeVisible?: boolean;
  recipients: readonly string[];
  record: unknown;
  roll?: {
    type: RequestedRoll['type'];
    key: string;
    participantId: string;
    readTotal(): number | null;
  };
}

export interface PublishEntry {
  id?: string;
  record: RequestRecord | DeliveryRecord;
  recipients: readonly string[];
}

export interface RequestPlatform {
  user(): RequestUser;
  users(): Iterable<RequestUser>;
  messages(): Iterable<NativeMessage>;
  target(id: string): RollTarget | undefined;
  id(): string;
  supportsRoll(roll: RequestedRoll): boolean;
  shareChallenge(roll: RequestedRoll, options: RequestOptions): boolean;
  publish(entries: readonly PublishEntry[]): Promise<void>;
  rollNative(target: RollTarget, roll: RequestedRoll, result: ResultRecord, event?: Event, rollMode?: RequestRollMode): Promise<void>;
}

export interface PendingRoll {
  requestId: string;
  roll: RequestedRoll;
  note?: string;
  participant: Participant;
  dc?: number;
}

export interface RequestOptions {
  dc?: number;
  note?: string;
  rollMode?: RequestRollMode;
}

export type ChallengeOutcome = 'success' | 'failure';

interface ParticipantProgress extends Participant {
  completed: boolean;
  total: number | null;
  outcome?: ChallengeOutcome;
}

export interface RequestProgress {
  id: string;
  roll: RequestedRoll;
  note?: string;
  dc?: number;
  participants: readonly ParticipantProgress[];
}

export const DEXTERITY_SAVE: RequestedRoll = { type: 'save', key: 'dex' };

export class RequestController {
  private readonly opening = new Set<string>();
  // Core sends shared chat and setting documents to players, including GM whispers.
  private readonly privateDcs = new Map<string, number>();

  constructor(private readonly platform: RequestPlatform) {}

  async createRequest(
    selection: readonly string[],
    roll: RequestedRoll = DEXTERITY_SAVE,
    options: RequestOptions = {},
  ): Promise<string | null> {
    const user = this.platform.user();
    if (!user.isGM || !selection.length || !isRequestedRoll(roll) || !this.platform.supportsRoll(roll)) return null;
    const { dc, rollMode } = options;
    if (dc !== undefined && !Number.isSafeInteger(dc)) return null;
    if (options.note !== undefined && typeof options.note !== 'string') return null;
    if (!isRequestRollMode(rollMode)) return null;
    const note = options.note?.trim();
    const summary = { roll, ...(note ? { note } : {}), ...(rollMode ? { rollMode } : {}) };
    const users = [...this.platform.users()];
    const participants = [];
    for (const id of new Set(selection)) {
      const target = this.platform.target(id);
      if (!target) return null;
      participants.push({
        ...target.participant,
        recipients: target.gmOnly ? [] : users.filter(user => !user.isGM && target.ownedBy(user)).map(user => user.id),
      });
    }
    const requestId = this.platform.id();
    const publicDc = dc !== undefined && rollMode !== 'blind' && this.platform.shareChallenge(roll, options) ? dc : undefined;
    if (dc !== undefined && publicDc === undefined) this.privateDcs.set(requestId, dc);
    const entries: PublishEntry[] = [{
      id: requestId,
      record: { kind: 'request', ...summary, participants, ...(publicDc === undefined ? {} : { publicDc }) },
      recipients: users.filter(user => user.isGM).map(user => user.id),
    }];
    for (const { recipients, ...participant } of participants) {
      if (!recipients.length) continue;
      entries.push({ record: { kind: 'delivery', requestId, ...summary, participant }, recipients });
    }
    await this.platform.publish(entries);
    return requestId;
  }

  listRequests(): RequestProgress[] {
    if (!this.platform.user().isGM) return [];
    const messages = [...this.platform.messages()];
    return messages.flatMap(message => {
      const record = readRecord(message);
      return message.contentVisible && record?.kind === 'request' ? [this.gmProgress(message, record, messages)] : [];
    }).reverse();
  }

  listPending(): PendingRoll[] {
    const user = this.platform.user();
    if (user.isGM) return [];
    const messages = [...this.platform.messages()];
    return messages.flatMap(message => {
      const record = this.playerDelivery(message, user);
      if (!record || readResult(messages, record.requestId, record.roll, record.participant, message.recipients)) return [];
      const { requestId, roll, note, participant } = record;
      const dc = this.requestDc(messages.find(entry => entry.id === requestId));
      return [{ requestId, roll, participant, ...(note ? { note } : {}), ...(dc === undefined ? {} : { dc }) }];
    });
  }

  chatProgress(messageId: string): RequestProgress | null {
    const messages = [...this.platform.messages()];
    const message = messages.find(entry => entry.id === messageId);
    if (!message) return null;
    const user = this.platform.user();
    if (user.isGM) {
      const record = readRecord(message);
      return message.contentVisible && record?.kind === 'request' ? this.gmProgress(message, record, messages) : null;
    }
    const record = this.playerDelivery(message, user);
    if (!record) return null;
    const { requestId, roll, note, participant } = record;
    const result = readResult(messages, requestId, roll, participant, message.recipients);
    const request = messages.find(entry => entry.id === requestId);
    const dc = result && !result.contentVisible ? undefined : this.requestDc(request);
    return {
      id: requestId,
      roll,
      ...(note ? { note } : {}),
      ...(dc === undefined ? {} : { dc }),
      participants: [participantProgress(participant, result, dc)],
    };
  }

  chatRollChallenge(messageId: string): { dc: number; outcome: ChallengeOutcome } | null {
    const messages = [...this.platform.messages()];
    const message = messages.find(entry => entry.id === messageId);
    if (!message?.contentVisible || !message.record || typeof message.record !== 'object') return null;
    const result = message.record as Partial<ResultRecord>;
    if (result.kind !== 'result' || typeof result.requestId !== 'string') return null;
    const request = messages.find(entry => entry.id === result.requestId);
    const record = request && readRecord(request);
    if (record?.kind !== 'request') return null;
    const dc = this.requestDc(request);
    const participant = record.participants.find(entry => entry.id === result.participantId);
    if (dc === undefined || !participant
      || readResult(messages, result.requestId, record.roll, participant, participant.recipients)?.id !== messageId) return null;
    const total = message.roll?.readTotal() ?? null;
    return total === null ? null : { dc, outcome: challengeOutcome(total, dc) };
  }

  async offerRoll(requestId: string, participantId: string, event?: Event): Promise<boolean> {
    const user = this.platform.user();
    const messages = [...this.platform.messages()];
    const context = this.rollContext(messages, user, requestId, participantId);
    if (!context) return false;
    const { participant, roll, recipients, rollMode } = context;
    if (readResult(messages, requestId, roll, participant, recipients)) return false;
    const target = this.resolveTarget(participant);
    if (!target || (!user.isGM && !target.ownedBy(user))) return false;
    const key = `${requestId}:${participantId}`;
    if (this.opening.has(key)) return false;
    this.opening.add(key);
    try {
      await this.platform.rollNative(target, roll, { kind: 'result', requestId, participantId }, event, rollMode);
      return true;
    } finally {
      this.opening.delete(key);
    }
  }

  private gmProgress(message: NativeMessage, record: RequestRecord, messages: readonly NativeMessage[]): RequestProgress {
    const { id } = message;
    const dc = this.requestDc(message);
    return {
      id,
      roll: record.roll,
      ...(record.note ? { note: record.note } : {}),
      ...(dc === undefined ? {} : { dc }),
      participants: record.participants.map(({ recipients, ...participant }) => {
        const result = readResult(messages, id, record.roll, participant, recipients);
        return participantProgress(participant, result, dc);
      }),
    };
  }

  private requestDc(message?: NativeMessage): number | undefined {
    if (!message) return undefined;
    const record = readRecord(message);
    if (record?.kind !== 'request') return undefined;
    if (this.platform.user().isGM) return this.privateDcs.get(message.id) ?? record.publicDc;
    // Native challenge visibility follows the GM's request, not the player's response.
    return message.challengeVisible ? record.publicDc : undefined;
  }

  private rollContext(messages: readonly NativeMessage[], user: RequestUser, requestId: string, participantId: string) {
    if (user.isGM) {
      const message = messages.find(entry => entry.id === requestId);
      if (!message?.contentVisible) return undefined;
      const record = readRecord(message);
      if (record?.kind !== 'request') return undefined;
      const participant = record.participants.find(entry => entry.id === participantId);
      if (participant) return { participant, roll: record.roll, recipients: participant.recipients, rollMode: record.rollMode };
      return undefined;
    }
    for (const message of messages) {
      const record = this.playerDelivery(message, user);
      if (record?.requestId === requestId && record.participant.id === participantId) {
        return { participant: record.participant, roll: record.roll, recipients: message.recipients, rollMode: record.rollMode };
      }
    }
    return undefined;
  }

  private playerDelivery(message: NativeMessage, user: RequestUser): DeliveryRecord | undefined {
    const record = readRecord(message);
    if (!message.contentVisible || record?.kind !== 'delivery' || !message.recipients.includes(user.id)) return undefined;
    const target = this.resolveTarget(record.participant);
    if (target && !target.gmOnly && target.ownedBy(user)) return record;
    return undefined;
  }

  private resolveTarget(participant: Participant): RollTarget | undefined {
    const target = this.platform.target(participant.id);
    return target?.participant.actorUuid === participant.actorUuid ? target : undefined;
  }
}

function participantProgress(participant: Participant, result?: NativeMessage, dc?: number): ParticipantProgress {
  const total = result?.contentVisible ? result.roll?.readTotal() ?? null : null;
  if (total === null || dc === undefined) return { ...participant, completed: Boolean(result), total };
  return { ...participant, completed: true, total, outcome: challengeOutcome(total, dc) };
}

function challengeOutcome(total: number, dc: number): ChallengeOutcome {
  return total >= dc ? 'success' : 'failure';
}

function isParticipant(value: unknown): value is Participant {
  if (!value || typeof value !== 'object') return false;
  const participant = value as Partial<Participant>;
  return typeof participant.id === 'string' && typeof participant.actorUuid === 'string'
    && typeof participant.name === 'string';
}

function isRequestedRoll(value: unknown): value is RequestedRoll {
  if (!value || typeof value !== 'object') return false;
  const roll = value as Partial<RequestedRoll>;
  return (roll.type === 'save' || roll.type === 'skill' || roll.type === 'ability')
    && typeof roll.key === 'string' && roll.key.length > 0;
}

function isRequestRollMode(value: unknown): value is RequestRollMode | undefined {
  return value === undefined || value === 'gm' || value === 'blind';
}

function readRecord(message: NativeMessage): RequestRecord | DeliveryRecord | undefined {
  if (!message.author?.isGM || !message.record || typeof message.record !== 'object') {
    return undefined;
  }
  const record = message.record as {
    kind?: unknown; roll?: unknown; note?: unknown; participants?: unknown; participant?: unknown;
    requestId?: unknown; publicDc?: unknown; rollMode?: unknown;
  };
  if (!isRequestedRoll(record.roll) || !isRequestRollMode(record.rollMode)
    || (record.note !== undefined && typeof record.note !== 'string')) return undefined;
  if (record.kind === 'request' && Array.isArray(record.participants)
    && (record.publicDc === undefined || Number.isSafeInteger(record.publicDc))
    && record.participants.every(participant => isParticipant(participant)
      && Array.isArray((participant as Partial<RequestParticipant>).recipients))) {
    return record as RequestRecord;
  }
  if (record.kind === 'delivery' && typeof record.requestId === 'string' && isParticipant(record.participant)) {
    return record as DeliveryRecord;
  }
  return undefined;
}

function readResult(
  messages: readonly NativeMessage[],
  requestId: string,
  roll: RequestedRoll,
  participant: Participant,
  recipients: readonly string[],
): NativeMessage | undefined {
  return messages.find(message => {
    if (!message.author || (!message.author.isGM && !recipients.includes(message.author.id))) return false;
    if (message.roll?.type !== roll.type || message.roll.key !== roll.key
      || message.roll.participantId !== participant.id) return false;
    if (!message.record || typeof message.record !== 'object') return false;
    const result = message.record as Partial<ResultRecord>;
    return result.kind === 'result' && result.requestId === requestId && result.participantId === participant.id;
  });
}
