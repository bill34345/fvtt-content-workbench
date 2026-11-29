import { createChoicePicker, type PickerEntry } from '../../choice-picker.ts';
import { DEXTERITY_SAVE } from './controller.ts';
import type { ChallengeOutcome, Participant, PendingRoll, RequestController, RequestedRoll, RequestProgress, RequestRollMode } from './controller.ts';

export type RollChoiceEntry = PickerEntry;
export type DeckDraftChanged = (open: boolean, focusLaunch?: boolean) => void;

export interface ViewPlatform {
  isGM(): boolean;
  format(key: string, data?: Record<string, string | number>): string;
  rollChoices(type: RequestedRoll['type']): readonly RollChoiceEntry[];
  rollLabel(roll: RequestedRoll): string;
  selectedParticipants(): readonly Participant[] | undefined;
  warn(key: string): void;
  clearNotice?(): void;
}

const ROLL_TYPES = [
  { type: 'save', label: 'SavingThrow' },
  { type: 'skill', label: 'SkillCheck' },
  { type: 'ability', label: 'AbilityCheck' },
] as const;

const ROLL_MODES = [
  { mode: undefined, label: 'DefaultRollMode' },
  { mode: 'public', label: 'PublicRollMode' },
  { mode: 'gm', label: 'PrivateRollMode' },
  { mode: 'blind', label: 'BlindRollMode' },
] as const;

const VISIBLE_PLAYER_CARDS = 3;

export class RequestViews {
  private readonly hiddenPlayerCards = new Set<string>();
  private panel?: HTMLElement;
  private confirmation?: HTMLElement;
  private progress?: HTMLElement;
  private playerTray?: HTMLElement;
  private deckDraft?: HTMLElement;
  private deckDraftRoster?: { element: HTMLUListElement; participants: readonly Participant[] };
  private deckProgressCount?: HTMLElement;
  private deckDraftChanged?: DeckDraftChanged;

  constructor(
    private readonly document: Document,
    private readonly controller: RequestController,
    private readonly platform: ViewPlatform,
    private readonly embedded = false,
    private readonly proxyWithoutDialog = false,
  ) {}

