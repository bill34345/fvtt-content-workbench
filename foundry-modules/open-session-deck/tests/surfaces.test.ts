import { afterEach, describe, expect, test } from 'bun:test';
import { bindDeckRoot, updatePortraitImages, PanelSurface, PopoutSurface, type DeckSurfaceHandlers } from '../src/surfaces.ts';
import { POPOUT_DOCUMENT_PATH, POPOUT_NAME } from '../src/constants.ts';
import type { DeckActorCard, DeckCommand, DeckSnapshot } from '../src/types.ts';
import { JSDOM } from 'jsdom';

const originalGlobals = {
  CSS: globalThis.CSS,
  document: globalThis.document,
  foundry: (globalThis as any).foundry,
  game: (globalThis as any).game,
  ui: (globalThis as any).ui,
  window: globalThis.window,
};

afterEach(() => {
  Object.assign(globalThis, originalGlobals);
});

function snapshot(refreshedAt = 0): DeckSnapshot {
  return {
    supported: true,
    coreVersion: '14.368',
    world: { id: 'world', title: 'World' },
    system: { id: 'dnd5e', version: '5.3.3' },
    scene: null,
    onlineUsers: 1,
    party: [],
    encounter: {
      active: false, round: 0, turn: -1, displayTurn: 0, combatants: [],
      commands: {
        previousTurn: { enabled: false, tooltipKey: 'OSD.Errors.NoActiveCombat' },
        nextTurn: { enabled: false, tooltipKey: 'OSD.Errors.NoActiveCombat' },
        focusCurrent: { enabled: false, tooltipKey: 'OSD.Errors.NoActiveCombat' },
        swapInitiative: { enabled: false, tooltipKey: 'OSD.Errors.NoActiveCombat' },
        rollNpcInitiative: { enabled: false, tooltipKey: 'OSD.Errors.NoActiveCombat' },
      },
    },
    statusOptions: [],
    partyFolder: { includeDescendants: true, missing: false, options: [] },
    rosterManager: [],
    stalePinned: [],
    staleHidden: [],
    density: 'comfortable',
    activeTab: 'party',
    refreshedAt,
  };
}

function handlers(onOpenPanel: () => void = () => {}): DeckSurfaceHandlers {
  return {
    undo: async () => {}, execute: async () => {}, executeBatch: async () => {}, openPanel: async () => { onOpenPanel(); }, openPopout: async () => {}, openHelp: async () => {}, closePopout: async () => {},
    setTab: async () => {}, toggleDensity: async () => {},
  };
}

function installWindowFixture(blocked = false) {
  const root: any = { dataset: {}, innerHTML: '', addEventListener: () => {}, querySelectorAll: () => [], querySelector: () => null };
  const elements: any[] = [];
  const head: any = { replaceChildren: () => { elements.length = 0; }, append: (element: any) => { elements.push(element); }, querySelectorAll: () => [] };
  const popupDocument: any = {
    title: '', readyState: 'complete', documentElement: { lang: '', className: '' }, head,
    body: { className: '', innerHTML: '' },
    createElement: (tag: string) => ({ tagName: tag.toUpperCase() }), querySelectorAll: () => [], getElementById: () => root,
  };
  let opens = 0;
  let focuses = 0;
  const popup: any = {
    closed: false, document: popupDocument, location: { href: 'about:blank' },
    focus: () => { focuses += 1; }, close: () => { popup.closed = true; }, addEventListener: () => {},
  };
  Object.assign(globalThis, {
    document: { baseURI: 'http://foundry.test/game', documentElement: { className: 'theme-dark' }, body: { className: 'foundry-body' }, head },
    window: { open: (url: string, name: string) => { opens += 1; popup.location.href = url; popup.name = name; return blocked ? null : popup; } },
    game: { i18n: { lang: 'en', localize: (key: string) => key } },
    ui: { notifications: { warn: () => {}, error: () => {} } },
    foundry: { applications: { handlebars: { renderTemplate: async (_path: string, context: any) => String(context.refreshedAt) } }, utils: { getRoute: (path: string) => path } },
  });
  return { popup, root, elements, opens: () => opens, focuses: () => focuses };
}

