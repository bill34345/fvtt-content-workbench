import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { RequestViews } from '../src/views.ts';
import { RequestController } from '../src/controller.ts';
import type { NativeMessage, PublishEntry, RequestPlatform, RequestUser, RequestedRoll, ResultRecord, RollTarget } from '../src/controller.ts';

const gm: RequestUser = { id: 'gm', isGM: true };
const alice: RequestUser = { id: 'alice', isGM: false };
const bob: RequestUser = { id: 'bob', isGM: false };
const spectator: RequestUser = { id: 'spectator', isGM: false };

const lina = { id: 'Scene.bridge.Token.lina', actorUuid: 'Actor.lina', name: 'Lina' };
const ari = { id: 'Scene.bridge.Token.ari', actorUuid: 'Actor.ari', name: 'Ari' };
const guide = { id: 'Scene.bridge.Token.guide', actorUuid: 'Scene.bridge.Token.guide.Actor.guide', name: 'Guide' };

class Table implements RequestPlatform {
  currentUser = gm;
  readonly users = () => [gm, alice, bob, spectator];
  readonly chat: NativeMessage[] = [];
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
  }));
  id = () => 'request-1';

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

test('the GM confirms the HUD selection, and the player can open one native roll from map or chat', async () => {
  const table = new Table();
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
    rollLabel: () => 'Dexterity Saving Throw',
    warn: () => {},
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
});