  mountGm(host: HTMLElement, deckDraftChanged?: DeckDraftChanged): void {
    if (!this.platform.isGM()) return;
    const panel = this.element('details', 'err-deck-panel');
    this.panel = panel;
    const summary = this.element('summary', '', this.platform.format(deckDraftChanged ? 'DeckProgress' : 'Title'));
    panel.append(summary);
    if (deckDraftChanged) {
      this.deckDraftChanged = deckDraftChanged;
      this.deckProgressCount = this.element('span', 'err-deck-progress-count');
      summary.append(this.deckProgressCount);
      const draft = this.element('section', 'err-deck-draft');
      this.deckDraft = draft;
      draft.hidden = true;
      const title = this.platform.format('DraftTitle');
      draft.setAttribute('aria-label', title);
      draft.append(this.element('h3', '', title));
      draft.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || draft.querySelector('.fvtt-choice-trigger[aria-expanded="true"]')) return;
        event.preventDefault();
        event.stopPropagation();
        this.closeDeckDraft(true);
      });
      this.appendGmContent(draft);
      host.append(panel, draft);
    } else {
      panel.append(this.button(this.platform.format('RequestSelected'), 'err-request-selected', () => this.launchDeckDraft()));
      this.appendGmContent();
      host.append(panel);
    }
    this.refresh();
  }

  toggleDeckDraft(): void {
    if (!this.platform.isGM() || !this.deckDraft) return;
    if (this.deckDraft.hidden) this.launchDeckDraft();
    else this.closeDeckDraft(true);
  }

  syncDeckSelection(): void {
    if (!this.platform.isGM() || !this.deckDraftRoster) return;
    const selection = this.platform.selectedParticipants();
    if (selection?.length) this.updateDeckDraftRoster(selection);
    else {
      this.closeDeckDraft();
      if (!selection) this.platform.warn('DeckSelectionUnavailable');
    }
  }

  private launchDeckDraft(): void {
    if (!this.platform.isGM()) return;
    this.platform.clearNotice?.();
    const selection = this.platform.selectedParticipants();
    if (!selection) this.platform.warn('DeckSelectionUnavailable');
    else if (selection.length) this.showConfirmation(selection);
    else this.platform.warn('SelectDeckParticipants');
  }

  private closeDeckDraft(focusLaunch = false): void {
    if (!this.deckDraft || this.deckDraft.hidden) return;
    this.deckDraft.hidden = true;
    this.deckDraftRoster = undefined;
    this.confirmation?.replaceChildren();
    this.platform.clearNotice?.();
    this.deckDraftChanged?.(false, focusLaunch);
    this.refreshGm();
  }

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
      this.panel.append(header);
      this.appendGmContent();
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
    if (this.embedded) {
      this.refreshGm();
      return;
    }
    if (this.platform.isGM()) {
      this.playerTray?.remove();
      this.playerTray = undefined;
      this.refreshGm();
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

  private appendGmContent(confirmationHost = this.panel!): void {
    this.confirmation = this.element('div', 'err-confirmation');
    this.progress = this.element('div', 'err-progress');
    confirmationHost.append(this.confirmation);
    this.panel!.append(this.progress);
  }

  private refreshGm(): void {
    if (!this.panel || !this.progress) return;
    const isGM = this.platform.isGM();
    if (this.embedded) this.panel.hidden = !isGM || this.deckDraft?.hidden === false;
    if (!isGM) {
      this.closeDeckDraft();
      return;
    }
    if (this.panel.hidden && !this.deckDraft) return;
    const requests = this.controller.listRequests();
    if (this.deckProgressCount) this.deckProgressCount.textContent = this.platform.format('DeckRounds', { count: requests.length });
    this.progress.replaceChildren(...(requests.length
      ? requests.map(request => this.renderProgress(request, true, true))
      : [this.element('p', '', this.platform.format('NoRequests'))]));
  }

  private showConfirmation(selection: readonly Participant[]): void {
    if (!this.platform.isGM()) return;
    if (!this.embedded) this.showGm();
    const confirmation = this.confirmation!;
    const roster = this.element('ul', 'err-confirm-list');
    this.renderConfirmationRoster(roster, selection);
    const keyField = this.element('div', 'err-roll-key');
    let roll: RequestedRoll = DEXTERITY_SAVE;
    const typeChoice = createChoicePicker(this.document, {
      label: this.platform.format('RollType'),
      entries: ROLL_TYPES.map(({ type, label }) => ({ key: type, label: this.platform.format(label) })),
      value: DEXTERITY_SAVE.type,
      boundary: confirmation,
      onChange: type => {
        roll = { type, key: '' };
        const entry = this.rollPickerEntries(type);
        const choice = createChoicePicker(this.document, {
          label: this.platform.format('RollChoice'),
          entries: entry,
          value: type === DEXTERITY_SAVE.type ? DEXTERITY_SAVE.key : undefined,
          boundary: confirmation,
          onChange: key => { roll = { type, key }; },
        });
        keyField.replaceChildren(choice.field);
      },
    });
    typeChoice.field.classList.add('err-roll-type');
    const noteLabel = this.element('label', 'err-roll-field', this.platform.format('OptionalNote'));
    const noteInput = this.element('input', 'err-note-input');
    noteInput.type = 'text';
    noteLabel.append(noteInput);
    const dcLabel = this.element('label', 'err-dc-label', this.platform.format('OptionalDC'));
    const dcInput = this.element('input', 'err-dc-input');
    dcInput.type = 'number';
    dcInput.step = '1';
    dcLabel.append(dcInput);
    let rollMode: RequestRollMode | undefined;
    const modeChoice = createChoicePicker<RequestRollMode | ''>(this.document, {
      label: this.platform.format('RollMode'),
      entries: ROLL_MODES.map(({ mode, label }) => ({ key: mode ?? '', label: this.platform.format(label) })),
      value: '',
      boundary: confirmation,
      onChange: mode => { rollMode = mode || undefined; },
    });
    modeChoice.field.classList.add('err-roll-mode');
    const send = this.button(this.platform.format('Send'), 'err-send', async () => {
      if (!this.platform.isGM()) return;
      this.platform.clearNotice?.();
      if (!dcInput.checkValidity()) {
        dcInput.reportValidity();
        return;
      }
      const dc = dcInput.valueAsNumber;
      if (dcInput.value && !Number.isSafeInteger(dc)) {
        this.platform.warn('InvalidDC');
        return;
      }
      const current = this.deckDraft ? this.platform.selectedParticipants() : selection;
      if (!current?.length) {
        this.syncDeckSelection();
        return;
      }
      const shown = this.deckDraftRoster?.participants;
      if (shown && (shown.length !== current.length || shown.some((participant, index) => {
        const latest = current[index]!;
        return participant.id !== latest.id || participant.actorUuid !== latest.actorUuid || participant.name !== latest.name;
      }))) {
        this.updateDeckDraftRoster(current);
        this.platform.warn('DeckSelectionChanged');
        return;
      }
      send.disabled = true;
      try {
        const id = await this.controller.createRequest(current.map(({ id }) => id), roll, {
          note: noteInput.value,
          rollMode,
          ...(dcInput.value ? { dc } : {}),
        });
        if (!id) {
          this.platform.warn(this.embedded ? 'DeckSelectionUnavailable' : 'SelectionUnavailable');
          return;
        }
        if (this.deckDraft) {
          const panel = this.panel as HTMLDetailsElement;
          panel.open = true;
          if (confirmation.contains(send)) {
            this.closeDeckDraft();
            panel.scrollTop = 0;
            panel.querySelector('summary')?.focus({ preventScroll: true });
          }
        } else if (confirmation.contains(send)) confirmation.replaceChildren();
        this.refresh();
      } catch (error) {
        this.report(error, 'SendError');
      } finally {
        send.disabled = false;
      }
    });
    const cancel = this.button(this.platform.format('Cancel'), 'err-cancel', () => {
      if (this.deckDraft) this.closeDeckDraft(true);
      else confirmation.replaceChildren();
    });
    const actions = this.element('div', 'err-actions');
    if (this.deckDraft) {
      actions.append(cancel, send);
      const fields = this.element('div', 'err-deck-draft-scroll');
      const grid = this.element('div', 'err-deck-draft-fields');
      grid.append(typeChoice.field, keyField, dcLabel, modeChoice.field, noteLabel);
      fields.append(roster, grid);
      confirmation.replaceChildren(fields, actions);
      this.deckDraftRoster = { element: roster, participants: selection };
      this.deckDraft.hidden = false;
      this.deckDraftChanged?.(true);
      this.refreshGm();
      typeChoice.trigger.focus({ preventScroll: true });
    } else {
      actions.append(send, cancel);
      confirmation.replaceChildren(roster, typeChoice.field, keyField, modeChoice.field, noteLabel, dcLabel, actions);
    }
  }

  private rollPickerEntries(type: RequestedRoll['type']): readonly RollChoiceEntry[] {
    const entries = this.platform.rollChoices(type);
    if (type !== 'skill') return entries;
    const groups = entries.filter(entry => 'choices' in entry);
    const other = entries.filter(entry => 'key' in entry);
    return other.length ? [...groups, { label: this.platform.format('OtherSkills'), choices: other }] : groups;
  }

  private updateDeckDraftRoster(selection: readonly Participant[]): void {
    const roster = this.deckDraftRoster;
    if (!roster) return;
    roster.participants = selection;
    this.renderConfirmationRoster(roster.element, selection);
  }

  private renderConfirmationRoster(roster: HTMLUListElement, selection: readonly Participant[]): void {
    roster.replaceChildren(...selection.map(participant => this.element('li', '', participant.name)));
  }

  private renderPlayerTray(): void {
    const pending = this.controller.listPending()
      .filter(({ requestId, participant }) => !this.hiddenPlayerCards.has(`${requestId}:${participant.id}`));
    if (!pending.length) {
      this.playerTray?.remove();
      this.playerTray = undefined;
      return;
    }
    if (!this.playerTray?.isConnected) {
      this.playerTray = this.element('aside', 'err-player-tray');
      this.playerTray.setAttribute('aria-label', this.platform.format('Title'));
      (this.document.getElementById('ui-bottom') ?? this.document.body).prepend(this.playerTray);
    }
    const cards: HTMLElement[] = pending.slice(0, VISIBLE_PLAYER_CARDS).map(roll => this.renderPlayerCard(roll));
    const count = pending.length - cards.length;
    if (count) cards.push(this.element('span', 'err-player-overflow', this.platform.format('MorePending', { count })));
    this.playerTray.replaceChildren(...cards);
  }

  private renderPlayerCard({ requestId, roll, note, participant, dc }: PendingRoll): HTMLElement {
    const label = this.platform.rollLabel(roll);
    const title = note ?? label;
    const slot = this.element('div', 'err-player-slot');
    const card = this.button('', 'err-player-card', event =>
      this.openRoll(requestId, participant.id, event));
    card.title = note ? `${note} · ${label} · ${participant.name}` : `${label} · ${participant.name}`;
    const die = this.element('i', 'fa-solid fa-dice-d20 err-player-die');
    die.setAttribute('aria-hidden', 'true');
    const copy = this.element('span', 'err-player-copy');
    copy.append(this.element('span', 'err-player-title', title));
    if (note) copy.append(this.element('small', 'err-player-roll', label));
    const details = this.element('span', 'err-player-details');
    details.append(this.element('small', 'err-player-name', participant.name));
    if (dc !== undefined) details.append(this.challengeDc(dc));
    copy.append(details);
    card.append(die, copy);

    const hideLabel = this.platform.format('HidePlayerCard', { participant: participant.name, title });
    const hide = this.button('', 'err-player-hide', () => {
      const hadFocus = this.document.activeElement === hide;
      this.hiddenPlayerCards.add(`${requestId}:${participant.id}`);
      this.renderPlayerTray();
      if (hadFocus) this.playerTray?.querySelector<HTMLButtonElement>('.err-player-card')?.focus();
    });
    hide.setAttribute('aria-label', hideLabel);
    hide.title = hideLabel;
    const cross = this.element('i', 'fa-solid fa-xmark');
    cross.setAttribute('aria-hidden', 'true');
    hide.append(cross);
    slot.append(card, hide);
    return slot;
  }

  private renderChatContent(html: HTMLElement, content: HTMLElement, messageId: string): void {
    const view = this.controller.chatProgress(messageId);
    html.classList.toggle('err-chat-suppressed', !view);
    if (!view) {
      content.replaceChildren();
      return;
    }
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

  private renderProgress(request: RequestProgress, isGM: boolean, manage = false): HTMLElement {
    const section = this.element('section', 'err-request-progress');
    section.dataset.errRequestId = request.id;
    const header = this.element('header', 'err-request-header');
    const label = this.platform.rollLabel(request.roll);
    const title = this.element('div', 'err-request-title');
    title.append(this.element('strong', '', request.note ?? label));
    if (request.note) title.append(this.element('small', '', label));
    if (request.status) title.append(this.element('small', 'err-request-status',
      this.platform.format(request.status === 'ended' ? 'RequestEnded' : 'RequestDismissed')));
    header.append(title);
    if (request.dc !== undefined) header.append(this.challengeDc(request.dc));
    if (isGM) {
      header.append(this.element('span', 'err-count', this.platform.format('ProgressCount', {
        completed: request.participants.filter(participant => participant.completed).length,
        total: request.participants.length,
      })));
    }
    const roster = this.element('ul', 'err-roster');
    const editable = manage && !request.status;
    for (const participant of request.participants) {
      const row = this.element('li', 'err-participant');
      row.append(this.element('span', 'err-participant-name', participant.name));
      if (participant.completed) {
        row.append(this.element('span', 'err-roll-result', participant.total === null
          ? this.platform.format('Completed')
          : this.platform.format('CompletedTotal', { total: participant.total })));
        if (participant.outcome) row.append(this.outcomeLabel(participant.outcome));
      } else if (!request.status) {
        if (isGM) row.append(this.element('span', 'err-pending', this.platform.format('Pending')));
        const proxyLabel = this.proxyWithoutDialog ? 'DirectSubstitute' : 'Substitute';
        const button = this.button(this.platform.format(isGM ? proxyLabel : 'Roll'), 'err-roll',
          event => {
            if (isGM && !this.platform.isGM()) return;
            return this.openRoll(request.id, participant.id, event, this.proxyWithoutDialog);
          });
        row.append(button);
      } else {
        row.append(this.element('span', 'err-pending', this.platform.format('RollWithdrawn')));
      }
      if (editable) {
        const remove = this.button(this.platform.format('RemoveParticipant'), 'err-remove-participant', () =>
          this.runGmAction(() => this.controller.removeParticipant(request.id, participant.id)));
        const removeLabel = this.platform.format('RemoveParticipantLabel', { participant: participant.name });
        remove.title = removeLabel;
        remove.setAttribute('aria-label', removeLabel);
        row.append(remove);
      }
      roster.append(row);
    }
    section.append(header, roster);
    if (manage) section.append(this.renderGmActions(request));
    return section;
  }

  private renderGmActions(request: RequestProgress): HTMLElement {
    const actions = this.element('div', 'err-actions err-request-actions');
    if (!request.status) {
      actions.append(this.button(this.platform.format(this.embedded ? 'AddDeckSelected' : 'AddSelected'), 'err-add-selected', () => {
        if (!this.platform.isGM()) return;
        const selection = this.platform.selectedParticipants();
        if (!selection) return this.platform.warn('DeckSelectionUnavailable');
        return this.runGmAction(() => this.controller.addParticipants(request.id, selection.map(participant => participant.id)),
          this.embedded ? 'NoDeckParticipantsAdded' : 'NoParticipantsAdded');
      }));
    }
    if (!request.status && request.participants.some(participant => !participant.completed)) {
      actions.append(this.button(this.platform.format('EndRequest'), 'err-end-request', () =>
        this.runGmAction(() => this.controller.endRequest(request.id))));
    } else {
      actions.append(this.button(this.platform.format('DismissRequest'), 'err-dismiss-request', () =>
        this.runGmAction(() => this.controller.dismissRequest(request.id))));
    }
    return actions;
  }

  private async runGmAction(action: () => Promise<boolean>, unavailable = 'RequestChanged'): Promise<void> {
    if (!this.platform.isGM()) return;
    this.platform.clearNotice?.();
    try {
      if (!await action()) this.platform.warn(unavailable);
    } catch (error) {
      this.report(error, 'RequestUpdateError');
    } finally {
      this.refresh();
    }
  }

  private challengeDc(dc: number): HTMLElement {
    return this.element('span', 'err-challenge-dc', this.platform.format('ChallengeDC', { dc }));
  }

  private outcomeLabel(outcome: ChallengeOutcome): HTMLElement {
    return this.element('span', 'err-outcome', this.platform.format(outcome === 'success' ? 'Succeeded' : 'Failed'));
  }

  private async openRoll(requestId: string, participantId: string, event: Event, withoutDialog = false): Promise<void> {
    this.platform.clearNotice?.();
    try {
      if (!await this.controller.offerRoll(requestId, participantId, event, withoutDialog)
        && !this.controller.isRollPending(requestId, participantId)) {
        this.platform.warn('RollNoLongerPending');
        this.refresh();
      }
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