function installPanelFixture() {
  const errors: string[] = [];
  let renderError: Error | undefined;
  let buttons: any[] = [];
  const element = { dataset: {}, addEventListener: () => {}, querySelectorAll: (selector: string) => selector === '[data-busy-key]' ? buttons : [], querySelector: () => null };
  class ApplicationV2 {
    rendered = true;
    element = element;
    async render() {
      if (renderError) throw renderError;
      (this as any)._onRender({}, {});
      return this;
    }
    async close() { this.rendered = false; }
    _onRender() {}
  }
  Object.assign(globalThis, {
    game: { i18n: { localize: (key: string) => key } },
    ui: { notifications: { error: (message: string) => errors.push(message) } },
    foundry: { applications: { api: { ApplicationV2, HandlebarsApplicationMixin: (Base: any) => Base } } },
  });
  return {
    errors,
    failNextRender: (error: Error) => { renderError = error; },
    replaceButtons: (...next: any[]) => { buttons = next; },
  };
}

describe('PanelSurface', () => {
  test('late thumbnails replace only images, preserving open dialogs, typed values and focus', () => {
    const dom = new JSDOM('<main><img data-osd-portrait-source="/portrait.png" src="/placeholder.svg"><dialog open><input value="1"></dialog></main>', { url: 'http://foundry.test/game' });
    const document = dom.window.document, root = document.querySelector('main')!, input = root.querySelector('input')!, dialog = root.querySelector('dialog')!;
    Object.assign(globalThis, { document });
    input.value = '27';input.focus();
    updatePortraitImages(root, 'http://foundry.test/portrait.png', 'blob:small-portrait');
    expect(root.querySelector('img')!.src).toBe('blob:small-portrait');
    expect(root.querySelector('input')).toBe(input);
    expect(input.value).toBe('27');expect(document.activeElement).toBe(input);
    expect(root.querySelector('dialog')).toBe(dialog);expect(dialog.open).toBeTrue();
  });

  test('reports an asynchronous refresh failure instead of leaking an unhandled rejection', async () => {
    const fixture = installPanelFixture();
    const surface = new PanelSurface(snapshot(1), handlers());
    fixture.failNextRender(new Error('panel fixture failed'));
    surface.render(snapshot(2));
    await Promise.resolve();
    await Promise.resolve();
    expect(fixture.errors).toHaveLength(1);
    expect(fixture.errors[0]).toContain('OSD.Notifications.PanelFailed');
    expect(fixture.errors[0]).toContain('panel fixture failed');
  });

  test('reapplies and later releases a busy lock after ApplicationV2 replaces the rendered controls', async () => {
    const fixture = installPanelFixture();
    const surface = new PanelSurface(snapshot(1), handlers());
    const firstButton: any = { dataset: { busyKey: 'Actor.hero' }, disabled: false, setAttribute: () => {} };
    fixture.replaceButtons(firstButton);
    surface.setBusy('Actor.hero', true);
    expect(firstButton.disabled).toBeTrue();

    const replacementButton: any = { dataset: { busyKey: 'Actor.hero' }, disabled: false, setAttribute: () => {} };
    fixture.replaceButtons(replacementButton);
    surface.render(snapshot(2));
    await Promise.resolve();
    expect(replacementButton.disabled).toBeTrue();
    surface.setBusy('Actor.hero', false);
    expect(replacementButton.disabled).toBeFalse();
  });
});

