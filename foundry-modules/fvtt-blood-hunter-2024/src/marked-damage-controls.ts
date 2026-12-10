const MODULE_ID = 'fvtt-blood-hunter-2024';
const EDIT = 'markedDamageEdits';
export const NATIVE_MARKED_TARGET = 'bloodHunterMarkedTarget';
export const SUNDERING_DAMAGE = 'sunderingDamage';
type Doc = Record<string, any>;

function editKey(record: Doc): string {
  const effect = record.effectUuid.split('.').at(-1);
  const target = record.targetUuid.split('.').at(-1);
  return record.kind === 'sundering' ? 'sundering_' + effect + '_' + target : effect + '_' + target;
}

function editPath(record: Doc): string {
  return 'flags.' + MODULE_ID + '.' + EDIT + '.' + editKey(record);
}

export function markedAmount(card: Doc | undefined, record: Doc): number {
  const adjusted = card?.getFlag(MODULE_ID, EDIT)?.[editKey(record)];
  return Number.isSafeInteger(adjusted) && adjusted >= 0 ? adjusted : record.total;
}

function staged(card: Doc | undefined): Doc[] {
  const marks = card?.getFlag(MODULE_ID, 'markedDamage');
  return [
    ...(Array.isArray(marks) ? marks.filter(record => record.primary === true) : []),
    ...sunderingDamageRecords(card),
  ];
}

export function sunderingDamageRecords(card: Doc | undefined): Doc[] {
  const records = card?.getFlag(MODULE_ID, SUNDERING_DAMAGE);
  return Array.isArray(records) ? records.filter(record => record.attackUuid === card?.uuid) : [];
}

function createSection(card: Doc, records: Doc[], root: Doc): HTMLFieldSetElement {
  const section = document.createElement('fieldset');
  section.dataset.markedDamageControls = '';
  const title = document.createElement('legend');
  const labels = new Set(records.map(record => record.kind === 'sundering' ? '分离烙印' : '印记血咒'));
  title.textContent = (labels.size === 1 ? [...labels][0] : '血猎手') + ' · 附伤';
  section.append(title);
  for (const record of records) {
    const label = record.kind === 'sundering' ? '分离烙印' : '印记血咒';
    const row = document.createElement('label');
    row.className = 'form-group flexrow';
    const text = document.createElement('span');
    const type = root.game.i18n.localize(root.CONFIG.DND5E.damageTypes[record.type]?.label ?? record.type);
    text.textContent = (labels.size > 1 ? label + ' · ' : '') + record.targetName + ' · ' + type + ' · 血法骰 ' + record.formula + ' = ' + record.total;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.step = '1';
    input.required = true;
    input.name = 'marked-' + editKey(record);
    input.value = String(markedAmount(card, record));
    input.setAttribute('aria-label', label === '印记血咒' ? '印记附伤 · ' + record.targetName : '分离烙印附伤 · ' + record.targetName);
    input.style.flex = '0 0 4rem';
    row.append(text, input);
    section.append(row);
  }
  return section;
}

export function includeInDamageConfiguration(card: Doc | undefined, dialog: Doc, root: Doc): void {
  const records = staged(card);
  if (!card || !records.length || !root.game.user.isGM) return;
  const Native = dialog.applicationClass ?? root.CONFIG.Dice.DamageRoll.DefaultConfigurationDialog;
  let submitted: Doc | undefined;

  // Extend this roll's configuration instance through dnd5e's dialog class option.
  dialog.configure = true;
  dialog.applicationClass = class extends Native {
    _onRender(context: Doc, options: Doc): void {
      super._onRender(context, options);
      const form = this.form as HTMLFormElement;
      const buttons = form?.querySelector('.dialog-buttons');
      if (!buttons || form.querySelector('[data-marked-damage-controls]')) return;
      buttons.before(createSection(card, records, root));
    }

    _finalizeRolls(action: string): Doc[] {
      submitted = Object.fromEntries(records.map(record => {
        const input = this.form.elements.namedItem('marked-' + editKey(record)) as HTMLInputElement;
        const value = input?.valueAsNumber;
        return [editPath(record), Number.isSafeInteger(value) && value >= 0 ? value : markedAmount(card, record)];
      }));
      return super._finalizeRolls(action);
    }

    static async configure(config: Doc, options: Doc, message: Doc): Promise<Doc[]> {
      const rolled = await super.configure(config, options, message);
      if (rolled?.length && submitted) await card!.update(submitted);
      return rolled;
    }
  };
}

