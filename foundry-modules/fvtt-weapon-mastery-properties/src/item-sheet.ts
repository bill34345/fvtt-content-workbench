import { defaultWeaponConfiguration, isWeaponMasteryId } from '@fvtt-json-generator/contracts/weapon-properties';
import { readReplacedNativeMastery } from './adapters/configuration.ts';
import { HOUSE_RULE_KINDS } from './constants.ts';
import { localizeWmp } from './localization.ts';
import { configurationFromForm, propertyDisplayLabel, type WeaponMasteryPropertiesApi } from './manager.ts';

const HOUSE_OPTION_PREFIX = 'wmp:';

export function addItemSheetMasteryOptions(
  html: HTMLElement,
  item: any,
  api: WeaponMasteryPropertiesApi,
  globals: any = globalThis,
): void {
  const native = html.querySelector<HTMLSelectElement>('select[name="system.mastery"]');
  if (!native || native.disabled || native.dataset.wmpBound !== undefined) return;
  const picker = native.cloneNode(true) as HTMLSelectElement;
  const doc = native.ownerDocument;
  const house = doc.createElement('optgroup');
  house.label = localizeWmp(globals, 'FVTTWMP.Manager.ItemSheetHouseRules', 'WMP house rules');
  for (const kind of HOUSE_RULE_KINDS) {
    const option = doc.createElement('option');
    option.value = HOUSE_OPTION_PREFIX + kind;
    option.textContent = propertyDisplayLabel(kind, globals);
    house.append(option);
  }
  const extra = Array.from(picker.options)
    .find((option) => option.parentElement === picker && option.value && !isWeaponMasteryId(option.value));
  picker.insertBefore(house, extra ?? null);
  // Keep native form submission on the real dnd5e value.
  picker.removeAttribute('name');
  picker.dataset.wmpMasteryPicker = '';
  native.removeAttribute('id');
  native.dataset.wmpBound = '';
  native.hidden = true;
  native.after(picker);

  const syncSelection = (): void => {
    native.value = item._source?.system?.mastery ?? item.system?.mastery ?? '';
    const configuration = api.configuration(item);
    const property = configuration?.enabled && readReplacedNativeMastery(item) !== undefined
      && configuration.rules.find((rule) => HOUSE_RULE_KINDS.some((kind) => kind === rule.kind));
    picker.value = property ? HOUSE_OPTION_PREFIX + property.kind : native.value;
  };

  syncSelection();
  picker.addEventListener('change', async (event) => {
    event.stopPropagation();
    const selected = picker.value;
    const kind = HOUSE_RULE_KINDS.find((candidate) => selected === HOUSE_OPTION_PREFIX + candidate);
    if (!kind && readReplacedNativeMastery(item) === undefined) {
      native.value = selected;
      native.dispatchEvent(new doc.defaultView!.Event('change', { bubbles: true }));
      return;
    }
    picker.disabled = true;
    try {
      if (kind) {
        const dependencies = await api.dependencies?.();
        if (dependencies && !dependencies.ready) {
          throw new Error(localizeWmp(globals, 'FVTTWMP.Manager.DependencyMissing', 'Required modules are not ready.'));
        }
        const configuration = configurationFromForm({
          enabled: true, mastery: 'null', grantMastery: false, propertyKind: kind,
        }, api.configuration(item) ?? defaultWeaponConfiguration());
        await api.configure(item, configuration, { replaceNativeMastery: true });
      } else {
        await api.configure(item, null, { nativeMastery: selected });
      }
    } catch (error) {
      globals.ui?.notifications?.error?.(error instanceof Error ? error.message : String(error));
    } finally {
      syncSelection();
      picker.disabled = false;
    }
  });
}
