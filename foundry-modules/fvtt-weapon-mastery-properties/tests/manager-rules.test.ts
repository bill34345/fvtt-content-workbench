import { describe, expect, test } from 'bun:test';
import {
  buildWeaponPreview,
  configurationFromForm,
  copyOfficialMasteryPreset,
  createWeaponManagerApplicationClass,
} from '../src/manager.ts';
import { officialMasteryRule, parseWeaponConfiguration, type WeaponConfiguration } from '@fvtt-json-generator/contracts/weapon-properties';
import type { WeaponConfigurationOptions } from '../src/adapters/configuration.ts';

function setup(options: { gm?: boolean; dependencies?: () => any } = {}) {
  const weapon = {
    uuid: 'Item.sword',
    id: 'sword',
    name: 'Sword <script>alert(1)</script>',
    type: 'weapon',
    system: { damage: { base: { formula: '1d6 + @mod' } } },
  };
  const worldWeapon = { uuid: 'Item.world', id: 'world', name: 'World axe', type: 'weapon', system: { damage: { base: { formula: '1d8' } } } };
  const actor = { uuid: 'Actor.hero', id: 'hero', name: 'Hero', items: [weapon] };
  const calls: Array<[any, WeaponConfiguration | null, WeaponConfigurationOptions | undefined]> = [];
  const errors: string[] = [];
  const configurations = new Map<string, WeaponConfiguration>();
  const api: any = {
    configuration: (item: any) => configurations.get(item.uuid),
    configure: async (item: any, configuration: WeaponConfiguration | null, options?: WeaponConfigurationOptions) => {
      calls.push([item, structuredClone(configuration), options]);
      if (configuration) configurations.set(item.uuid, structuredClone(configuration));
      else configurations.delete(item.uuid);
    },
    dependencies: options.dependencies,
  };
  const globals: any = {
    foundry: { applications: { api: { ApplicationV2: class { async render() { return this; } } } } },
    game: {
      user: { isGM: options.gm !== false, targets: new Set() },
      items: { contents: [worldWeapon] },
    },
    canvas: { tokens: { controlled: [{ actor }] } },
    ui: { notifications: { error: (message: string) => errors.push(message) } },
  };
  const Application = createWeaponManagerApplicationClass(api, globals);
  const manager: any = new Application({ api });
  return { api, actor, weapon, worldWeapon, calls, errors, globals, Application, manager };
}