export function registerNativeMarkedDamage(root: Doc, report: (error: unknown) => void): void {
  root.Hooks.on('dnd5e.preCalculateDamage', (actor: Doc, parts: Doc[], options: Doc) => {
    const fromTray = options[NATIVE_MARKED_TARGET];
    const targetUuid = fromTray ?? options.midi?.targetUuid;
    const uuid = options.midi?.itemCardUuid;
    const card = options.originatingMessage ?? (uuid && root.fromUuidSync(uuid, { strict: false }));
    if (!targetUuid || !card?.getFlag) return;
    const target = root.fromUuidSync(targetUuid, { strict: false });
    if (target?.actor?.uuid !== actor.uuid) return;
    const defaultDamage = fromTray || parts.some(part => part.midiCategory === 'defaultDamage');
    if (!defaultDamage) return;
    for (const record of fromTray ? staged(card) : sunderingDamageRecords(card)) {
      if (record.targetUuid !== targetUuid) continue;
      const value = markedAmount(card, record);
      if (!value) continue;
      const matching = parts.find(part => part.type === record.type && (fromTray || part.midiCategory === 'defaultDamage'));
      // dnd5e rounds resistance per damage entry, so use the weapon's existing entry.
      if (matching) matching.value += value;
      else parts.push({ type: record.type, value, properties: new Set(), ...(fromTray ? {} : { midiCategory: 'defaultDamage' }) });
      if (record.kind === 'sundering') options.bloodHunterSunderingIncluded = true;
    }
  });

  root.Hooks.on('dnd5e.renderChatMessage', (card: Doc, html: HTMLElement) => {
    const records = staged(card);
    if (!card.isContentVisible || !records.length) return;
    const tray = html.querySelector('midi-damage-application[data-damage-type="defaultDamage"]') as (HTMLElement & Doc) | null;
    if (!tray) return;
    function refreshMarkedTray(): void {
      if (!tray?.isConnected || !tray.targetList) return;
      const apply = tray.querySelector<HTMLButtonElement>('.apply-button');
      if (!apply) return;
      const options = tray.targetList.querySelectorAll('option') as NodeListOf<HTMLOptionElement>;
      const visible = new Set(Array.from(options, option => option.value));
      const included = records.filter(record => visible.has(record.targetUuid) && (!record.gmOnly || root.game.user.isGM));
      let changed = false;
      for (const record of included) {
        const targetOptions = tray.getTargetOptions(record.targetUuid);
        if (targetOptions[NATIVE_MARKED_TARGET] === record.targetUuid) continue;
        targetOptions[NATIVE_MARKED_TARGET] = record.targetUuid;
        changed = true;
      }
      if (changed) tray.targetList.buildTargetsList();
      if (!included.length || !root.game.user.isActiveGM || tray.querySelector('[data-marked-damage-controls]')) return;
      const section = createSection(card, included, root);
      apply.before(section);
      for (const [index, record] of included.entries()) {
        const input = section.querySelectorAll('input')[index]!;
        input.addEventListener('change', async () => {
          const value = input.valueAsNumber;
          if (!Number.isSafeInteger(value) || value < 0) {
            input.value = String(markedAmount(card, record));
            return;
          }
          const disabled = apply.disabled;
          apply.disabled = true;
          try {
            await card.update({ [editPath(record)]: value });
            if (tray.isConnected) tray.targetList.buildTargetsList();
          } catch (error) {
            input.value = String(markedAmount(card, record));
            report(error);
          } finally {
            apply.disabled = disabled;
          }
        });
      }
    }
    // A hidden card builds its recorded targets only after it enters the chat viewport.
    tray.addEventListener('recorded-targets:build', refreshMarkedTray, { capture: true });
    requestAnimationFrame(refreshMarkedTray);
  });
}
