export interface PickerChoice<Key extends string = string> {
  key: Key;
  label: string;
}

export type PickerEntry<Key extends string = string> =
  PickerChoice<Key> | { label: string; choices: readonly PickerChoice<Key>[] };

interface PickerOptions<Key extends string> {
  label: string;
  entries: readonly PickerEntry<Key>[];
  value?: Key;
  boundary: HTMLElement;
  onChange(key: Key): void;
}

// Each independently packaged Foundry module bundles its own copy.
const pickerPrefix = `fvtt-choice-${Math.random().toString(36).slice(2)}`;
let nextId = 0;

export function createChoicePicker<Key extends string>(document: Document, options: PickerOptions<Key>) {
  const field = document.createElement('div');
  field.className = 'fvtt-choice-field';
  const label = document.createElement('span');
  label.className = 'fvtt-choice-label';
  label.textContent = options.label;
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'fvtt-choice-trigger';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-label', options.label);
  const caption = document.createElement('span');
  trigger.append(caption);
  const menu = document.createElement('div');
  menu.className = 'fvtt-choice-menu';
  menu.id = `${pickerPrefix}-${++nextId}`;
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-label', options.label);
  trigger.setAttribute('aria-controls', menu.id);
  trigger.setAttribute('popovertarget', menu.id);
  field.append(label, trigger, menu);

  let selected: HTMLButtonElement | undefined;
  const items: { key: Key; button: HTMLButtonElement }[] = [];
  const select = (key: Key, button: HTMLButtonElement) => {
    selected?.setAttribute('aria-pressed', 'false');
    selected = button;
    selected.setAttribute('aria-pressed', 'true');
    caption.textContent = button.textContent;
    trigger.setAttribute('aria-label', `${options.label} · ${button.textContent}`);
    options.onChange(key);
  };
  const makeOption = (choice: PickerChoice<Key>) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'fvtt-choice-option';
    button.value = choice.key;
    button.textContent = choice.label;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      select(choice.key, button);
      menu.hidePopover?.();
      trigger.focus({ preventScroll: true });
    });
    items.push({ key: choice.key, button });
    return button;
  };
  const grouped = options.entries.some(entry => 'choices' in entry);
  menu.classList.toggle('fvtt-choice-menu--grouped', grouped);
  for (const entry of options.entries) {
    if (!('choices' in entry)) {
      menu.append(makeOption(entry));
      continue;
    }
    const row = document.createElement('div');
    row.className = 'fvtt-choice-group';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', entry.label);
    const heading = document.createElement('span');
    heading.className = 'fvtt-choice-group-label';
    heading.textContent = entry.label;
    heading.setAttribute('aria-hidden', 'true');
    const choices = document.createElement('div');
    choices.className = 'fvtt-choice-options';
    choices.append(...entry.choices.map(makeOption));
    row.append(heading, choices);
    menu.append(row);
  }
  const initial = items.find(item => item.key === options.value) ?? items[0];
  if (initial) select(initial.key, initial.button);
  trigger.disabled = !initial;

  trigger.addEventListener('click', event => {
    event.preventDefault();
    if (menu.matches(':popover-open')) menu.hidePopover();
    else if (selected) openMenu(trigger, menu, selected, options.boundary, grouped);
  });
  menu.addEventListener('beforetoggle', event => {
    trigger.setAttribute('aria-expanded', String(event.newState === 'open'));
  });
  field.addEventListener('keydown', event => {
    // Keep Foundry's view-cycling shortcut from taking over native focus traversal.
    if (event.key === 'Tab') {
      event.stopPropagation();
      return;
    }
    if (event.key !== 'Escape' || trigger.getAttribute('aria-expanded') !== 'true') return;
    event.preventDefault();
    event.stopPropagation();
    menu.hidePopover();
    trigger.focus({ preventScroll: true });
  });
  return { field, trigger };
}

function openMenu(trigger: HTMLElement, menu: HTMLElement, selected: HTMLElement, boundary: HTMLElement, grouped: boolean) {
  const viewport = menu.ownerDocument.defaultView!;
  const rail = boundary.getBoundingClientRect();
  const anchor = trigger.getBoundingClientRect();
  const edge = 8;
  const gap = 6;
  const left = Math.max(edge, rail.left);
  const right = Math.min(viewport.innerWidth - edge, rail.right);
  const above = anchor.top - gap - edge;
  const below = viewport.innerHeight - edge - gap - anchor.bottom;
  if (!grouped) menu.style.width = `${anchor.width}px`;
  menu.style.maxWidth = `${right - left}px`;
  menu.style.maxHeight = `${Math.max(above, below)}px`;
  menu.showPopover();
  const bounds = menu.getBoundingClientRect();
  const opensAbove = above >= bounds.height || above >= below;
  menu.style.left = `${Math.max(left, Math.min(anchor.right, right) - bounds.width)}px`;
  menu.style.top = `${opensAbove ? anchor.top - gap - bounds.height : anchor.bottom + gap}px`;
  selected.focus({ preventScroll: true });
  const optionTop = selected.offsetTop;
  menu.scrollTop = Math.max(optionTop + selected.offsetHeight - menu.clientHeight, Math.min(optionTop, menu.scrollTop));
}
