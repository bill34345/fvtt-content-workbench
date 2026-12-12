import { expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import type { GearActivity } from '@fvtt-json-generator/forge-browser-runtime/gear';
import { pickGearLink, verifyGearLinks } from '../src/gearLinks';

const worldId = '0000000000000001';
const worldUuid = 'Item.' + worldId;
const packId = 'rules.spells-24';
const packUuid = 'Compendium.' + packId + '.Item.0000000000000002';
const actorUuid = 'Actor.0000000000000003';
const make = (uuid: string, name: string, type: string, rules: string) => ({
  id: uuid.split('.').at(-1)!, uuid, type, name, visible: true, parent: null,
  system: { level: 2, source: { rules } }, _stats: { modifiedTime: 123 },
  testUserPermission: () => true,
});
function setup() {
  const world = make(worldUuid, '开锁术 Knock', 'spell', '2014');
  const spell = make(packUuid, '开锁术 Knock', 'spell', '2024');
  const actor = make(actorUuid, '幻兽 Beast', 'npc', '2024');
  const other = make('Item.0000000000000004', '头冠', 'equipment', '2024');
  const indices: string[][] = [];
  const pack = {
    collection: packId, title: '冒险法术 <img src=x>', documentName: 'Item', visible: true,
    indexFields: new Set(['system.source']), testUserPermission: () => true,
    async getIndex({ fields }: { fields: string[] }) {
      indices.push(fields);
      return { contents: [{ ...spell, _id: spell.id }] };
    },
    async getDocument(id: string) { return id === spell.id ? spell : undefined; },
  };
  const game = {
    version: '14.370', system: { id: 'dnd5e', version: '6.0.6' }, user: { id: 'gm', isGM: true },
    items: new Map([[world.id, world], [other.id, other]]), actors: new Map([[actor.id, actor]]),
    packs: new Map([[packId, pack]]),
  };
  const foundry: any = {
    utils: { fromUuid: async (uuid: string) => [world, spell, actor, other].find(entry => entry.uuid === uuid) },
  };
  const dialog = (choose: (form: HTMLFormElement, window: JSDOM['window']) => Promise<boolean>) => {
    foundry.applications = { api: { DialogV2: { wait: async (options: any) => {
      const dom = new JSDOM('<form>' + options.content + '<button data-action="choose">选择</button></form>');
      try {
        const form = dom.window.document.querySelector('form')!;
        const button = form.querySelector('button[data-action=choose]')!;
        options.render({}, { element: form });
        if (!await choose(form, dom.window)) return null;
        return options.buttons.find((b: any) => b.action === 'choose').callback({}, button);
      } finally { dom.window.close(); }
    } } } };
  };
  const verify = (...activities: Partial<GearActivity>[]) => verifyGearLinks(game, foundry, {
    effects: [], activities: activities.map((entry, i) => ({
      name: '能力' + i, id: String(i), activation: 'action', type: 'cast', ...entry,
    })),
  });
  return { game, foundry, pack, indices, world, spell, actor, dialog, verify };
}

test('world and pack links are resolved exactly and compared in activity order, including upcasting', async () => {
  const { verify, spell } = setup();
  const draft = [{ spellUuid: packUuid, level: 4 }, { type: 'utility' as const },
    { type: 'summon' as const, actorUuid }, { spellUuid: worldUuid }];
  const labels = await verify(...draft);
  expect(labels).toHaveLength(3);
  expect(labels[0]).toContain(packUuid);
  expect(labels[0]).toContain('2024');
  expect(labels[1]).toContain('幻兽');
  expect(labels[2]).toContain('世界');
  expect(labels[2]).toContain('2014');
  spell._stats.modifiedTime++;
  expect(await verify(...draft)).not.toEqual(labels);
});

test('preflight rejects invalid identities, invisible packs, invalid levels, wrong type and lost permission', async () => {
  const { verify, world, game, pack, actor } = setup();
  for (const spellUuid of ['', actorUuid, 'Actor.' + worldId + '.' + worldUuid, worldUuid + '.effects', 'Item.0000000000000004',
    'Compendium.rules.spells-24.Actor.' + worldId]) {
    await expect(verify({ spellUuid })).rejects.toThrow();
  }
  for (const level of [1, 2.5, 10]) await expect(verify({ spellUuid: worldUuid, level })).rejects.toThrow();
  world.system.level = 0;
  await expect(verify({ spellUuid: worldUuid, level: 1 })).rejects.toThrow();
  await expect(verify({ spellUuid: worldUuid, level: 0 })).resolves.toHaveLength(1);
  world.testUserPermission = () => false;
  await expect(verify({ spellUuid: worldUuid })).rejects.toThrow();
  actor.type = 'character';
  await expect(verify({ type: 'summon', actorUuid })).rejects.toThrow();
  pack.visible = false;
  await expect(verify({ spellUuid: packUuid })).rejects.toThrow();
  game.user.isGM = false;
  await expect(verify({ spellUuid: packUuid })).rejects.toThrow();
});

test('picker distinguishes identical world and pack names and never auto-selects a match', async () => {
  const { game, foundry, dialog, indices } = setup();
  dialog(async (form, window) => {
    const source = form.querySelector<HTMLSelectElement>('[name=source]')!;
    const rows = form.querySelector<HTMLSelectElement>('[name=links]')!;
    const query = form.querySelector<HTMLInputElement>('[name=query]')!;
    expect(indices).toHaveLength(0);
    source.value = 'all';
    source.dispatchEvent(new window.Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(indices[0]).toContain('system.level');
    expect(indices[0]).not.toContain('system.source.rules');
    query.value = 'knock';
    query.dispatchEvent(new window.Event('input'));
    expect(rows.options.length).toBe(2);
    expect(rows.textContent).toContain('世界');
    expect(rows.textContent).toContain('2014');
    expect(rows.textContent).toContain('2024');
    expect(rows.textContent).toContain('冒险法术');
    expect(form.querySelector('img')).toBeNull();
    expect(rows.selectedIndex).toBe(-1);
    expect(form.querySelector<HTMLButtonElement>('[data-action=choose]')!.disabled).toBe(true);
    rows.value = packUuid;
    rows.dispatchEvent(new window.Event('change'));
    expect(form.querySelector<HTMLButtonElement>('[data-action=choose]')!.disabled).toBe(false);
    return true;
  });
  expect(await pickGearLink(game, foundry, 'spell')).toEqual({ uuid: packUuid, name: '开锁术 Knock', level: 2 });
});

test('exact UUID needs no index lookup and a dismissed selection has no result', async () => {
  const { game, foundry, dialog, indices, pack } = setup();
  dialog(async (form, window) => {
    const query = form.querySelector<HTMLInputElement>('[name=query]')!;
    query.value = packUuid;
    query.dispatchEvent(new window.Event('input'));
    return true;
  });
  expect((await pickGearLink(game, foundry, 'spell'))?.uuid).toBe(packUuid);
  expect(indices).toHaveLength(0);
  pack.visible = false;
  await expect(pickGearLink(game, foundry, 'spell')).rejects.toThrow();
  dialog(async () => false);
  expect(await pickGearLink(game, foundry, 'actor')).toBeUndefined();
});

test('summon links read pack NPCs without importing, and recheck UUID and permissions after the await', async () => {
  const { pack, verify, game } = setup();
  const actorUuid = 'Compendium.rules.beasts.Actor.0000000000000099';
  const npc = make(actorUuid, '云兽', 'npc', '2024');
  const beastPack = {
    ...pack, collection: 'rules.beasts', title: '云海图鉴', documentName: 'Actor',
    getDocument: async () => npc,
  };
  game.packs.set(beastPack.collection, beastPack);
  const check = () => verify({ type: 'summon', actorUuid });
  expect((await check())[0]).toContain('云海图鉴');
  expect(game.actors.size).toBe(1);
  beastPack.getDocument = async () => ({ ...npc, uuid: 'Actor.' + npc.id });
  await expect(check()).rejects.toThrow();
  beastPack.getDocument = async () => { beastPack.visible = false; return npc; };
  await expect(check()).rejects.toThrow('合集已更改');
  beastPack.visible = true;
  beastPack.getDocument = async () => { game.user.isGM = false; return npc; };
  await expect(check()).rejects.toThrow('GM');
});

test('a failed index reports the pack and still leaves direct entry and world choices available', async () => {
  const { game, foundry, dialog, pack } = setup();
  pack.getIndex = async () => { throw new Error('index failure'); };
  dialog(async (form, window) => {
    const source = form.querySelector<HTMLSelectElement>('[name=source]')!;
    source.value = 'all';
    source.dispatchEvent(new window.Event('change'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(form.querySelector('[data-link-status]')!.textContent).toContain('未能读取合集');
    expect(form.querySelector('img')).toBeNull();
    const rows = form.querySelector<HTMLSelectElement>('[name=links]')!;
    expect(rows.options).toHaveLength(1);
    rows.value = worldUuid;
    rows.dispatchEvent(new window.Event('change'));
    return true;
  });
  expect(await pickGearLink(game, foundry, 'spell')).toMatchObject({ uuid: worldUuid });
});