describe('weapon mastery manager configuration', () => {
  test('saves a typed mastery and one Deadly property without a JSON editor', async () => {
    const { calls, Application, manager } = setup();

    await Application.onSubmit.call(manager, undefined, undefined, { object: {
      itemUuid: 'Item.sword', enabled: 'on', mastery: 'dnd2024.slow', grantMastery: 'on',
      propertyKind: 'deadly', propertyDice: '2', propertyDie: '8',
    } });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.[1]).toMatchObject({ enabled: true, mastery: 'dnd2024.slow', grantMastery: true });
    expect(calls[0]?.[1]?.rules).toEqual([expect.objectContaining({ kind: 'deadly', params: { dice: 2, die: 8 } })]);
    expect(parseWeaponConfiguration(calls[0]?.[1])).not.toBeNull();
  });

  test('opens a weapon directly and saves only that document even with another target selected', async () => {
    const { api, actor, weapon, worldWeapon, calls, Application, globals } = setup();
    globals.game.user.targets.add({ actor: { uuid: 'Actor.target', items: [worldWeapon] } });
    const manager = new Application({ api, item: { ...weapon, actor } });
    const context = await manager._prepareContext();
    expect(context.fixedItem).toBe(true);
    expect(context.selectedItem.item.actor).toBe(actor);

    await Application.onSubmit.call(manager, undefined, undefined, { object: { itemUuid: worldWeapon.uuid } });
    expect(calls).toHaveLength(0);
    await Application.onSubmit.call(manager, undefined, undefined, { object: {
      itemUuid: weapon.uuid, enabled: true, mastery: 'null', propertyKind: 'fatal', propertyDie: 10,
    } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0].uuid).toBe(weapon.uuid);
    expect(calls[0]?.[1]?.mastery).toBeNull();
    const reopened = await new Application({ api, item: weapon })._prepareContext();
    expect(reopened.masteryOptions.find((option: any) => option.selected)?.value).toBe('null');
  });

  test('saves Deadly directly and reopens it as the selected weapon automation', async () => {
    const { api, weapon, calls, Application } = setup();
    const scimitar = {
      ...weapon,
      name: '弯刀 Scimitar',
      system: { ...weapon.system, mastery: 'nick' },
    };
    const manager = new Application({ api, item: scimitar });
    await Application.onSubmit.call(manager, undefined, undefined, { object: {
      itemUuid: scimitar.uuid, automation: 'deadly', propertyDice: '1', propertyDie: '8',
      mastery: 'native', grantMastery: true, propertyKind: 'none',
    } });
    expect(calls).toEqual([[scimitar, expect.objectContaining({
      enabled: true, mastery: null, grantMastery: false,
      rules: [expect.objectContaining({ kind: 'deadly', params: { dice: 1, die: 8 } })],
    }), { replaceNativeMastery: true }]]);
    const savedItem = {
      ...scimitar,
      system: { ...scimitar.system, mastery: '' },
      flags: { 'fvtt-weapon-mastery-properties': { replacedNativeMastery: 'nick' } },
    };
    expect((await manager._prepareContext()).manual).toBe(true);
    const reopened = await new Application({ api, item: savedItem })._prepareContext();
    expect(reopened.quickProperties.find((option: any) => option.selected)?.kind).toBe('deadly');
    expect(reopened.manual).toBe(false);
    expect(reopened.preview.criticalFormula).toBe('2d6 + @mod + 1d8');
  });

  test('uses controlled tokens for the picker without falling back to an arbitrary world weapon', async () => {
    const { api, globals, worldWeapon, Application, weapon } = setup();
    globals.game.user.targets.add({ actor: { uuid: 'Actor.target', items: [worldWeapon] } });
    const context = await new Application({ api })._prepareContext();
    expect(context.selectedItem.item).toBe(weapon);
    globals.canvas.tokens.controlled = [];
    const empty = await new Application({ api })._prepareContext();
    expect(empty.items).toHaveLength(1);
    expect(empty.emptySelection).toBe(true);
    expect(empty.buttons).toEqual([]);
  });

  test('explicitly disabling a weapon and returning to automatic use are distinct choices', async () => {
    const { calls, Application, manager, weapon } = setup();
    expect((await manager._prepareContext()).automatic).toBeTrue();

    await Application.onSubmit.call(manager, undefined, undefined, { object: {
      itemUuid: weapon.uuid, automation: 'off',
    } });
    expect(calls[0]?.[1]).toMatchObject({ enabled: false });
    expect((await manager._prepareContext()).off).toBeTrue();

    await Application.onSubmit.call(manager, undefined, undefined, { object: {
      itemUuid: weapon.uuid, automation: 'automatic',
    } });
    expect(calls[1]?.[1]).toBeNull();
    expect(calls[1]?.[2]).toEqual({ replaceNativeMastery: false });
    expect((await manager._prepareContext()).automatic).toBeTrue();
  });

  test('blocks non-GM writes before calling the runtime facade', async () => {
    const { calls, errors, Application, manager } = setup({ gm: false });

    await Application.onSubmit.call(manager, undefined, undefined, { object: {
      itemUuid: 'Item.sword', enabled: 'on', mastery: 'native', grantMastery: false, propertyKind: 'none',
    } });

    expect(calls).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('GMs');
  });

  test('copies an immutable official preset into a namespaced rule and preserves a hostile label as text', async () => {
    const official = officialMasteryRule('graze');
    const label = '<img src=x onerror=alert(1)>';
    const copy = copyOfficialMasteryPreset('graze', label);

    expect(copy.ruleId).toMatch(/^homebrew\.graze\./);
    expect(copy.ruleId).not.toBe(official.ruleId);
    expect(copy.label).toBe(label);
    (copy.params as any).distance = 99;
    expect(official.params).toEqual({});

    const template = await Bun.file(new URL('../src/templates/weapon-manager.hbs', import.meta.url)).text();
    expect(template).not.toContain('{{{');
    expect(template).not.toContain('<textarea');
  });

  test('keeps only one added property when changing Deadly to Fatal', () => {
    const deadly = configurationFromForm({ enabled: true, mastery: 'native', grantMastery: false, propertyKind: 'deadly', propertyDice: 2, propertyDie: 8 });
    const fatal = configurationFromForm({ enabled: true, mastery: 'native', grantMastery: false, propertyKind: 'fatal', propertyDie: 10 }, deadly);

    expect(deadly.rules.filter((rule) => !['cleave', 'graze', 'nick', 'push', 'sap', 'slow', 'topple', 'vex'].includes(rule.kind))).toHaveLength(1);
    expect(fatal.rules.filter((rule) => !['cleave', 'graze', 'nick', 'push', 'sap', 'slow', 'topple', 'vex'].includes(rule.kind))).toEqual([
      expect.objectContaining({ kind: 'fatal', params: { dice: 1, die: 10 } }),
    ]);
  });

  test('surfaces dependency readiness errors and prevents saving while dependencies are unavailable', async () => {
    const fixture = setup({ dependencies: () => ({ ready: false, missing: [{ id: 'fvtt-custom-conditions', message: 'API 0.1.1 is required' }] }) });
    const context = await fixture.manager._prepareContext();
    expect(context.dependency).toEqual({ ready: false, issues: ['API 0.1.1 is required'] });

    await fixture.Application.onSubmit.call(fixture.manager, undefined, undefined, { object: {
      itemUuid: 'Item.sword', enabled: 'on', mastery: 'native', grantMastery: false, propertyKind: 'none',
    } });
    expect(fixture.calls).toHaveLength(0);
    expect(fixture.errors[0]).toContain('API 0.1.1 is required');
  });

  test('renders ordinary and critical formulas in human terms for Fatal', () => {
    const config = configurationFromForm({ enabled: true, mastery: 'native', grantMastery: false, propertyKind: 'fatal', propertyDie: 10 });
    const preview = buildWeaponPreview({ system: { damage: { base: { formula: '1d6 + @mod' } } } }, config);

    expect(preview.ordinary).toContain('Ordinary hit: 1d6 + @mod');
    expect(preview.critical).toContain('Critical hit: 2d10 + @mod + 1d10');
  });
});
