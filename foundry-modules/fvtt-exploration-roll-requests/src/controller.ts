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
  type: 'save';
  key: 'dex';
}

interface RequestParticipant extends Participant {
  recipients: readonly string[];
}

export interface RequestRecord {
  kind: 'request';
  roll: RequestedRoll;
  participants: readonly RequestParticipant[];
}

export interface DeliveryRecord {
  kind: 'delivery';
  requestId: string;
  roll: RequestedRoll;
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
  recipients: readonly string[];
  record: unknown;
  roll?: {
    type: string;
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
  publish(entries: readonly PublishEntry[]): Promise<void>;
  rollNative(target: RollTarget, roll: RequestedRoll, result: ResultRecord, event?: Event): Promise<void>;
}

export interface PendingRoll {
  requestId: string;
  roll: RequestedRoll;
  participant: Participant;
}

export interface RequestProgress {
  id: string;
  roll: RequestedRoll;
  participants: ReadonlyArray<Participant & { completed: boolean; total: number | null }>;
}

export const DEXTERITY_SAVE: RequestedRoll = { type: 'save', key: 'dex' };

export class RequestController {
  private readonly opening = new Set<string>();

  constructor(private readonly platform: RequestPlatform) {}

  async createRequest(
    selection: readonly string[],
    roll: RequestedRoll = DEXTERITY_SAVE,
  ): Promise<string | null> {
    const user = this.platform.user();
    if (!user.isGM || !selection.length || !isRequestedRoll(roll)) return null;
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
    const entries: PublishEntry[] = [{
      id: requestId,
      record: { kind: 'request', roll, participants },
      recipients: users.filter(user => user.isGM).map(user => user.id),
    }];
    for (const { recipients, ...participant } of participants) {
      if (!recipients.length) continue;
      entries.push({ record: { kind: 'delivery', requestId, roll, participant }, recipients });
    }
    await this.platform.publish(entries);
    return requestId;
  }

  listRequests(): RequestProgress[] {
    if (!this.platform.user().isGM) return [];
    const messages = [...this.platform.messages()];
    return messages.flatMap(message => {
      const record = readRecord(message);
      return record?.kind === 'request' ? [this.gmProgress(message.id, record, messages)] : [];
    }).reverse();
  }

  listPending(): PendingRoll[] {
    const user = this.platform.user();
    if (user.isGM) return [];
    const messages = [...this.platform.messages()];
    return messages.flatMap(message => {
      const record = this.playerDelivery(message, user);
      if (!record || readResult(messages, record.requestId, record.roll, record.participant, message.recipients)) return [];
      const { requestId, roll, participant } = record;
      return [{ requestId, roll, participant }];
    });
  }

  chatProgress(messageId: string): RequestProgress | null {
    const messages = [...this.platform.messages()];
    const message = messages.find(entry => entry.id === messageId);
    if (!message) return null;
    const user = this.platform.user();
    if (user.isGM) {
      const record = readRecord(message);
      return record?.kind === 'request' ? this.gmProgress(message.id, record, messages) : null;
    }
    const record = this.playerDelivery(message, user);
    if (!record) return null;
    const { requestId, roll, participant } = record;
    const completed = Boolean(readResult(messages, requestId, roll, participant, message.recipients));
    return { id: requestId, roll, participants: [{ ...participant, completed, total: null }] };
  }

  async offerRoll(requestId: string, participantId: string, event?: Event): Promise<boolean> {
    const user = this.platform.user();
    const messages = [...this.platform.messages()];
    const context = this.rollContext(messages, user, requestId, participantId);
    if (!context) return false;
    const { participant, roll, recipients } = context;
    if (readResult(messages, requestId, roll, participant, recipients)) return false;
    const target = this.resolveTarget(participant);
    if (!target || (!user.isGM && !target.ownedBy(user))) return false;
    const key = `${requestId}:${participantId}`;
    if (this.opening.has(key)) return false;
    this.opening.add(key);
    try {
      await this.platform.rollNative(target, roll, { kind: 'result', requestId, participantId }, event);
      return true;
    } finally {
      this.opening.delete(key);
    }
  }

  private gmProgress(id: string, record: RequestRecord, messages: readonly NativeMessage[]): RequestProgress {
    return {
      id,
      roll: record.roll,
      participants: record.participants.map(({ recipients, ...participant }) => {
        const result = readResult(messages, id, record.roll, participant, recipients);
        const total = result?.contentVisible ? result.roll?.readTotal() ?? null : null;
        return { ...participant, completed: Boolean(result), total };
      }),
    };
  }

  private rollContext(messages: readonly NativeMessage[], user: RequestUser, requestId: string, participantId: string) {
    if (user.isGM) {
      const message = messages.find(entry => entry.id === requestId);
      const record = message && readRecord(message);
      if (record?.kind !== 'request') return undefined;
      const participant = record.participants.find(entry => entry.id === participantId);
      if (participant) return { participant, roll: record.roll, recipients: participant.recipients };
      return undefined;
    }
    for (const message of messages) {
      const record = this.playerDelivery(message, user);
      if (record?.requestId === requestId && record.participant.id === participantId) {
        return { participant: record.participant, roll: record.roll, recipients: message.recipients };
      }
    }
    return undefined;
  }

  private playerDelivery(message: NativeMessage, user: RequestUser): DeliveryRecord | undefined {
    const record = readRecord(message);
    if (record?.kind !== 'delivery' || !message.recipients.includes(user.id)) return undefined;
    const target = this.resolveTarget(record.participant);
    if (target && !target.gmOnly && target.ownedBy(user)) return record;
    return undefined;
  }

  private resolveTarget(participant: Participant): RollTarget | undefined {
    const target = this.platform.target(participant.id);
    return target?.participant.actorUuid === participant.actorUuid ? target : undefined;
  }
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
  return roll.type === 'save' && roll.key === 'dex';
}

function readRecord(message: NativeMessage): RequestRecord | DeliveryRecord | undefined {
  if (!message.author?.isGM || !message.contentVisible || !message.record || typeof message.record !== 'object') {
    return undefined;
  }
  const record = message.record as { kind?: string; roll?: unknown; participants?: unknown; participant?: unknown; requestId?: unknown };
  if (!isRequestedRoll(record.roll)) return undefined;
  if (record.kind === 'request' && Array.isArray(record.participants)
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
