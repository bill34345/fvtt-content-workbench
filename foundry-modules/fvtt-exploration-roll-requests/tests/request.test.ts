import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { RequestViews } from '../src/views.ts';
import { RequestController } from '../src/controller.ts';
import type { NativeMessage, PublishEntry, RequestPlatform, RequestRecord, RequestUser, RequestedRoll, ResultRecord, RollTarget } from '../src/controller.ts';

const gm: RequestUser = { id: 'gm', isGM: true };
const alice: RequestUser = { id: 'alice', isGM: false };
const bob: RequestUser = { id: 'bob', isGM: false };
const spectator: RequestUser = { id: 'spectator', isGM: false };

const lina = { id: 'Scene.bridge.Token.lina', actorUuid: 'Actor.lina', name: 'Lina' };
const ari = { id: 'Scene.bridge.Token.ari', actorUuid: 'Actor.ari', name: 'Ari' };
const guide = { id: 'Scene.bridge.Token.guide', actorUuid: 'Scene.bridge.Token.guide.Actor.guide', name: 'Guide' };

class Table implements RequestPlatform {
  currentUser = gm;
  challengeMode: 'all' | 'player' | 'none' = 'none';
  readonly users = () => [gm, alice, bob, spectator];
  readonly chat: NativeMessage[] = [];
  rejectNextUpdate = false;
  readonly targets = new Map([
    [lina.id, this.makeTarget(lina, alice)],
    [ari.id, this.makeTarget(ari, bob)],
    [guide.id, this.makeTarget(guide, alice, true)],
  ]);

  user = () => this.currentUser;
  target = (id: string) => this.targets.get(id);
  messages = () => this.chat.map(message => ({
    ...message,
    contentVisible: !message.recipients.length || message.author?.id === this.currentUser.id || message.recipients.includes(this.currentUser.id),
    challengeVisible: this.currentUser.isGM || message.author?.id === this.currentUser.id
      || this.challengeMode === 'all' || (this.challengeMode === 'player' && !message.author?.isGM),
  }));
  shareChallenge = () => this.challengeMode === 'all';
  defaultRollIsBlind = () => false;
  supportsRoll = () => true;
  nextRequestId = 'request-1';
  id = () => this.nextRequestId;

  async publish(entries: readonly PublishEntry[]) {
    for (const entry of entries) {
      this.chat.push({
        id: entry.id ?? `delivery-${this.chat.length}`,
        author: this.currentUser,
        record: entry.record,
        recipients: entry.recipients,
        contentVisible: true,
      });
    }
  }

  async updateRequest(id: string, record: RequestRecord) {
    if (this.rejectNextUpdate) {
      this.rejectNextUpdate = false;
      throw new Error('Request update failed');
    }
    this.chat.find(message => message.id === id)!.record = record;
  }

  makeTarget(participant: RollTarget['participant'], owner?: RequestUser, gmOnly = false): RollTarget {
    return { participant, gmOnly, ownedBy: user => user === owner };
  }

  nextTotal: number | null = null;
  readonly dialogs: { participant: RollTarget['participant']; roll: RequestedRoll; event?: Event }[] = [];

  async rollNative(target: RollTarget, roll: RequestedRoll, result: ResultRecord, event?: Event) {
    this.dialogs.push({ participant: target.participant, roll, event });
    const total = this.nextTotal;
    this.nextTotal = null;
    if (total !== null) this.recordRoll(target.participant, total, result);
  }

  recordRoll(participant: RollTarget['participant'], total: number, result?: ResultRecord) {
    this.chat.push({
      id: `roll-${this.chat.length}`,
      author: this.currentUser,
      recipients: [],
      contentVisible: true,
      record: result ?? { kind: 'result', requestId: this.id(), participantId: participant.id },
      roll: { type: 'save', key: 'dex', participantId: participant.id, readTotal: () => total },
    });
  }
}

