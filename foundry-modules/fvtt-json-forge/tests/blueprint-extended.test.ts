import { afterEach, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { ManagedForgeSourceLibrary, MemoryForgeSourceLibraryStore } from '@fvtt-json-generator/forge-browser-runtime/source-library';
import { parseCreatureBlueprintSource } from '@fvtt-json-generator/forge-browser-runtime/creature-blueprint';
import { createForgeActorApplicationClass } from '../src/application';

const template = readFileSync('foundry-modules/fvtt-json-forge/src/templates/forge-actor.hbs', 'utf8');
let dom: JSDOM;
afterEach(() => dom.window.close());

async function workbench() {
  dom = new JSDOM(template, { url: 'https://forge.test/' });
  const root = dom.window.document.querySelector('form')!;
  const library = new ManagedForgeSourceLibrary(new MemoryForgeSourceLibraryStore());
  const errors: string[] = [];
  const Application = createForgeActorApplicationClass({
    game: { version: '14.370', system: { id: 'dnd5e', version: '6.0.6' }, user: { id: 'gm', isGM: true }, world: { id: 'world' } },
    foundry: { applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: (base: any) => base,
      DialogV2: { confirm: async () => false } } } },
    ui: { notifications: { info() {}, error: (message: string) => errors.push(message) } },
    window: dom.window as any, sourceLibrary: library,
  });
  const app = new Application();
  app.element = root;
  app._onRender({}, {});
  const fire = (input: HTMLElement, name = 'input') => input.dispatchEvent(new dom.window.Event(name, { bubbles: true }));
  const mode = root.querySelector<HTMLSelectElement>('[name="mode"]')!;
  mode.value = 'blueprint';
  fire(mode, 'change');
  await new Promise(resolve => setTimeout(resolve, 0));
  const click = (query: string) => root.querySelector<HTMLButtonElement>(query)!.click();
  const button = (action: string) => click('[data-action="blueprint-' + action + '"]');
  const cards = () => [...root.querySelectorAll<HTMLElement>('[data-blueprint-component]')];
  const field = (i: number, key: string) => cards()[i]!.querySelector<HTMLInputElement>('[data-blueprint-field="' + key + '"]')!;
  const edit = (i: number, key: string, value: string) => {
    const input = field(i, key);
    input.value = value;
    fire(input, input.tagName === 'SELECT' ? 'change' : 'input');
  };
  return { root, app, library, errors, click, button, cards, field, edit, fire };
}

test('blueprint editor keeps mixed defenses and new ability kinds across save, reopen and native conversion', async () => {
  const { root, app, errors, library, button, edit, field, click } = await workbench();
  click('[data-defense="resistances"][value="fire"]');
  click('[data-defense="vulnerabilities"][value="fire"]');
  click('[data-defense="immunities"][value="cold"]');
  click('[data-blueprint-tab="abilities"]');
  button('add-trait');
  edit(1, 'name', '古老记忆');
  edit(1, 'description', '记得海底城市的旧名。\n文字 <img src=x> 只作说明。');
  button('add-utility');
  edit(2, 'name', '警告');
  edit(2, 'description', '向同伴发出警报。');
  edit(2, 'activation', 'reaction');
  edit(2, 'trigger', '盟友受到攻击时');
  edit(2, 'recovery', 'shortRest');
  edit(2, 'usesMax', '2');
  edit(0, 'activation', 'bonus');
  edit(0, 'recovery', 'recharge');
  edit(0, 'recharge', '5');
  expect(root.querySelector('[data-statblock]')?.textContent).toContain('盟友受到攻击时');
  expect(root.querySelector('[data-statblock]')?.textContent).toContain('伤害抗性');
  expect(root.querySelector('[data-statblock] img')).toBeNull();
  expect(app.hasUnsavedBlueprint()).toBe(true);
  await app.saveBlueprintToLibrary(root);
  const entry = (await library.load()).sources[0];
  expect(entry, errors.join('\n')).toBeDefined();
  const source = entry!.rawSource;
  expect(parseCreatureBlueprintSource(source)).toMatchObject({
    resistances: ['fire'], immunities: ['cold'], vulnerabilities: ['fire'],
    components: [{ type: 'attack', activation: 'bonus', recharge: 5 }, { type: 'trait', name: '古老记忆' },
      { type: 'utility', activation: 'reaction', trigger: '盟友受到攻击时', uses: { max: 2, period: 'shortRest' } }],
  });
  expect(app.hasUnsavedBlueprint()).toBe(false);
  app.clear(root);
  expect(app.loadStandardSource(source, '守卫', true)).toBe(true);
  expect(field(1, 'description').value).toContain('\n文字 <img src=x>');
  expect(field(2, 'recovery').value).toBe('shortRest');
  expect(field(2, 'trigger').value).toBe('盟友受到攻击时');
  expect(field(0, 'recharge').value).toBe('5');
  expect(app.prepareBlueprintSource(root)).toBe(source);
  await app.generate(root);
  const actor = app.response?.result?.artifact;
  expect(actor, errors.join('\n')).toBeDefined();
  expect(actor.system.traits.dr.value).toContain('fire');
  expect(actor.system.traits.di.value).toContain('cold');
  expect(actor.system.traits.dv.value).toContain('fire');
  const preview = root.querySelector('[data-statblock]')!;
  expect(preview.querySelector('[data-section="bonus"]')).not.toBeNull();
  expect(preview.querySelector('[data-section="reactions"]')?.textContent).toContain('盟友受到攻击时');
  expect(preview.querySelector('[data-section="traits"]')?.textContent).toContain('古老记忆');
});

