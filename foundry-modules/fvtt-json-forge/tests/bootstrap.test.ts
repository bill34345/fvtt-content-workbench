import { describe, expect, test } from 'bun:test';
import { initializeForgeModule } from '../src/index';
import { clearApiKey, clientSettingsProfileId, readClientSettings, saveClientSettings } from '../src/settings';

describe('FVTT JSON Forge bootstrap and client settings', () => {
  test('canvasReady registers the damage bridge before an encounter controller can register post-damage hooks', () => {
    const callbacks = new Map<string, Array<{ id: number; fn: (...args: any[]) => unknown }>>();
    const once = new Map<string, () => void>();
    let nextId = 0;
    const hooks = {
      on: (name: string, fn: (...args: any[]) => unknown) => {
        const id = ++nextId;
        callbacks.set(name, [...(callbacks.get(name) ?? []), { id, fn }]);
        return id;
      },
      once: (name: string, fn: () => void) => once.set(name, fn),
    };
    const environment: any = {
      Hooks: hooks,
      game: { version: '14.368', system: { id: 'dnd5e', version: '6.0.6' }, user: { id: 'player', isGM: false }, users: { activeGM: { id: 'gm' } } },
      canvas: { ready: true },
    };
    initializeForgeModule(environment);
    callbacks.get('canvasReady')?.[0]?.fn(); // Core draws the canvas before firing ready.
    const bridgePostId = callbacks.get('dnd5e.applyDamage')?.[0]?.id;
    expect(bridgePostId).toBeNumber();
    const controllerPostId = hooks.on('dnd5e.applyDamage', () => undefined);
    expect(bridgePostId!).toBeLessThan(controllerPostId);
    once.get('ready')?.();
    expect(callbacks.get('dnd5e.applyDamage')).toHaveLength(2); // no duplicate bridge registration
  });
  test('registers a restricted real ApplicationV2 subclass and a GM-only API', () => {
    class ApplicationV2 {}
    const hooks = new Map<string, () => void>();
    const menus: Array<Record<string, unknown>> = [];
    const worldSettings: Array<[string, string, Record<string, unknown>]> = [];
    const module = { api: undefined as unknown };
    const environment = {
      Hooks: { once: (name: string, callback: () => void) => hooks.set(name, callback) },
      foundry: {
        applications: {
          api: {
            ApplicationV2,
            HandlebarsApplicationMixin: (Base: any) => class extends Base {},
          },
        },
      },
      game: {
        version: '14.370',
        system: { id: 'dnd5e', version: '6.0.6' },
        user: { isGM: true },
        modules: { get: (id: string) => id === 'fvtt-json-forge' ? module : undefined },
        settings: {
          register: (id: string, key: string, definition: Record<string, unknown>) => worldSettings.push([id, key, definition]),
          registerMenu: (_id: string, _key: string, definition: Record<string, unknown>) => menus.push(definition),
        },
      },
      ui: { notifications: { warn: () => undefined } },
      console: { error: () => undefined },
    };

    initializeForgeModule(environment);
    hooks.get('init')?.();
    hooks.get('ready')?.();

    expect(menus).toHaveLength(1);
    expect(menus.map((menu) => menu.name)).toEqual(['Forge · AI 连接']);
    expect(menus.every((menu) => menu.restricted === true)).toBe(true);
    expect(menus.every((menu) => (menu.type as any).prototype instanceof ApplicationV2)).toBe(true);
    expect(worldSettings).toEqual([['fvtt-json-forge', 'archiveFolders',
      expect.objectContaining({ scope: 'world', default: {}, config: false, restricted: true }),
    ], ...['repeatSavePrompts','repeatSaveNotifyGM'].map((key):[string,string,Record<string,unknown>]=>['fvtt-json-forge',key,
      expect.objectContaining({scope:'world',config:true,default:true})])]);
    expect(module.api).toBeDefined();
  });

  test('keeps AI credentials in client storage only and clears them explicitly', () => {
    const values = new Map<string, string>();
    const storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    } as Storage;

    const saved = saveClientSettings({ endpoint: 'https://example.test/v1', model: 'extractor', reviewModel: 'reviewer', apiKey: 'secret-key', persistApiKey: true }, storage);
    expect(saved.apiKey).toBe('secret-key');
    expect(saved.persistApiKey).toBe(true);
    expect(readClientSettings(storage).apiKey).toBe('secret-key');
    expect(JSON.parse(values.get('fvtt-json-forge.client-settings')!).apiKey).toBe('secret-key');

    expect(clearApiKey(storage).apiKey).toBe('');
    expect(clearApiKey(storage).persistApiKey).toBe(false);
    expect(readClientSettings(storage).apiKey).toBe('');
    expect(readClientSettings(undefined)).toMatchObject({ endpoint: '', model: '', reviewModel: '', apiKey: '', persistApiKey: false });
  });

  test('does not persist an API Key unless the user opts in, and fails closed for legacy records', () => {
    const values = new Map<string, string>();
    const storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    } as Storage;

    const transient = saveClientSettings({ endpoint: 'https://example.test/v1', model: 'extractor', apiKey: 'transient-key' }, storage);
    expect(transient.apiKey).toBe('transient-key');
    expect(transient.persistApiKey).toBe(false);
    expect(JSON.parse(values.get('fvtt-json-forge.client-settings')!).apiKey).toBe('');
    expect(readClientSettings(storage).apiKey).toBe('');

    values.set('fvtt-json-forge.client-settings', JSON.stringify({ endpoint: 'https://example.test/v1', model: 'extractor', apiKey: 'legacy-key' }));
    expect(readClientSettings(storage)).toMatchObject({ apiKey: '', persistApiKey: false });
  });

  test('keeps persisted keys isolated by provider connection profile', () => {
    const values = new Map<string, string>();
    const storage = {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => [...values.keys()][index] ?? null,
      removeItem: (key: string) => { values.delete(key); },
      setItem: (key: string, value: string) => { values.set(key, value); },
    } as Storage;

    const deepSeek = saveClientSettings({
      providerId: 'deepseek', endpoint: 'https://api.deepseek.com', protocol: 'openai-chat',
      model: 'deepseek-chat', apiKey: 'deepseek-key', persistApiKey: true,
    }, storage);
    expect(deepSeek.apiKey).toBe('deepseek-key');
    expect(readClientSettings(storage).providerId).toBe('deepseek');

    const openAi = saveClientSettings({
      providerId: 'openai', endpoint: 'https://api.openai.com/v1', protocol: 'openai-responses',
      model: 'gpt-4.1-mini', apiKey: 'openai-key', persistApiKey: true,
    }, storage);
    expect(openAi.apiKey).toBe('openai-key');
    const stored = JSON.parse(values.get('fvtt-json-forge.client-settings')!);
    expect(stored.savedApiKeys[clientSettingsProfileId(deepSeek)]).toBe('deepseek-key');
    expect(stored.savedApiKeys[clientSettingsProfileId(openAi)]).toBe('openai-key');
  });

  test('retries menu registration at ready when ApplicationV2 was unavailable during init', () => {
    class ApplicationV2 {}
    const callbacks = new Map<string, Array<() => void>>();
    const menus: Array<Record<string, unknown>> = [];
    const module = { api: undefined as unknown };
    const environment: any = {
      Hooks: { once: (name: string, callback: () => void) => callbacks.set(name, [...(callbacks.get(name) ?? []), callback]) },
      foundry: {},
      game: {
        version: '14.370',
        system: { id: 'dnd5e', version: '6.0.6' },
        user: { isGM: true },
        modules: { get: (id: string) => id === 'fvtt-json-forge' ? module : undefined },
        settings: { registerMenu: (_id: string, _key: string, definition: Record<string, unknown>) => menus.push(definition) },
      },
      ui: { notifications: { warn: () => undefined } },
      console: { error: () => undefined },
    };

    initializeForgeModule(environment);
    callbacks.get('init')?.forEach((callback) => callback());
    environment.foundry.applications = {
      api: {
        ApplicationV2,
        HandlebarsApplicationMixin: (Base: any) => class extends Base {},
      },
    };
    callbacks.get('ready')?.forEach((callback) => callback());

    expect(menus).toHaveLength(1);
    expect(module.api).toBeDefined();
  });
});