test('GM sends the confirmed bridge selection and only the assigned owners have a pending card', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  expect(await controller.createRequest([lina.id, ari.id, guide.id])).toBe('request-1');

  expect(controller.listRequests()).toMatchObject([{
    id: 'request-1',
    participants: [
      { name: 'Lina', completed: false },
      { name: 'Ari', completed: false },
      { name: 'Guide', completed: false },
    ],
  }]);

  table.currentUser = alice;
  expect(controller.listRequests()).toEqual([]);
  expect(controller.chatProgress('request-1')).toBeNull();
  expect(controller.listPending()).toMatchObject([{ requestId: 'request-1', participant: lina }]);

  table.currentUser = bob;
  expect(controller.listPending()).toMatchObject([{ requestId: 'request-1', participant: ari }]);

  table.currentUser = spectator;
  expect(controller.listPending()).toEqual([]);
  expect(await controller.createRequest([lina.id])).toBeNull();
});

test('dismissal stays pending, native results count once, and GM rolls for the guide', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const requestId = (await controller.createRequest([lina.id, ari.id, guide.id]))!;
  const event = new Event('click');

  table.currentUser = alice;
  expect(await controller.offerRoll(requestId, ari.id, event)).toBe(false);
  await controller.offerRoll(requestId, lina.id, event);
  expect(table.dialogs).toEqual([{ participant: lina, roll: { type: 'save', key: 'dex' }, event }]);
  expect(controller.listPending()).toHaveLength(1);

  table.nextTotal = 17;
  await controller.offerRoll(requestId, lina.id, event);
  expect(await controller.offerRoll(requestId, lina.id, event)).toBe(false);
  expect(controller.listPending()).toEqual([]);

  // A second native result cannot replace the result already counted for the same participant.
  table.recordRoll(lina, 3);
  table.currentUser = bob;
  table.nextTotal = 5;
  await controller.offerRoll(requestId, ari.id, event);

  table.currentUser = gm;
  table.nextTotal = 12;
  await controller.offerRoll(requestId, guide.id, event);
  expect(controller.listRequests()[0]?.participants).toEqual([
    { ...lina, completed: true, total: 17 },
    { ...ari, completed: true, total: 5 },
    { ...guide, completed: true, total: 12 },
  ]);
});

test('GM adds an overlooked character to the same request after a roll without changing another request', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const bridge = (await controller.createRequest([lina.id, guide.id], undefined, { dc: 13, note: 'Bridge' }))!;
  table.nextRequestId = 'request-2';
  const door = (await controller.createRequest([ari.id], undefined, { note: 'Side door' }))!;
  table.currentUser = alice;
  table.nextTotal = 17;
  await controller.offerRoll(bridge, lina.id);
  expect(await controller.addParticipants(bridge, [ari.id])).toBe(false);
  table.currentUser = gm;
  expect(await controller.addParticipants(bridge, [lina.id, ari.id, ari.id])).toBe(true);

  expect(controller.listRequests()).toMatchObject([
    { id: door, participants: [{ name: 'Ari', completed: false }] },
    { id: bridge, dc: 13, participants: [
      { name: 'Lina', total: 17, outcome: 'success' },
      { name: 'Guide', completed: false },
      { name: 'Ari', completed: false },
    ] },
  ]);
  table.currentUser = bob;
  expect(controller.listPending()).toEqual([
    { requestId: door, roll: { type: 'save', key: 'dex' }, note: 'Side door', participant: ari },
    { requestId: bridge, roll: { type: 'save', key: 'dex' }, note: 'Bridge', participant: ari },
  ]);
});

test('retrying an interrupted add activates one player card after the roster update succeeds', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const requestId = (await controller.createRequest([guide.id]))!;
  table.rejectNextUpdate = true;
  await expect(controller.addParticipants(requestId, [ari.id])).rejects.toThrow('Request update failed');
  expect(controller.listRequests()[0]?.participants.map(({ name }) => name)).toEqual(['Guide']);
  table.currentUser = bob;
  expect(controller.listPending()).toEqual([]);
  expect(await controller.offerRoll(requestId, ari.id)).toBe(false);

  table.currentUser = gm;
  expect(await controller.addParticipants(requestId, [ari.id])).toBe(true);
  table.currentUser = bob;
  expect(controller.listPending()).toEqual([{ requestId, participant: ari, roll: { type: 'save', key: 'dex' } }]);
});

