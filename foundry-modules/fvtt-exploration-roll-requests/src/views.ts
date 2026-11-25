import { DEXTERITY_SAVE } from './controller.ts';
import type { ChallengeOutcome, Participant, RequestController, RequestedRoll, RequestProgress } from './controller.ts';

interface ViewPlatform {
  isGM(): boolean;
  format(key: string, data?: Record<string, string | number>): string;
  rollLabel(roll: RequestedRoll): string;
  warn(key: string): void;
}

export class RequestViews {
  private panel?: HTMLElement;
  private confirmation?: HTMLElement;
  private progress?: HTMLElement;
  private playerTray?: HTMLElement;

  constructor(
    private readonly document: Document,
    private readonly controller: RequestController,
    private readonly platform: ViewPlatform,
  ) {}

  renderTokenHud(html: HTMLElement, selection: () => readonly Participant[]): void {
    html.querySelector('.err-hud-button')?.remove();
    if (!this.platform.isGM()) return;
    const count = selection().length;
    if (!count) return;
    const button = this.button(this.platform.format('RequestCount', { count }), 'control-icon err-hud-button', () => {
      const confirmed = selection();
      if (confirmed.length) this.showConfirmation(confirmed);
    });
    html.querySelector('.col.right')?.append(button);
  }

  showGm(): void {
    if (!this.platform.isGM()) return;
    if (!this.panel) {
      this.panel = this.element('section', 'err-gm-panel');
      const title = this.platform.format('Title');
      this.panel.setAttribute('aria-label', title);
      const header = this.element('header', 'err-gm-header');
      const close = this.button(this.platform.format('Close'), 'err-close', () => { this.panel!.hidden = true; });
      header.append(this.element('h2', '', title), close);
      this.confirmation = this.element('div', 'err-confirmation');
      this.progress = this.element('div', 'err-progress');
      this.panel.append(header, this.confirmation, this.progress);
      this.document.body.append(this.panel);
    }
    this.panel.hidden = false;
    this.refresh();
  }

  renderChatMessage(html: HTMLElement, messageId: string): void {
    const content = html.querySelector<HTMLElement>('.message-content');
    if (!content) return;
    html.dataset.errRequestMessage = messageId;
    this.renderChatContent(html, content, messageId);
  }

  renderResultMessage(html: HTMLElement, messageId: string): void {
    const content = html.querySelector<HTMLElement>('.message-content');
    if (!content) return;
    html.dataset.errResultMessage = messageId;
    this.renderResultChallenge(content, messageId);
  }

  refresh(): void {
    if (this.platform.isGM()) {
      this.playerTray?.remove();
      this.playerTray = undefined;
      if (this.panel && !this.panel.hidden && this.progress) {
        const requests = this.controller.listRequests();
        this.progress.replaceChildren(...(requests.length
          ? requests.map(request => this.renderProgress(request, true))
          : [this.element('p', '', this.platform.format('NoRequests'))]));
      }
    } else {
      if (this.panel) this.panel.hidden = true;
      this.renderPlayerTray();
    }
    for (const html of this.document.querySelectorAll<HTMLElement>('[data-err-request-message]')) {
      const id = html.dataset.errRequestMessage;
      const content = html.querySelector<HTMLElement>('.message-content');
      if (id && content) this.renderChatContent(html, content, id);
    }
    for (const html of this.document.querySelectorAll<HTMLElement>('[data-err-result-message]')) {
      const id = html.dataset.errResultMessage;
      const content = html.querySelector<HTMLElement>('.message-content');
      if (id && content) this.renderResultChallenge(content, id);
    }
  }

  private showConfirmation(selection: readonly Participant[]): void {
    this.showGm();
    const confirmation = this.confirmation!;
    const ids = selection.map(participant => participant.id);
    const roster = this.element('ul', 'err-confirm-list');
    roster.append(...selection.map(participant => this.element('li', '', participant.name)));
    const dcLabel = this.element('label', 'err-dc-label', this.platform.format('OptionalDC'));
    const dcInput = this.element('input', 'err-dc-input');
    dcInput.type = 'number';
    dcInput.step = '1';
    dcLabel.append(dcInput);
    const send = this.button(this.platform.format('Send'), 'err-send', async () => {
      if (!dcInput.checkValidity()) {
        dcInput.reportValidity();
        return;
      }
      const dc = dcInput.valueAsNumber;
      if (dcInput.value && !Number.isSafeInteger(dc)) {
        this.platform.warn('InvalidDC');
        return;
      }
      send.disabled = true;
      try {
        const id = await this.controller.createRequest(ids, DEXTERITY_SAVE, dcInput.value ? { dc } : {});
        if (!id) {
          this.platform.warn('SelectionUnavailable');
          return;
        }
        if (confirmation.contains(send)) confirmation.replaceChildren();
        this.refresh();
      } catch (error) {
        this.report(error, 'SendError');
      } finally {
        send.disabled = false;
      }
    });
    const cancel = this.button(this.platform.format('Cancel'), 'err-cancel', () => confirmation.replaceChildren());
    const actions = this.element('div', 'err-actions');
    actions.append(send, cancel);
    confirmation.replaceChildren(
      this.element('h3', '', this.platform.rollLabel(DEXTERITY_SAVE)), roster, dcLabel, actions,
    );
  }