describe('PopoutSurface', () => {
  test('keeps the initiative swap and its open picker usable while the same combat refreshes', async () => {
    const opener = new JSDOM('', { url: 'http://foundry.test/game' });
    const popup = new JSDOM('', { url: `http://foundry.test/${POPOUT_DOCUMENT_PATH}` });
    Object.defineProperty(popup.window.document, 'readyState', { value: 'complete' });
    Object.defineProperty(popup.window, 'closed', { value: false });
    popup.window.focus = () => {};
    popup.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    const openedMenus = new WeakSet<Element>();
    const matches = popup.window.Element.prototype.matches;
    popup.window.Element.prototype.matches = function (selector) {
      return selector === ':popover-open' ? openedMenus.has(this) : matches.call(this, selector);
    };
    const emitToggle = (menu: HTMLElement, state: 'open' | 'closed') => {
      const event = new popup.window.Event('beforetoggle');
      Object.defineProperty(event, 'newState', { value: state });
      menu.dispatchEvent(event);
    };
    popup.window.HTMLElement.prototype.showPopover = function () {
      openedMenus.add(this);
      emitToggle(this, 'open');
    };
    popup.window.HTMLElement.prototype.hidePopover = function () {
      openedMenus.delete(this);
      emitToggle(this, 'closed');
    };
    installWindowFixture();
    Object.assign(globalThis, {
      document: opener.window.document, window: { open: () => popup.window },
      CSS: { escape: (value: string) => value },
    });
    (globalThis as any).foundry.applications.handlebars.renderTemplate = async (_path: string, context: DeckSnapshot) => `
      <section data-osd-deck><span id="refresh-time">${context.refreshedAt}</span>
        <button data-osd-action="open-layer" data-target-layer="swap">Swap Initiative</button>
        <dialog data-osd-layer="swap" hidden>
          <select name="swapFirst" data-osd-choice-label="A" hidden><option value="a">Hero</option><option value="b">Guide</option></select>
          <select name="swapSecond" data-osd-choice-label="B" hidden><option value="a">Hero</option><option value="b">Guide</option></select>
          <button data-osd-action="swap-initiative" data-combat-uuid="${context.encounter.uuid}">Swap</button>
        </dialog>
      </section>`;
    const initial = snapshot();
    const encounter = { ...initial.encounter, uuid: 'Combat.one', active: true, round: 1, turn: 0 };
    const commands: DeckCommand[] = [];
    const surface = new PopoutSurface({ ...initial, encounter }, {
      ...handlers(), execute: async command => { commands.push(command); },
    });
    await surface.open();
    const query = <T extends Element>(selector: string) => popup.window.document.querySelector<T>(selector)!;
    query<HTMLButtonElement>('[data-target-layer="swap"]').click();
    query<HTMLButtonElement>('[name="swapFirst"] + .fvtt-choice-field button[value="b"]').click();
    query<HTMLButtonElement>('[name="swapSecond"] + .fvtt-choice-field .fvtt-choice-trigger').click();
    expect(query<HTMLDialogElement>('dialog').open).toBeTrue();
    expect(query('[name="swapSecond"] + .fvtt-choice-field .fvtt-choice-trigger').getAttribute('aria-expanded')).toBe('true');

    surface.render({ ...initial, encounter, refreshedAt: 1 });
    await Bun.sleep(0);

    expect(query('#refresh-time').textContent).toBe('1');
    expect(query<HTMLDialogElement>('dialog').open).toBeTrue();
    expect(query<HTMLSelectElement>('[name="swapFirst"]').value).toBe('b');
    expect(query('[name="swapSecond"] + .fvtt-choice-field .fvtt-choice-trigger').getAttribute('aria-expanded')).toBe('true');
    query<HTMLButtonElement>('[name="swapSecond"] + .fvtt-choice-field button[value="a"]').click();
    query<HTMLButtonElement>('[data-osd-action="swap-initiative"]').click();
    expect(commands).toEqual([{
      id: 'combat.swap-initiative', combatUuid: 'Combat.one', combatantId: 'b', secondCombatantId: 'a',
    }]);
    surface.render({ ...initial, encounter, refreshedAt: 2 });
    await Bun.sleep(0);
    expect(query<HTMLDialogElement>('dialog').open).toBeFalse();

    query<HTMLButtonElement>('[data-target-layer="swap"]').click();
    surface.render({ ...initial, encounter: { ...encounter, uuid: 'Combat.other' }, refreshedAt: 3 });
    await Bun.sleep(0);
    expect(query<HTMLDialogElement>('dialog').open).toBeFalse();
    await surface.close();
    opener.window.close();
  });

  test('keeps the optional roll request panel in the GM popout with the Deck’s checked token and roster targets', async () => {
    const opener = new JSDOM('', { url: 'http://foundry.test/game' });
    const popup = new JSDOM('', { url: `http://foundry.test/${POPOUT_DOCUMENT_PATH}` });
    Object.defineProperty(popup.window.document, 'readyState', { value: 'complete' });
    const popupWindow = popup.window as unknown as Window;
    Object.defineProperty(popupWindow, 'closed', { value: false });
    popupWindow.focus = () => {};
    installWindowFixture();
    const game = (globalThis as any).game;
    game.user = { isGM: true };
    let readSelection: (() => readonly string[]) | undefined;
    let detached = 0;
    const selectedChanges: string[][] = [];
    let openedDrafts = 0;
    const module = { active: false, api: {
      mountGmPanel(host: HTMLElement, getSelection: () => readonly string[]) {
        readSelection = getSelection;
        host.append(host.ownerDocument.createElement('details'));
        return () => { detached++; };
      },
      mountGmDock: undefined as ((host: HTMLElement, getSelection: () => readonly string[],
        draftChanged: (open: boolean) => void) => { toggleDraft(): void; selectionChanged(): void; dispose(): void }) | undefined,
    } };
    game.modules = { get: (id: string) => id === 'fvtt-exploration-roll-requests' ? module : undefined };
    Object.assign(globalThis, { document: opener.window.document, window: { open: () => popupWindow } });
    (globalThis as any).foundry.applications.handlebars.renderTemplate = async () => `<section data-osd-deck>
      <div data-osd-roll-requests hidden></div>
      <input type="checkbox" data-osd-select-target data-osd-scope="party" value="actor:Actor.hero">
      <input type="checkbox" data-osd-select-target data-osd-scope="encounter" value="combatant:linked">
      <section data-osd-operations hidden>
        <button type="button" data-osd-clear-selection>Clear</button>
        <button type="button" data-osd-request-roll hidden>Request Roll</button>
      </section>
    </section>`;
    const hero = { uuid: 'Actor.hero', name: 'Hero', type: 'character', hp: { value: 10 }, commands: {} } as DeckActorCard;
    const encounter = { ...hero, name: 'Guide', type: 'npc' as const, uuid: 'Actor.guide',
      combatantId: 'linked', tokenUuid: 'Scene.scene.Token.linked' };
    const initial = snapshot();
    const value = { ...initial, party: [hero], encounter: {
      ...initial.encounter, active: true, round: 1, currentCombatantId: 'linked', combatants: [encounter],
    } };
    const surface = new PopoutSurface(value, handlers());
    await surface.open();
    const query = <T extends Element>(selector: string) => popupWindow.document.querySelector<T>(selector)!;
    expect(query('[data-osd-roll-requests] details')).toBeNull();
    expect(query<HTMLButtonElement>('[data-osd-request-roll]').hidden).toBeTrue();
    query<HTMLInputElement>('[value="actor:Actor.hero"]').click();
    query<HTMLInputElement>('[value="combatant:linked"]').click();
    expect(query<HTMLInputElement>('[value="actor:Actor.hero"]').checked).toBeTrue();
    module.active = true;
    game.user.isGM = false;
    surface.render(value);
    await Bun.sleep(0);
    expect(query('[data-osd-roll-requests] details')).toBeNull();
    game.user.isGM = true;
    surface.render(value);
    await Bun.sleep(0);
    expect(query('[data-osd-roll-requests] details')?.ownerDocument === popupWindow.document).toBeTrue();
    expect(readSelection?.()).toEqual(['Actor.hero', 'Scene.scene.Token.linked']);
    expect(query<HTMLButtonElement>('[data-osd-request-roll]').hidden).toBeTrue();
    module.api.mountGmDock = (host, getSelection, draftChanged) => {
      host.append(host.ownerDocument.createElement('details'));
      const picker = host.ownerDocument.createElement('button');
      picker.className = 'fvtt-choice-trigger';
      picker.setAttribute('aria-expanded', 'false');
      host.append(picker);
      return {
        toggleDraft: () => { openedDrafts++; draftChanged(true); },
        selectionChanged: () => { selectedChanges.push([...getSelection()]); },
        dispose: () => { detached++; },
      };
    };
    surface.render(value);
    await Bun.sleep(0);
    const panel = query<HTMLDetailsElement>('[data-osd-roll-requests] details');
    panel.open = true;
    const launch = query<HTMLButtonElement>('[data-osd-request-roll]');
    expect(launch.hidden).toBeFalse();
    expect(selectedChanges.at(-1)).toEqual(['Actor.hero', 'Scene.scene.Token.linked']);
    launch.click();
    expect(openedDrafts).toBe(1);
    expect(launch.getAttribute('aria-expanded')).toBe('true');
    query<HTMLInputElement>('[value="combatant:linked"]').click();
    expect(selectedChanges.at(-1)).toEqual(['Actor.hero']);
    const picker = query('.fvtt-choice-trigger');
    picker.setAttribute('aria-expanded', 'true');
    surface.render(value);
    await Bun.sleep(0);
    expect(query('[data-osd-roll-requests] details')).toBe(panel);
    expect(query('[data-osd-request-roll]').getAttribute('aria-expanded')).toBe('true');
    expect(query('.fvtt-choice-trigger')).toBe(picker);
    expect(picker.getAttribute('aria-expanded')).toBe('false');
    expect(panel.open).toBeTrue();
    query<HTMLButtonElement>('[data-osd-clear-selection]').click();
    expect(selectedChanges.at(-1)).toEqual([]);
    expect(query<HTMLElement>('[data-osd-operations]').hidden).toBeTrue();
    expect(query<HTMLElement>('[data-osd-roll-requests]').hidden).toBeFalse();
    query<HTMLInputElement>('[value="actor:Actor.hero"]').click();
    surface.render({ ...value, encounter: { ...value.encounter, round: 2 } });
    expect(selectedChanges.at(-1)).toEqual([]);
    await Bun.sleep(0);
    expect(selectedChanges.at(-1)).toEqual([]);
    expect(query('[data-osd-roll-requests] details')).toBe(panel);
    expect(panel.open).toBeTrue();
    await surface.close();
    expect(detached).toBe(2);
    opener.window.close();
  });

  test('resolves the native initiative icon against the GM page before rendering the HTTP popout', async () => {
    installWindowFixture();
    const contexts: any[] = [];
    (globalThis as any).foundry.applications.handlebars.renderTemplate = async (_path: string, context: any) => { contexts.push(context); return ''; };
    const value = { ...snapshot(), initiativeIcon: { icon: '../icons/svg/d20.svg', hover: '../icons/svg/d20-highlight.svg' } };
    await new PopoutSurface(value, handlers()).open();
    expect(contexts[0].initiativeIcon.icon).toBe('http://foundry.test/icons/svg/d20.svg');
    expect(value.initiativeIcon.icon).toBe('../icons/svg/d20.svg');
  });

  test('opens NPC menus in the browser top layer and synchronizes native dismissal without duplicate handlers', async () => {
    const dom = new JSDOM('<main><details class="osd-more-values"><summary>More values</summary><div class="osd-values-popover">AC 19</div></details></main>');
    const root = dom.window.document.querySelector('main')!;
    const details = root.querySelector('details')!;
    const summary = root.querySelector('summary')!;
    const menu = root.querySelector('div')!;
    let visible = false;
    let opens = 0;
    const matches = menu.matches.bind(menu);
    menu.matches = (selector) => selector === ':popover-open' ? visible : matches(selector);
    menu.showPopover = () => { visible = true; opens += 1; };
    menu.hidePopover = () => { visible = false; };
    menu.getBoundingClientRect = () => ({ width: 350, height: 270 } as DOMRect);
    summary.getBoundingClientRect = () => ({ top: 30, bottom: 62, left: 800, right: 900 } as DOMRect);
    bindDeckRoot(root, handlers());
    bindDeckRoot(root, handlers());
    summary.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(menu.getAttribute('popover')).toBe('auto');
    expect(visible).toBeTrue();
    expect(opens).toBe(1);
    expect(menu.style.left).toContain('clamp(');
    expect(menu.style.top).toContain('clamp(');
    visible = false;
    menu.dispatchEvent(new dom.window.Event('toggle'));
    expect(details.open).toBeFalse();
    dom.window.close();
  });

  test('reports rejected toolbar and auxiliary actions without duplicating listeners after rebinding', async () => {
    const errors: string[] = [];
    const listeners: Array<(event: any) => void> = [];
    const root: any = {
      dataset: {},
      addEventListener: (name: string, callback: (event: any) => void) => { if (name === 'click') listeners.push(callback); },
      querySelectorAll: (selector: string) => selector === '[data-osd-batch-actor]:checked' ? [{ value: 'Actor.hero' }] : [],
    };
    const surfaceHandlers = handlers();
    for (const key of ['openPanel', 'openPopout', 'closePopout', 'setTab', 'toggleDensity', 'executeBatch'] as const) {
      (surfaceHandlers as any)[key] = async () => { throw new Error(key); };
    }
    Object.assign(globalThis, {
      game: { i18n: { localize: (key: string) => key } },
      ui: { notifications: { error: (message: string) => errors.push(message) } },
    });
    bindDeckRoot(root, surfaceHandlers);
    bindDeckRoot(root, surfaceHandlers);
    expect(listeners).toHaveLength(1);
    for (const action of ['open-panel', 'open-popout', 'close-popout', 'party-tab', 'toggle-density', 'batch-apply']) {
      const layer = { querySelector: () => null };
      const button: any = {
        disabled: false, dataset: { osdAction: action, batchCommand: 'actor.damage' },
        closest: (selector: string) => selector.startsWith('button') ? button : selector.includes('data-osd-layer') ? layer : null,
      };
      listeners[0]!({ target: button, preventDefault: () => {} });
      await Promise.resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors).toEqual([
      'OSD.Notifications.ActionFailed: Error: openPanel',
      'OSD.Notifications.ActionFailed: Error: openPopout',
      'OSD.Notifications.ActionFailed: Error: closePopout',
      'OSD.Notifications.ActionFailed: Error: setTab',
      'OSD.Notifications.ActionFailed: Error: toggleDensity',
      'OSD.Notifications.ActionFailed: Error: executeBatch',
    ]);
  });

  test('shared toolbar routes help without any Deck command or panel transition', async () => {
    let click: ((event: any) => void) | undefined;
    const calls: string[] = [];
    const root: any = { dataset: {}, addEventListener: (name: string, callback: (event: any) => void) => { if (name === 'click') click = callback; }, querySelectorAll: () => [] };
    const surfaceHandlers = handlers(() => calls.push('panel'));
    surfaceHandlers.openHelp = async () => { calls.push('help'); };
    surfaceHandlers.execute = async () => { calls.push('command'); };
    surfaceHandlers.openPopout = async () => { calls.push('popout'); };
    bindDeckRoot(root, surfaceHandlers);
    const button: any = { disabled: false, dataset: { osdAction: 'open-help' }, closest: () => button };
    click?.({ target: button, preventDefault: () => {} });
    await Promise.resolve();
    expect(calls).toEqual(['help']);
  });

  test('opens normal operation dialogs but executes commands without a browser confirmation', async () => {
    let click: ((event: any) => void) | undefined;
    let shown = 0;
    let executions = 0;
    let nativeConfirmCalls = 0;
    const layer: any = {
      hidden: true,
      open: false,
      tagName: 'DIALOG',
      showModal: () => { shown += 1; layer.open = true; },
      querySelector: () => ({ focus: () => {} }),
    };
    const root: any = {
      dataset: {},
      addEventListener: (name: string, callback: (event: any) => void) => { if (name === 'click') click = callback; },
      querySelectorAll: () => [],
      querySelector: (selector: string) => selector.includes('data-osd-layer') ? layer : null,
    };
    const surfaceHandlers = handlers();
    surfaceHandlers.execute = async () => { executions += 1; };
    Object.assign(globalThis, { CSS: { escape: (value: string) => value } });
    bindDeckRoot(root, surfaceHandlers);

    const openButton: any = {
      disabled: false,
      dataset: { osdAction: 'open-layer', targetLayer: 'batch' },
      closest: () => openButton,
    };
    click?.({ target: openButton, preventDefault: () => {} });
    expect(shown).toBe(1);
    expect(layer.hidden).toBeFalse();

    const commandButton: any = {
      disabled: false,
      dataset: { osdCommand: 'combat.next-turn', combatUuid: 'Combat.one', confirm: 'Confirm' },
      ownerDocument: { defaultView: { confirm: () => { nativeConfirmCalls += 1; return false; } } },
      closest: (selector: string) => selector.startsWith('button') ? commandButton : null,
    };
    click?.({ target: commandButton, preventDefault: () => {} });
    await Promise.resolve();
    expect(executions).toBe(1);
    expect(nativeConfirmCalls).toBe(0);
  });

  test('reuses and focuses the fixed named HTTP shell while rendering shared snapshots', async () => {
    const fixture = installWindowFixture();
    document.body.className = 'vtt game theme-dark mld-paused change-chat';
    const surface = new PopoutSurface(snapshot(1), handlers());
    expect(await surface.open()).toBeTrue();
    expect(fixture.popup.location.href).toBe(`http://foundry.test/${POPOUT_DOCUMENT_PATH}`);
    expect(fixture.popup.name).toBe(POPOUT_NAME);
    expect(fixture.elements.find((element) => element.tagName === 'BASE')?.href).toBe(document.baseURI);
    expect(fixture.popup.document.body.className).toBe('open-session-deck osd-popout-body theme-dark');
    expect(fixture.root.innerHTML).toBe('1');
    surface.render(snapshot(2));
    await Promise.resolve();
    expect(fixture.root.innerHTML).toBe('2');
    expect(await surface.open()).toBeTrue();
    expect(fixture.opens()).toBe(1);
    expect(fixture.focuses()).toBe(2);
  });

  test('waits for the shell document before replacing its head and rendering', async () => {
    const fixture = installWindowFixture();
    fixture.popup.document.readyState = 'loading';
    const surface = new PopoutSurface(snapshot(1), handlers());
    const opening = surface.open();
    expect(fixture.popup.document.body.innerHTML).toBe('');
    expect(fixture.root.innerHTML).toBe('');
    expect(fixture.elements).toHaveLength(0);
    fixture.popup.document.readyState = 'complete';
    expect(await opening).toBeTrue();
    expect(fixture.root.innerHTML).toBe('1');
  });

  test('resolves the shell and relative resources under a Foundry route prefix', async () => {
    const fixture = installWindowFixture();
    (document as any).baseURI = 'http://foundry.test/vtt/game';
    (globalThis as any).foundry.utils.getRoute = (path: string) => `/vtt/${path}`;
    const surface = new PopoutSurface(snapshot(), handlers());
    expect(await surface.open()).toBeTrue();
    expect(fixture.popup.location.href).toBe(`http://foundry.test/vtt/${POPOUT_DOCUMENT_PATH}`);
    expect(fixture.elements.find((element) => element.tagName === 'BASE')?.href).toBe('http://foundry.test/vtt/game');
    expect(fixture.elements.find((element) => element.tagName === 'LINK')?.href).toBe('/vtt/modules/open-session-deck/styles/open-session-deck.css');
  });

  test('releases a popout that closes before its document loads', async () => {
    const fixture = installWindowFixture();
    fixture.popup.document.readyState = 'loading';
    const surface = new PopoutSurface(snapshot(), handlers());
    const opening = surface.open();
    fixture.popup.close();
    await expect(opening).rejects.toThrow('OSD.Errors.PopoutDocumentUnavailable');
    expect(surface.opened).toBeFalse();
    expect(fixture.root.innerHTML).toBe('');
  });

  test('reports a blocked popup without creating a second client surface', async () => {
    const fixture = installWindowFixture(true);
    const surface = new PopoutSurface(snapshot(), handlers());
    expect(await surface.open()).toBeFalse();
    expect(fixture.opens()).toBe(1);
    expect(surface.opened).toBeFalse();
  });

  test('falls back to the panel when a previously opened popout loses same-origin access', async () => {
    const fixture = installWindowFixture();
    let panelOpens = 0;
    const surface = new PopoutSurface(snapshot(), handlers(() => { panelOpens += 1; }));
    expect(await surface.open()).toBeTrue();
    fixture.popup.document.getElementById = () => { throw new Error('detached'); };
    surface.render(snapshot(2));
    await Promise.resolve();
    expect(surface.opened).toBeFalse();
    expect(panelOpens).toBe(1);
  });
});