test('map and Deck additions retain the original participant when they refer to the same linked Actor', async () => {
  const directLina = { ...lina, id: lina.actorUuid };
  const otherGuide = {
    id: 'Scene.bridge.Token.other-guide',
    actorUuid: 'Scene.bridge.Token.other-guide.Actor.guide',
    name: 'Other guide',
  };
  const otherLina = { ...lina, id: 'Scene.bridge.Token.other-lina' };
  for (const [current, alias] of [[lina, directLina], [directLina, lina]] as const) {
    const table = new Table();
    table.targets.set(directLina.id, table.makeTarget(directLina, alice));
    table.targets.set(otherLina.id, table.makeTarget(otherLina, alice));
    table.targets.set(otherGuide.id, table.makeTarget(otherGuide, undefined, true));
    const controller = new RequestController(table);
    const requestId = (await controller.createRequest([current.id, guide.id]))!;
    const originalMessages = [...table.chat];
    table.currentUser = alice;
    table.nextTotal = 17;
    await controller.offerRoll(requestId, current.id);
    const result = table.chat.at(-1)!;
    table.currentUser = gm;
    expect(await controller.addParticipants(requestId, [alias.id, otherGuide.id])).toBe(true);
    expect(controller.listRequests()).toMatchObject([{
      id: requestId,
      participants: [{ id: current.id, total: 17 }, { id: guide.id }, { id: otherGuide.id }],
    }]);
    expect(table.chat).toEqual([...originalMessages, result]);
    table.currentUser = alice;
    expect(controller.listPending()).toEqual([]);
    if (current === lina) {
      table.currentUser = gm;
      expect(await controller.addParticipants(requestId, [otherLina.id])).toBe(true);
      expect(controller.listRequests()[0]!.participants.at(-1)?.id).toBe(otherLina.id);
    }
  }
});

test('adding the roster Actor and two of its linked Tokens together adds the two Tokens', async () => {
  const table = new Table();
  const directLina = { ...lina, id: lina.actorUuid };
  const otherLina = { ...lina, id: 'Scene.bridge.Token.other-lina' };
  table.targets.set(directLina.id, table.makeTarget(directLina, alice));
  table.targets.set(otherLina.id, table.makeTarget(otherLina, alice));
  const controller = new RequestController(table);
  const requestId = (await controller.createRequest([guide.id]))!;
  expect(await controller.addParticipants(requestId, [directLina.id, lina.id, otherLina.id])).toBe(true);
  expect(controller.listRequests()[0]!.participants.map(({ id }) => id)).toEqual([guide.id, lina.id, otherLina.id]);
  table.currentUser = alice;
  expect(controller.listPending().map(({ participant }) => participant.id)).toEqual([lina.id, otherLina.id]);
});

test('GM removes a rolled character from progress while their original roll stays in chat and proxy rolls still work', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const requestId = (await controller.createRequest([lina.id, ari.id]))!;
  table.currentUser = alice;
  table.nextTotal = 16;
  await controller.offerRoll(requestId, lina.id);
  const delivery = table.chat.find(message => message.recipients.includes(alice.id))!;
  const originalRoll = table.chat.at(-1)!;
  expect(await controller.removeParticipant(requestId, lina.id)).toBe(false);

  table.currentUser = gm;
  expect(await controller.removeParticipant(requestId, lina.id)).toBe(true);
  expect(await controller.offerRoll(requestId, lina.id)).toBe(false);
  expect(controller.listRequests()[0]?.participants).toEqual([{ ...ari, completed: false, total: null }]);
  table.nextTotal = 12;
  expect(await controller.offerRoll(requestId, ari.id)).toBe(true);
  expect(controller.listRequests()[0]?.participants).toEqual([{ ...ari, completed: true, total: 12 }]);

  table.currentUser = alice;
  expect(controller.chatProgress(delivery.id)?.participants).toEqual([{ ...lina, completed: true, total: 16 }]);
  expect(table.chat.find(message => message.id === originalRoll.id)).toBe(originalRoll);
});

