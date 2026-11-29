const REQUEST_MODULE_ID = 'fvtt-exploration-roll-requests';

interface RollRequestPanelApi {
  mountGmPanel?(host: HTMLElement, selectedIds: () => readonly string[]): (() => void) | undefined;
  mountGmDock?(host: HTMLElement, selectedIds: () => readonly string[],
    draftChanged: (open: boolean, focusLaunch?: boolean) => void): MountedDock | undefined;
}

interface MountedDock {
  toggleDraft(): void;
  selectionChanged(): void;
  dispose(): void;
}

export class DeckRollRequestPanel {
  #unmount?: () => void;
  #dock?: MountedDock;
  #host?: HTMLElement;
  #api?: RollRequestPanelApi;
  #slot?: HTMLElement;
  #launch?: HTMLButtonElement;
  #draftOpen = false;
  #toggleDraft = () => { if (game.user?.isGM) this.#dock?.toggleDraft(); };

  bind(root: HTMLElement, selectedIds: () => readonly string[]): void {
    const slot = root.querySelector<HTMLElement>('[data-osd-roll-requests]');
    const launch = root.querySelector<HTMLButtonElement>('[data-osd-request-roll]');
    const module = game.user?.isGM ? game.modules?.get?.(REQUEST_MODULE_ID) : undefined;
    const api = module?.active ? module.api as RollRequestPanelApi | undefined : undefined;
    if (!slot || !api) {
      this.dispose();
      return;
    }
    const useDock = launch !== null && typeof api.mountGmDock === 'function';
    if (this.#api !== api || this.#host?.ownerDocument !== slot.ownerDocument || useDock !== Boolean(this.#dock)) {
      this.dispose();
      const host = slot.ownerDocument.createElement('div');
      const dock = useDock ? api.mountGmDock!(host, selectedIds, (open, focusLaunch) => {
        this.#draftOpen = open;
        this.#syncDraftState();
        if (focusLaunch) this.#launch?.focus({ preventScroll: true });
      }) : undefined;
      const unmount = dock ? () => dock.dispose() : api.mountGmPanel?.(host, selectedIds);
      if (!unmount) return;
      this.#host = host;
      this.#dock = dock;
      this.#unmount = unmount;
      this.#api = api;
    }
    const host = this.#host!;
    if (host.parentElement !== slot) {
      // Reparenting closes a native popover without sending its toggle events.
      for (const trigger of host.querySelectorAll('.fvtt-choice-trigger[aria-expanded="true"]')) {
        trigger.setAttribute('aria-expanded', 'false');
      }
      slot.append(host);
    }
    slot.hidden = false;
    this.#slot = slot;
    this.#bindLaunch(this.#dock ? launch! : undefined);
    this.#syncDraftState();
    this.selectionChanged();
  }

  selectionChanged(): void {
    if (game.user?.isGM) this.#dock?.selectionChanged();
  }

  dispose(): void {
    this.#unmount?.();
    this.#host?.remove();
    if (this.#slot) this.#slot.hidden = true;
    this.#bindLaunch();
    this.#host = undefined;
    this.#unmount = undefined;
    this.#dock = undefined;
    this.#api = undefined;
    this.#slot = undefined;
    this.#draftOpen = false;
  }

  #bindLaunch(button?: HTMLButtonElement): void {
    if (button === this.#launch) return;
    if (this.#launch) {
      this.#launch.removeEventListener('click', this.#toggleDraft);
      this.#launch.hidden = true;
    }
    this.#launch = button;
    if (button) {
      button.hidden = false;
      button.addEventListener('click', this.#toggleDraft);
    }
  }

  #syncDraftState(): void {
    this.#slot?.classList.toggle('osd-roll-requests-drafting', this.#draftOpen);
    this.#launch?.setAttribute('aria-expanded', String(this.#draftOpen));
  }
}
