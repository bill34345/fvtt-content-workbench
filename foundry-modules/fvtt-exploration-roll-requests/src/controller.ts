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

export type RequestRollMode = 'public' | 'gm' | 'blind';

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
  status?: 'ended' | 'dismissed';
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
  defaultRollIsBlind(): boolean;
  shareChallenge(roll: RequestedRoll, options: RequestOptions): boolean;
  publish(entries: readonly PublishEntry[]): Promise<void>;
  updateRequest(id: string, record: RequestRecord): Promise<void>;
  rollNative(target: RollTarget, roll: RequestedRoll, result: ResultRecord, event?: Event, rollMode?: RequestRollMode,
    withoutDialog?: boolean): Promise<void>;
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
  status?: RequestRecord['status'];
}

export const DEXTERITY_SAVE: RequestedRoll = { type: 'save', key: 'dex' };

export class RequestController {
  private readonly opening = new Set<string>();
  private readonly editing = new Set<string>();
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
    const participants = this.resolveParticipants(new Set(selection), users);
    if (!participants) return null;
    const requestId = this.platform.id();
    const publicDc = dc !== undefined && rollMode !== 'blind' && this.platform.shareChallenge(roll, options) ? dc : undefined;
    if (dc !== undefined && publicDc === undefined) this.privateDcs.set(requestId, dc);
    await this.platform.publish([{
      id: requestId,
      record: { kind: 'request', ...summary, participants, ...(publicDc === undefined ? {} : { publicDc }) },
      recipients: users.filter(user => user.isGM).map(user => user.id),
    }, ...deliveryEntries(requestId, summary, participants)]);
    return requestId;
  }

  async addParticipants(requestId: string, selection: readonly string[]): Promise<boolean> {
    return this.changeRequest(requestId, async (request, messages) => {
      if (request.status) return undefined;
      const existing = new Set(request.participants.map(participant => participant.id));
      const ids = new Set(selection.filter(id => !existing.has(id)));
      const added = this.resolveParticipants(ids, [...this.platform.users()])?.filter(candidate =>
        !request.participants.some(current => sameRosterParticipant(current, candidate)));
      if (!added?.length) return undefined;
      const deliveries = deliveryEntries(requestId, request, added).filter(({ record, recipients }) =>
        !messages.some(message => {
          const previous = readRecord(message);
          return previous?.kind === 'delivery' && previous.requestId === requestId
            && sameParticipant(previous.participant, record.participant) && sameRecipients(message.recipients, recipients);
        }));
      // A delivery becomes actionable only after the request roster includes it. A retry can reuse it.
      if (deliveries.length) await this.platform.publish(deliveries);
      return { ...request, participants: [...request.participants, ...added] };
    });
  }

  async removeParticipant(requestId: string, participantId: string): Promise<boolean> {
    return this.changeRequest(requestId, request => {
      if (request.status) return undefined;
      const participants = request.participants.filter(participant => participant.id !== participantId);
      return participants.length === request.participants.length ? undefined : { ...request, participants };
    });
  }

  async endRequest(requestId: string): Promise<boolean> {
    return this.changeRequest(requestId, (request, messages) => {
      if (request.status || !hasPending(requestId, request, messages)) return undefined;
      return { ...request, status: 'ended' };
    });
  }

  async dismissRequest(requestId: string): Promise<boolean> {
    return this.changeRequest(requestId, (request, messages) => {
      if (!request.status && hasPending(requestId, request, messages)) return undefined;
      return { ...request, status: 'dismissed' };
    });
  }

  listRequests(): RequestProgress[] {
    if (!this.platform.user().isGM) return [];
    const messages = [...this.platform.messages()];
    return messages.flatMap(message => {
      const record = readRecord(message);
      return message.contentVisible && record?.kind === 'request' && record.status !== 'dismissed'
        ? [this.gmProgress(message, record, messages)] : [];
    }).reverse();
  }

  listPending(): PendingRoll[] {
    const user = this.platform.user();
    if (user.isGM) return [];
    const messages = [...this.platform.messages()];
    return messages.flatMap(message => {
      const record = this.playerDelivery(message, user);
      if (!record || !this.isActiveDelivery(messages, record, message.recipients)
        || readResult(messages, record.requestId, record.roll, record.participant, message.recipients)) return [];
      const { requestId, roll, note, participant } = record;
      const dc = this.requestDc(messages.find(entry => entry.id === requestId), true);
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
    if (!result && !this.isActiveDelivery(messages, record, message.recipients)) return null;
    const request = messages.find(entry => entry.id === requestId);
    const dc = result?.contentVisible === false ? undefined : this.requestDc(request, !result);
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

  async offerRoll(requestId: string, participantId: string, event?: Event, withoutDialog = false): Promise<boolean> {
    if (withoutDialog && !this.platform.user().isGM) return false;
    const context = this.pendingNativeRoll(requestId, participantId);
    if (!context) return false;
    const { target, roll, rollMode } = context;
    const key = `${requestId}:${participantId}`;
    if (this.opening.has(key)) return false;
    this.opening.add(key);
    try {
      await this.platform.rollNative(target, roll, { kind: 'result', requestId, participantId }, event, rollMode, withoutDialog);
      return true;
    } finally {
      this.opening.delete(key);
    }
  }

  isRollPending(requestId: string, participantId: string): boolean {
    return this.pendingNativeRoll(requestId, participantId) !== undefined;
  }

  private pendingNativeRoll(requestId: string, participantId: string) {
    const user = this.platform.user();
    const messages = [...this.platform.messages()];
    const context = this.rollContext(messages, user, requestId, participantId);
    if (!context) return undefined;
    const { participant, roll, recipients, rollMode } = context;
    if (readResult(messages, requestId, roll, participant, recipients)) return undefined;
    const target = this.resolveTarget(participant);
    if (!target || (!user.isGM && !target.ownedBy(user))) return undefined;
    return { target, roll, rollMode };
  }

  private gmProgress(message: NativeMessage, record: RequestRecord, messages: readonly NativeMessage[]): RequestProgress {
    const { id } = message;
    const dc = this.requestDc(message);
    return {
      id,
      roll: record.roll,
      ...(record.note ? { note: record.note } : {}),
      ...(record.status ? { status: record.status } : {}),
      ...(dc === undefined ? {} : { dc }),
      participants: record.participants.map(({ recipients, ...participant }) => {
        const result = readResult(messages, id, record.roll, participant, recipients);
        return participantProgress(participant, result, dc);
      }),
    };
  }

  private requestDc(message?: NativeMessage, pending = false): number | undefined {
    if (!message) return undefined;
    const record = readRecord(message);
    if (record?.kind !== 'request') return undefined;
    if (this.platform.user().isGM) return this.privateDcs.get(message.id) ?? record.publicDc;
    if (pending && !record.rollMode && this.platform.defaultRollIsBlind()) return undefined;
    // Native challenge visibility follows the GM's request, not the player's response.
    return message.challengeVisible ? record.publicDc : undefined;
  }

  private rollContext(messages: readonly NativeMessage[], user: RequestUser, requestId: string, participantId: string) {
    if (user.isGM) {
      const message = messages.find(entry => entry.id === requestId);
      if (!message?.contentVisible) return undefined;
      const record = readRecord(message);
      if (record?.kind !== 'request' || record.status) return undefined;
      const participant = record.participants.find(entry => entry.id === participantId);
      if (participant) return { participant, roll: record.roll, recipients: participant.recipients, rollMode: record.rollMode };
      return undefined;
    }
    for (const message of messages) {
      const record = this.playerDelivery(message, user);
      if (record?.requestId === requestId && record.participant.id === participantId
        && this.isActiveDelivery(messages, record, message.recipients)) {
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

  private resolveParticipants(ids: Iterable<string>, users: readonly RequestUser[]): RequestParticipant[] | undefined {
    const participants = [];
    for (const id of ids) {
      const target = this.platform.target(id);
      if (!target) return undefined;
      participants.push({
        ...target.participant,
        recipients: target.gmOnly ? [] : users.filter(user => !user.isGM && target.ownedBy(user)).map(user => user.id),
      });
    }
    return preferSelectedTokens(participants);
  }

  private isActiveDelivery(messages: readonly NativeMessage[], delivery: DeliveryRecord, recipients: readonly string[]): boolean {
    const message = messages.find(entry => entry.id === delivery.requestId);
    const record = message && readRecord(message);
    return record?.kind === 'request' && !record.status && record.participants.some(participant =>
      sameParticipant(participant, delivery.participant) && sameRecipients(participant.recipients, recipients));
  }

  private async changeRequest(
    requestId: string,
    change: (record: RequestRecord, messages: readonly NativeMessage[]) =>
      RequestRecord | undefined | Promise<RequestRecord | undefined>,
  ): Promise<boolean> {
    if (!this.platform.user().isGM || this.editing.has(requestId)) return false;
    const messages = [...this.platform.messages()];
    const message = messages.find(entry => entry.id === requestId);
    if (!message?.contentVisible) return false;
    const record = readRecord(message);
    if (record?.kind !== 'request' || record.status === 'dismissed') return false;
    this.editing.add(requestId);
    try {
      const changed = await change(record, messages);
      if (!changed) return false;
      await this.platform.updateRequest(requestId, changed);
      return true;
    } finally {
      this.editing.delete(requestId);
    }
  }
}

function deliveryEntries(
  requestId: string,
  { roll, note, rollMode }: Pick<RequestRecord, 'roll' | 'note' | 'rollMode'>,
  participants: readonly RequestParticipant[],
): (PublishEntry & { record: DeliveryRecord })[] {
  return participants.flatMap(({ recipients, ...participant }) => recipients.length ? [{
    record: { kind: 'delivery', requestId, roll, ...(note ? { note } : {}), ...(rollMode ? { rollMode } : {}), participant },
    recipients,
  }] : []);
}

function sameParticipant(a: Participant, b: Participant): boolean {
  return a.id === b.id && a.actorUuid === b.actorUuid;
}

function sameRosterParticipant(a: Participant, b: Participant): boolean {
  // A roster Actor aliases its linked Token. Two explicitly selected Tokens keep their own identities.
  return a.actorUuid === b.actorUuid && (a.id === a.actorUuid || b.id === b.actorUuid);
}

export function preferSelectedTokens<T extends Participant>(participants: readonly T[]): T[] {
  const tokenActors = new Set(participants.filter(({ id, actorUuid }) => id !== actorUuid).map(({ actorUuid }) => actorUuid));
  return participants.filter(({ id, actorUuid }) => id !== actorUuid || !tokenActors.has(actorUuid));
}

function sameRecipients(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every(id => b.includes(id));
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
  return value === undefined || value === 'public' || value === 'gm' || value === 'blind';
}

function readRecord(message: NativeMessage): RequestRecord | DeliveryRecord | undefined {
  if (!message.author?.isGM || !message.record || typeof message.record !== 'object') {
    return undefined;
  }
  const record = message.record as {
    kind?: unknown; roll?: unknown; note?: unknown; participants?: unknown; participant?: unknown;
    requestId?: unknown; publicDc?: unknown; rollMode?: unknown; status?: unknown;
  };
  if (!isRequestedRoll(record.roll) || !isRequestRollMode(record.rollMode)
    || (record.note !== undefined && typeof record.note !== 'string')) return undefined;
  if (record.kind === 'request' && Array.isArray(record.participants)
    && (record.status === undefined || record.status === 'ended' || record.status === 'dismissed')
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

function hasPending(requestId: string, request: RequestRecord, messages: readonly NativeMessage[]): boolean {
  return request.participants.some(participant => !readResult(messages, requestId, request.roll, participant, participant.recipients));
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