test('a fully rolled request stays current until GM dismisses it and keeps its result history after reload', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const requestId = (await controller.createRequest([lina.id], undefined, { dc: 12 }))!;
  expect(await controller.dismissRequest(requestId)).toBe(false);
  table.currentUser = alice;
  table.nextTotal = 13;
  await controller.offerRoll(requestId, lina.id);
  expect(await controller.dismissRequest(requestId)).toBe(false);

  table.currentUser = gm;
  expect(controller.listRequests()).toMatchObject([{ id: requestId, participants: [{ completed: true, total: 13 }] }]);
  expect(await controller.dismissRequest(requestId)).toBe(true);
  expect(controller.listRequests()).toEqual([]);
  expect(await controller.addParticipants(requestId, [ari.id])).toBe(false);

  const refreshed = new RequestController(table);
  expect(refreshed.listRequests()).toEqual([]);
  expect(refreshed.chatProgress(requestId)).toMatchObject({
    id: requestId,
    participants: [{ completed: true, total: 13 }],
  });
});

test('early end withdraws only the selected request’s pending rolls and keeps its settled chat result', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const bridge = (await controller.createRequest([lina.id, ari.id]))!;
  table.nextRequestId = 'request-2';
  const door = (await controller.createRequest([ari.id]))!;
  const [linaChat, ariChat] = table.chat.filter(message => message.id.startsWith('delivery-'));
  table.currentUser = alice;
  table.nextTotal = 15;
  await controller.offerRoll(bridge, lina.id);
  expect(await controller.endRequest(bridge)).toBe(false);

  table.currentUser = gm;
  expect(await controller.endRequest(bridge)).toBe(true);
  expect(await controller.offerRoll(bridge, ari.id)).toBe(false);
  expect(controller.listRequests()).toMatchObject([
    { id: door, participants: [{ completed: false }] },
    { id: bridge, status: 'ended', participants: [{ total: 15, completed: true }, { completed: false }] },
  ]);

  table.currentUser = bob;
  expect(controller.chatProgress(ariChat!.id)).toBeNull();
  expect(await controller.offerRoll(bridge, ari.id)).toBe(false);
  expect(controller.listPending()).toMatchObject([{ requestId: door, participant: ari }]);
  expect(await controller.offerRoll(door, ari.id)).toBe(true);
  table.currentUser = gm;
  expect(await controller.dismissRequest(bridge)).toBe(true);
  expect(controller.listRequests().map(({ id }) => id)).toEqual([door]);
  table.currentUser = alice;
  expect(controller.chatProgress(linaChat!.id)?.participants).toEqual([{ ...lina, total: 15, completed: true }]);
});

test('GM classifies hidden DC results while public rolls and their request records carry no challenge data', async () => {
  const table = new Table();
  const controller = new RequestController(table);
  const id = (await controller.createRequest([lina.id, ari.id], undefined, { dc: 13 }))!;

  table.currentUser = alice;
  table.nextTotal = 13;
  await controller.offerRoll(id, lina.id);
  table.currentUser = bob;
  table.nextTotal = 12;
  await controller.offerRoll(id, ari.id);

  const delivery = table.chat.find(message => message.recipients.includes(bob.id))!;
  expect(controller.chatProgress(delivery.id)).toEqual({
    id, roll: { type: 'save', key: 'dex' },
    participants: [{ ...ari, completed: true, total: 12 }],
  });
  const messages = table.messages();
  expect(messages.filter(message => message.roll).map(message => message.roll!.readTotal())).toEqual([13, 12]);
  expect(messages.map(message => message.record)).toEqual([
    { kind: 'request', roll: { type: 'save', key: 'dex' }, participants: [
      { ...lina, recipients: [alice.id] },
      { ...ari, recipients: [bob.id] },
    ] },
    { kind: 'delivery', requestId: id, roll: { type: 'save', key: 'dex' }, participant: lina },
    { kind: 'delivery', requestId: id, roll: { type: 'save', key: 'dex' }, participant: ari },
    { kind: 'result', requestId: id, participantId: lina.id },
    { kind: 'result', requestId: id, participantId: ari.id },
  ]);
  table.currentUser = gm;
  expect(controller.listRequests()[0]).toMatchObject({
    dc: 13,
    participants: [
      { total: 13, outcome: 'success' },
      { total: 12, outcome: 'failure' },
    ],
  });
});