  private renderPlayerTray(): void {
    const pending = this.controller.listPending()[0];
    if (!pending) {
      this.playerTray?.remove();
      this.playerTray = undefined;
      return;
    }
    if (!this.playerTray?.isConnected) {
      this.playerTray = this.element('aside', 'err-player-tray');
      this.playerTray.setAttribute('aria-label', this.platform.format('Title'));
      (this.document.getElementById('ui-bottom') ?? this.document.body).prepend(this.playerTray);
    }
    const { requestId, roll, participant, dc } = pending;
    const card = this.button(this.platform.rollLabel(roll), 'err-player-card', event =>
      this.openRoll(requestId, participant.id, event));
    card.append(this.element('small', '', participant.name));
    if (dc !== undefined) card.append(this.element('small', 'err-challenge-dc', this.platform.format('ChallengeDC', { dc })));
    this.playerTray.replaceChildren(card);
  }

  private renderChatContent(html: HTMLElement, content: HTMLElement, messageId: string): void {
    const view = this.controller.chatProgress(messageId);
    html.classList.toggle('err-chat-suppressed', !view);
    if (!view) return;
    const isGM = this.platform.isGM();
    content.replaceChildren(this.renderProgress(view, isGM));
    if (isGM) {
      content.append(this.button(this.platform.format('OpenProgress'), 'err-open-progress', () => this.showGm()));
    }
  }

  private renderResultChallenge(content: HTMLElement, messageId: string): void {
    content.querySelector('.err-native-challenge')?.remove();
    const challenge = this.controller.chatRollChallenge(messageId);
    if (!challenge) return;
    const indicator = this.element('div', 'err-native-challenge');
    indicator.append(this.challengeDc(challenge.dc), this.outcomeLabel(challenge.outcome));
    content.append(indicator);
  }

  private renderProgress(request: RequestProgress, isGM: boolean): HTMLElement {
    const section = this.element('section', 'err-request-progress');
    const header = this.element('header', 'err-request-header');
    header.append(this.element('strong', '', this.platform.rollLabel(request.roll)));
    if (request.dc !== undefined) header.append(this.challengeDc(request.dc));
    if (isGM) {
      header.append(this.element('span', 'err-count', this.platform.format('ProgressCount', {
        completed: request.participants.filter(participant => participant.completed).length,
        total: request.participants.length,
      })));
    }
    const roster = this.element('ul', 'err-roster');
    for (const participant of request.participants) {
      const row = this.element('li', 'err-participant');
      row.append(this.element('span', 'err-participant-name', participant.name));
      if (participant.completed) {
        row.append(this.element('span', 'err-roll-result', participant.total === null
          ? this.platform.format('Completed')
          : this.platform.format('CompletedTotal', { total: participant.total })));
        if (participant.outcome) row.append(this.outcomeLabel(participant.outcome));
      } else {
        if (isGM) row.append(this.element('span', 'err-pending', this.platform.format('Pending')));
        const button = this.button(this.platform.format(isGM ? 'Substitute' : 'Roll'), 'err-roll',
          event => this.openRoll(request.id, participant.id, event));
        row.append(button);
      }
      roster.append(row);
    }
    section.append(header, roster);
    return section;
  }

  private challengeDc(dc: number): HTMLElement {
    return this.element('span', 'err-challenge-dc', this.platform.format('ChallengeDC', { dc }));
  }

  private outcomeLabel(outcome: ChallengeOutcome): HTMLElement {
    return this.element('span', 'err-outcome', this.platform.format(outcome === 'success' ? 'Succeeded' : 'Failed'));
  }

  private async openRoll(requestId: string, participantId: string, event: Event): Promise<void> {
    try {
      await this.controller.offerRoll(requestId, participantId, event);
    } catch (error) {
      this.report(error, 'RollError');
    }
  }

  private report(error: unknown, key: string): void {
    console.error('fvtt-exploration-roll-requests', error);
    this.platform.warn(key);
  }

  private button(label: string, className: string, action: (event: MouseEvent) => void | Promise<void>): HTMLButtonElement {
    const button = this.element('button', className, label);
    button.type = 'button';
    button.addEventListener('click', event => { void action(event); });
    return button;
  }

  private element<K extends keyof HTMLElementTagNameMap>(
    tag: K, className: string, text?: string,
  ): HTMLElementTagNameMap[K] {
    const element = this.document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
}