test('a derived reaction restores its failed-save effects, resource changes and defenses through source round trips', async () => {
  const { root, app, edit, button, click, field, fire } = await workbench();
  const variantName = root.querySelector<HTMLInputElement>('[name="blueprintVariantName"]')!;
  variantName.value = '回声 Echo';
  fire(variantName);
  button('derive');
  click('[data-defense="resistances"][value="psychic"]');
  click('[data-blueprint-tab="abilities"]');
  button('add-save');
  for (const [key, value] of Object.entries({
    activation: 'reaction', trigger: '看见敌人施法时', name: '风暴 Storm', dc: '16', ability: 'wis', damageFormula: '2d6',
    damageType: 'thunder', onSave: 'full', failureStatus: 'prone', recovery: 'dawn', usesMax: '3',
  })) edit(1, key, value);
  const source = app.prepareBlueprintSource(root);
  expect(parseCreatureBlueprintSource(source).lineage?.changes.some(change => change.path === '/resistances')).toBe(true);
  app.clear(root);
  expect(app.loadStandardSource(source, '回声 Echo', true)).toBe(true);
  expect(field(1, 'failureStatus').value).toBe('prone');
  expect(field(1, 'onSave').value).toBe('full');
  expect(field(1, 'usesMax').value).toBe('3');
  expect(app.prepareBlueprintSource(root)).toBe(source);
  edit(1, 'dc', '17');
  await app.generate(root);
  const entry = app.response.result.artifact.items.find((item: any) => item.name === '风暴 Storm');
  const action = Object.values(entry.system.activities)[0] as any;
  expect(action.save).toMatchObject({ ability: ['wis'], dc: { formula: '17' } });
  expect(action.damage.onSave).toBe('full');
  expect(action.effects).toMatchObject([{ onSave: false }]);
  expect(entry.system.uses).toMatchObject({ max: '3', recovery: [{ period: 'dawn' }] });
});

test('copies and moves components without sharing edits, preserves selection and prompts before clearing edits', async () => {
  const { root, app, field, cards, edit, click } = await workbench();
  click('[data-blueprint-tab="abilities"]');
  click('[data-blueprint-copy]');
  expect(cards()).toHaveLength(2);
  expect(field(1, 'damageType').value).toBe('piercing');
  expect(field(1, 'name')).toBe(root.ownerDocument.activeElement as HTMLInputElement);
  edit(1, 'name', '副手');
  expect(field(0, 'name').value).toBe('Spear');
  cards()[1]!.querySelector<HTMLButtonElement>('[data-blueprint-up]')!.click();
  expect(field(0, 'name').value).toBe('副手');
  expect(parseCreatureBlueprintSource(app.prepareBlueprintSource(root)).components[0]?.name).toBe('副手');
  click('[data-action="clear"]');
  await Promise.resolve();
  expect(cards()).toHaveLength(2);
  expect(app.hasUnsavedBlueprint()).toBe(true);
  click('[data-blueprint-down]');
  expect(field(0, 'name').value).toBe('Spear');
});

test('reports component and field in Chinese, opens the right tab and retains the previously generated candidate', async () => {
  const { root, app, edit, field, click } = await workbench();
  await app.generate(root);
  const card = app.response;
  expect(card.result.artifact).toBeDefined();
  edit(0, 'activation', 'reaction');
  click('[data-blueprint-tab="basic"]');
  await app.generate(root);
  expect(app.response).toBe(card);
  expect(root.querySelector<HTMLElement>('[data-blueprint-draft-warning]')!.hidden).toBe(false);
  expect(root.querySelector('[data-error]')!.textContent).toContain('触发');
  expect(field(0, 'trigger').getAttribute('aria-invalid')).toBe('true');
  expect(root.ownerDocument.activeElement).toBe(field(0, 'trigger'));
  edit(0, 'trigger', '敌人进入触及范围');
  edit(0, 'damageFormula', 'abc');
  await app.generate(root);
  expect(field(0, 'damageFormula').getAttribute('aria-invalid')).toBe('true');
  expect(root.querySelector('[data-error]')!.textContent).toContain('伤害公式');
  edit(0, 'damageFormula', '1d8+1');
  await app.generate(root);
  expect(root.querySelector<HTMLElement>('[data-blueprint-draft-warning]')!.hidden).toBe(true);
  expect(app.hasUnsavedBlueprint()).toBe(true);
});