test('GM challenge visibility controls the player map, request chat and native result', async () => {
  for (const mode of ['all', 'player', 'none'] as const) {
    const table = new Table();
    table.challengeMode = mode;
    const controller = new RequestController(table);
    const { document } = new JSDOM(
      '<div id="ui-bottom"></div><div id="token-hud"><div class="col right"></div></div>'
      + '<li id="request"><div class="message-content"></div></li>'
      + '<li id="result"><div class="message-content"><span class="dice-total">12</span></div></li>',
    ).window;
    const views = new RequestViews(document, controller, {
      isGM: () => table.currentUser.isGM,
      format: (key, data) => ({
        ChallengeDC: `DC ${data?.dc}`, Failed: 'Failed', Succeeded: 'Succeeded',
        CompletedTotal: `Rolled · ${data?.total}`,
      })[key] ?? key,
      rollChoices: () => [{ key: 'dex', label: 'Dexterity' }],
      rollLabel: () => 'Dexterity Saving Throw',
      selectedParticipants: () => [],
      warn: () => { throw new Error('Could not submit DC request'); },
    });
    views.renderTokenHud(document.querySelector<HTMLElement>('#token-hud')!, () => [lina]);
    document.querySelector<HTMLButtonElement>('.err-hud-button')!.click();
    document.querySelector<HTMLInputElement>('.err-dc-input')!.value = '13';
    document.querySelector<HTMLButtonElement>('.err-send')!.click();
    await Bun.sleep(0);
    expect(document.querySelector('.err-gm-panel')?.textContent).toContain('DC 13');

    table.currentUser = alice;
    views.refresh();
    const request = document.querySelector<HTMLElement>('#request')!;
    const delivery = table.chat.find(message => message.recipients.includes(alice.id))!;
    views.renderChatMessage(request, delivery.id);
    const card = document.querySelector('.err-player-card')!;
    expect(card.textContent?.includes('DC 13')).toBe(mode === 'all');
    expect(request.textContent?.includes('DC 13')).toBe(mode === 'all');

    table.nextTotal = 12;
    await controller.offerRoll(table.id(), lina.id);
    const native = table.chat.at(-1)!;
    const result = document.querySelector<HTMLElement>('#result')!;
    views.renderResultMessage(result, native.id);
    views.refresh();
    expect(request.textContent).toContain('Rolled · 12');
    expect(result.querySelector('.dice-total')?.textContent).toBe('12');
    expect(request.querySelector('.err-outcome')?.textContent ?? null).toBe(mode === 'all' ? 'Failed' : null);
    expect(result.querySelector('.err-outcome')?.textContent ?? null).toBe(mode === 'all' ? 'Failed' : null);
    expect(result.textContent?.includes('DC 13')).toBe(mode === 'all');

    if (mode === 'all') {
      table.challengeMode = 'none';
      views.refresh();
      expect(request.querySelector('.err-outcome')).toBeNull();
      expect(result.querySelector('.err-native-challenge')).toBeNull();

      table.challengeMode = 'all';
      table.chat[table.chat.length - 1] = {
        ...native,
        author: gm,
        recipients: [gm.id],
        roll: { ...native.roll!, readTotal: () => { throw new Error('Private total read by ordinary player'); } },
      };
      views.refresh();
      expect(request.textContent).toContain('Completed');
      expect(request.querySelector('.err-challenge-dc, .err-outcome')).toBeNull();
      expect(result.querySelector('.err-native-challenge')).toBeNull();
    }
  }
});

