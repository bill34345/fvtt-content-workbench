import { inspectCandidateSource, type CandidateKind } from '@fvtt-json-generator/forge-browser-runtime/candidate-editor';

interface Options {
  kind: CandidateKind;
  source: string;
  disabled?: boolean;
  onApply(next: string): void;
  onEditSource(): void;
}

const mounted = new WeakMap<HTMLElement, Options>();

function markDirty(host: HTMLElement, dirty: boolean): void {
  if (dirty === (host.dataset.quickDirty === 'true')) return;
  if (dirty) host.dataset.quickDirty = 'true';
  else delete host.dataset.quickDirty;
  const EventClass = host.ownerDocument.defaultView?.Event ?? Event;
  host.dispatchEvent(new EventClass('forge-quick-change', { bubbles: true }));
}

export function connectCandidateEditor(root: HTMLElement, kind: CandidateKind, disabled: boolean): void {
  const host = root.querySelector<HTMLElement>('[data-candidate-editor]');
  if (!host) return;
  const input = root.querySelector<HTMLTextAreaElement>(kind === 'spell' ? '[data-spell-source]' : 'textarea[name="source"]');
  if (!input || (kind === 'actor' && input.closest<HTMLElement>('[data-structured-source]')?.hidden)) {
    host.hidden = true;
    return;
  }
  const source = input.value;
  mountCandidateEditor(host, {
    kind, source, disabled: disabled || input.disabled,
    onApply(next) {
      if (input.disabled || input.value !== source) throw new Error('资料已经变化，请重新打开快速编辑。');
      input.value = next;
      const EventClass = input.ownerDocument.defaultView?.Event ?? Event;
      input.dispatchEvent(new EventClass('input', { bubbles: true }));
      const notice = host.ownerDocument.createElement('p');
      notice.className = 'forge-candidate-feedback';
      notice.setAttribute('role', 'status');
      notice.textContent = '标准资料已修改，请重新预览并核对。';
      host.append(notice);
    },
    onEditSource() {
      const editor = input.closest('details');
      if (editor) editor.open = true;
      input.focus();
    },
  });
}

export function mountCandidateEditor(host: HTMLElement | null, options: Options): void {
  if (!host) return;
  host.hidden = !options.source.trim();
  const prior = mounted.get(host);
  mounted.set(host, options);
  if (prior?.source === options.source && prior.kind === options.kind) {
    if (prior.disabled !== options.disabled) {
      for (const control of host.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')) control.disabled = !!options.disabled;
    }
    return;
  }
  host.replaceChildren();
  markDirty(host, false);
  if (host.hidden) return;
  host.classList.add('forge-candidate-editor');
  const doc = host.ownerDocument;
  const button = (key: string, label: string, run: () => void) => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.setAttribute('data-quick-' + key, '');
    control.textContent = label;
    control.disabled = !!mounted.get(host)?.disabled;
    control.onclick = run;
    return control;
  };
  const open = button('open', '快速编辑', () => {
    // Parse only on request. Forge also rerenders on every source keystroke.
    host.replaceChildren(open);
    open.hidden = true;
    const hint = doc.createElement('p');
    hint.className = 'forge-candidate-feedback';
    const actions = doc.createElement('div');
    actions.className = 'forge-candidate-actions';
    const close = () => {
      host.replaceChildren(open);
      open.hidden = false;
      markDirty(host, false);
      open.focus();
    };
    actions.append(button('source', '编辑完整资料', () => {
      if (host.dataset.quickDirty) return;
      close();
      mounted.get(host)?.onEditSource();
    }),
      button('cancel', '取消', close));
    host.append(hint);
    try {
      const plan = inspectCandidateSource(options.kind, options.source);
      const guidance = '仅修改标准资料中的已有字段。正文保持原样，应用后请重新预览并核对。';
      hint.textContent = guidance;
      hint.setAttribute('role', 'status');
      let group: HTMLDetailsElement | undefined;
      let previous = '';
      const inputs = plan.fields.map(field => {
        if (!group || previous !== field.group) {
          group = doc.createElement('details');
          group.open = !previous;
          const title = doc.createElement('summary');
          previous = field.group;
          title.textContent = field.group;
          const fields = doc.createElement('div');
          fields.className = 'forge-candidate-fields';
          group.append(title, fields);
          host.append(group);
        }
        const label = doc.createElement('label');
        label.textContent = field.label;
        const input = doc.createElement('input');
        input.type = 'text';
        input.value = field.value;
        input.spellcheck = false;
        input.oninput = () => {
          const dirty = inputs.some((control, i) => control.value.trim() !== plan.fields[i]!.value);
          error.hidden = true;
          hint.textContent = dirty ? '修改尚未应用。请先应用修改或取消，再进行其他操作。' : guidance;
          markDirty(host, dirty);
        };
        label.append(input);
        group.lastElementChild!.append(label);
        return input;
      });
      const error = doc.createElement('p');
      error.setAttribute('role', 'alert');
      error.hidden = true;
      host.append(error);
      actions.prepend(button('apply', '应用修改', () => {
        try {
          const current = mounted.get(host);
          if (!current || current.disabled || current.source !== options.source) return;
          const next = plan.apply(inputs.map(input => input.value));
          if (next !== current.source) current.onApply(next);
          if (mounted.get(host) === current) close();
        } catch (cause) {
          error.hidden = false;
          error.textContent = cause instanceof Error ? cause.message : '无法修改，请直接编辑完整资料。';
        }
      }));
    } catch (cause) {
      hint.textContent = cause instanceof Error && cause.name === 'Error' ? cause.message : '暂时无法读取资料头，请检查完整资料中的 YAML 格式。';
    }
    host.append(actions);
  });
  host.append(open);
}
