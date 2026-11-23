import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { addItemSheetMasteryOptions } from '../src/item-sheet.ts';
import { configurationFromForm, type WeaponMasteryPropertiesApi } from '../src/manager.ts';

test('the native sheet offers house rules beside official options without submitting them as dnd5e values', async () => {
  const { window } = new JSDOM(`<form>
    <label for="mastery">精通</label>
    <select name="system.mastery" id="mastery">
      <option value=""></option>
      <option value="nick" selected>迅击</option>
      <option value="vex">侵扰</option>
      <option value="brutal">Brutal</option>
    </select>
  </form>`);
  const form = window.document.querySelector('form')!;
  const item = { system: { mastery: 'nick' } };
  const writes: Parameters<WeaponMasteryPropertiesApi['configure']>[] = [];
  const api: WeaponMasteryPropertiesApi = {
    configuration: () => null,
    configure: (...args) => { writes.push(args); },
  };
  addItemSheetMasteryOptions(form, item, api, {});
  addItemSheetMasteryOptions(form, item, api, {});
  const picker = form.querySelector<HTMLSelectElement>('#mastery')!;
  expect(Array.from(picker.options, (option) => option.value)).toEqual([
    '', 'nick', 'vex', 'wmp:deadly', 'wmp:fatal', 'wmp:criticalBleeding', 'brutal',
  ]);
  const nativeChanges: string[] = [];
  form.addEventListener('change', () => {
    const value = String(new window.FormData(form).get('system.mastery'));
    nativeChanges.push(value);
    item.system.mastery = value;
  });

  picker.value = 'vex';
  picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  expect(nativeChanges).toEqual(['vex']);

  picker.value = 'wmp:deadly';
  picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(nativeChanges).toEqual(['vex']);
  expect(writes).toEqual([[item, expect.objectContaining({
    enabled: true, mastery: null, rules: [expect.objectContaining({ kind: 'deadly', params: { dice: 1, die: 8 } })],
  }), { replaceNativeMastery: true }]]);
  expect(new window.FormData(form).get('system.mastery')).toBe('vex');
  window.close();
});

test('the native picker shows the saved WMP choice and can select a different native mastery', async () => {
  const { window } = new JSDOM(`<form><select name="system.mastery">
    <option value="" selected></option><option value="nick">迅击</option><option value="vex">侵扰</option>
  </select></form>`);
  const form = window.document.querySelector('form')!;
  const item = { system: { mastery: '' }, flags: { 'fvtt-weapon-mastery-properties': { replacedNativeMastery: 'nick' } } };
  const writes: Parameters<WeaponMasteryPropertiesApi['configure']>[] = [];
  addItemSheetMasteryOptions(form, item, {
    configuration: () => configurationFromForm({ enabled: true, mastery: 'null', propertyKind: 'deadly' }),
    configure: (...args) => { writes.push(args); },
  }, {});
  const picker = form.querySelector<HTMLSelectElement>('[data-wmp-mastery-picker]')!;
  expect(picker.value).toBe('wmp:deadly');
  picker.value = 'vex';
  picker.dispatchEvent(new window.Event('change', { bubbles: true }));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(writes).toEqual([[item, null, { nativeMastery: 'vex' }]]);
  window.close();
});