test('the GM confirms the HUD selection, and the player can open one native roll from map or chat', async () => {
  const table = new Table();
  const warnings: string[] = [];
  const controller = new RequestController(table);
  const { document } = new JSDOM(
    '<div id="token-hud"><div class="col right"></div></div><ul><li><div class="message-content"></div></li></ul>',
  ).window;
  const format = (key: string, data?: Record<string, string | number>) => {
    if (key === 'RequestCount') return `Request Roll · ${data?.count}`;
    if (key === 'ProgressCount') return `${data?.completed}/${data?.total}`;
    return key;
  };
  const views = new RequestViews(document, controller, {
    isGM: () => table.currentUser.isGM,
    format,
    rollChoices: () => [{ key: 'dex', label: 'Dexterity' }],
    rollLabel: () => 'Dexterity Saving Throw',
    selectedParticipants: () => [],
    warn: message => warnings.push(message),
  });
  const hud = document.querySelector<HTMLElement>('#token-hud')!;
  const playerChat = document.querySelector<HTMLElement>('li')!;
  let selection = [lina, ari, guide];
  views.renderTokenHud(hud, () => selection);

  const button = hud.querySelector('button')!;
  expect(button.textContent).toBe('Request Roll · 3');
  button.click();
  expect([...document.querySelectorAll('.err-confirm-list li')].map(row => row.textContent)).toEqual([
    'Lina', 'Ari', 'Guide',
  ]);
  selection = [ari];
  document.querySelector<HTMLButtonElement>('.err-send')!.click();
  await Bun.sleep(0);
  expect(document.querySelector('.err-count')?.textContent).toBe('0/3');
  document.querySelector<HTMLButtonElement>('.err-close')!.click();
  expect(document.querySelector<HTMLElement>('.err-gm-panel')!.hidden).toBe(true);
  const gmChat = playerChat.cloneNode(true) as HTMLElement;
  views.renderChatMessage(gmChat, 'request-1');
  gmChat.querySelector<HTMLButtonElement>('.err-open-progress')!.click();
  expect(document.querySelector<HTMLElement>('.err-gm-panel')!.hidden).toBe(false);

  table.currentUser = alice;
  views.refresh();
  const mapCard = document.querySelector<HTMLButtonElement>('.err-player-card')!;
  expect(mapCard.textContent).toContain('Dexterity Saving Throw');
  expect(mapCard.textContent).toContain('Lina');
  mapCard.click();
  await Bun.sleep(0);
  expect(table.dialogs.map(dialog => dialog.participant.name)).toEqual(['Lina']);

  table.currentUser = bob;
  const delivery = table.chat.find(message => message.recipients.includes(bob.id))!;
  views.renderChatMessage(playerChat, delivery.id);
  const actions = [...playerChat.querySelectorAll('button')];
  expect(actions).toHaveLength(1);
  expect(playerChat.textContent).toContain('Ari');
  expect(playerChat.textContent).not.toContain('Lina');
  expect(playerChat.textContent).not.toContain('Guide');
  actions[0]!.click();
  await Bun.sleep(0);
  expect(table.dialogs.map(dialog => dialog.participant.name)).toEqual(['Lina', 'Ari']);
  expect(warnings).toEqual([]);

  table.targets.set(ari.id, table.makeTarget(ari, alice));
  actions[0]!.click();
  await Bun.sleep(0);
  expect(warnings).toEqual(['RollNoLongerPending']);
  expect(playerChat.querySelector('.err-roll')).toBeNull();
  expect(table.dialogs).toHaveLength(2);
});
