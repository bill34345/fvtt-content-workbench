const REQUEST_MODULE_ID = 'fvtt-exploration-roll-requests';

interface RollRequestPanelApi {
  mountGmPanel(host: HTMLElement, selectedIds: () => readonly string[]): (() => void) | undefined;
}

export class DeckRollRequestPanel {
  #mount?: ReturnType<RollRequestPanelApi['mountGmPanel']>;
  #host?: HTMLElement;
  #api?: RollRequestPanelApi;

  bind(root: HTMLElement, selectedIds: () => readonly string[]): void {
    const slot = root.querySelector<HTMLElement>('[data-osd-roll-requests]');
    const module = game.user?.isGM ? game.modules?.get?.(REQUEST_MODULE_ID) : undefined;
    const api = module?.active ? module.api as RollRequestPanelApi | undefined : undefined;
    if (!slot || typeof api?.mountGmPanel !== 'function') {
      this.dispose();
      return;
    }
    if (this.#api !== api || this.#host?.ownerDocument !== slot.ownerDocument) {
      this.dispose();
      const host = slot.ownerDocument.createElement('div');
      const mount = api.mountGmPanel(host, selectedIds);
      if (!mount) return;
      this.#host = host;
      this.#mount = mount;
      this.#api = api;
    }
    slot.append(this.#host!);
    slot.hidden = false;
  }

  dispose(): void {
    this.#mount?.();
    this.#host?.remove();
    this.#host = undefined;
    this.#mount = undefined;
    this.#api = undefined;
  }
}
