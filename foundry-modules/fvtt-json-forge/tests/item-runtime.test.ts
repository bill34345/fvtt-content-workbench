import { beforeAll, describe, expect, test } from 'bun:test';
import { fakeWorldFolders } from '../../../tests/helpers/forge-world-folders';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildForgeItemRequest, convertFinalItemSource, FORGE_NATIVE_606_TARGET, summarizeItemSpellSource, type NativeDocumentProjection } from '@fvtt-json-generator/forge-browser-runtime';
import { analyzeBrowserItemSourceWithAi, generateBrowserItemIntakeCandidate } from '@fvtt-json-generator/forge-browser-runtime/item-intake';
import { itemFixture } from '../../../src/core/intake/__tests__/fixtures/item-p0-cast';
import {
  hashArtifact,
  projectForgeItemDocument,
  type ForgeItemResponse,
  type ForgeItemSourceId,
  type JsonObject,
} from '@fvtt-json-generator/forge-gateway-protocol';
import {
  createAcceptedForgeItem,
  forgeItemDocumentId,
  ForgeTemporaryItemCleanupError,
} from '../src/itemRuntime';
import { renderForgeItemPreview } from '../src/itemPreview';

const SHIELD_SOURCE = readFileSync(resolve('obsidian/dnd数据转fvttjson/input/items/骑士之盾.md'), 'utf8');
let acceptedResponse: ForgeItemResponse;

beforeAll(async () => {
  acceptedResponse = await convertFinalItemSource(buildForgeItemRequest({
    content: SHIELD_SOURCE,
    sourceId: 'item:v1:123e4567-e89b-42d3-a456-426614174000' as ForgeItemSourceId,
    displayName: 'Shield',
    requestId: 'item-runtime-test',
    fvttVersion: '14.370',
    systemVersion: '6.0.6',
  }));
  if (!('result' in acceptedResponse) || acceptedResponse.result.status !== 'accepted') {
    throw new Error(`Expected accepted Item fixture: ${JSON.stringify(acceptedResponse)}`);
  }
});

describe('Forge world Item adapter', () => {
  test('creates and reopens a ring with a native Save, rejects changed template readback', async () => {
    const content = readFileSync('tests/fixtures/forge-thunderclap-ring.md', 'utf8');
    const world = makeWorld();
    const response = await convertFinalItemSource(buildForgeItemRequest({
      content, displayName: '震雷之戒 Thunderclap Ring', requestId: 'ring-save',
      fvttVersion: world.game.version, systemVersion: world.game.system.version,
    }));
    const created = await createAcceptedForgeItem({ game: world.game, response });
    expect(created.status).toBe('created');
    const doc = projectForgeItemDocument(created.item.toObject());
    expect(doc.activities).toMatchObject([{
      type: 'save', activation: { type: 'action' },
      consumption: { spellSlot: false, targets: [{ type: 'itemUses', value: '1' }] },
      save: { ability: ['dex'], dc: { formula: '15' } }, range: { value: '60', units: 'ft' },
      target: { template: { type: 'sphere', size: '10', units: 'ft' } },
      damage: { onSave: 'half', parts: [{ types: ['thunder'], number: 4, denomination: 6 }] },
    }]);
    expect((await createAcceptedForgeItem({ game: world.game, response })).status).toBe('existing');
    expect(world.createCalls).toBe(1);
    expect(world.game.actors.contents).toHaveLength(1);

    const drifted = makeWorld();
    drifted.mutateCreated = data => {
      Object.values<any>((data.system as any).activities)[0]!.target.template.size = '20';
      return data;
    };
    await expect(createAcceptedForgeItem({ game: drifted.game, response })).rejects.toThrow(/template.*size/u);
    expect(drifted.items).toHaveLength(0);
  });
  test('previews and creates spell damage variants from an unlinked source in one Item confirmation', async () => {
    const scripts = [
      { name: 'Elemental Burst', slug: 'elemental-burst', sourceRules: '2024', types: ['fire'], level: 1, id: 'burst12345678901', base: 1 },
      { name: 'Thunder Step', slug: 'thunder-step', sourceRules: '2014', types: ['thunder'], level: 3, id: 'thunder123456789', base: 3 },
      { name: 'Elemental Burst', slug: 'elemental-burst', sourceRules: '2014', types: ['cold'], level: 1, id: 'older12345678901', base: 1 },
    ];
    const burst = scripts[0]!;
    const baseUuid = `Compendium.example.spells.Item.${burst.id}`;
    const otherOrigin = 'Item.externalorigin01';
    const localEffectId = 'burstEffect00001';
    const docs = new Map(scripts.map(spell => [`Compendium.example.spells.Item.${spell.id}`, {
      type: 'spell', name: spell.name, _id: spell.id, img: 'icons/svg/item-bag.svg',
      effects: spell === burst ? [
        { _id: localEffectId, origin: baseUuid, name: 'Burst effect' },
        { _id: 'otherEffect00001', origin: otherOrigin, name: 'External effect' },
      ] : [],
      system: { identifier: spell.slug, level: spell.level, source: { rules: spell.sourceRules },
        description: { value: `<p>Deal ${spell.types[0]} damage. Teleport if permitted.</p>` },
        activities: { dnd5eactivity000: { type: 'save', activation: { type: 'action', value: null },
          damage: { parts: [{ number: 3, denomination: 6, types: spell.types }], onSave: 'half' },
          save: { ability: ['con'], dc: { calculation: 'spellcasting' } },
          effects: spell === burst ? [{ _id: localEffectId }] : [] } } },
      flags: { 'midi-qol': { onUseMacroName: 'Test Macro' } },
    }]));
    const nativeProjection: NativeDocumentProjection = {
      target: FORGE_NATIVE_606_TARGET,
      project: (_kind, value) => value,
      async findItemSpellUuids(matches) { return [...docs].filter(([, spell]) => matches(spell.name)).map(([uuid]) => uuid); },
      async readItemSpellSource(uuid) { return docs.get(uuid); },
      async readItemSpell(uuid) { return summarizeItemSpellSource(uuid, docs.get(uuid)); },
    };
    const cell = '|   |\n| - |\n\n';
    const rows = scripts.slice(0, 2).map(({ name, base }) => `${cell}${name} (psychic damage version)\n\n${cell}${base}`);
    const pool = 'The staff has 7 charges and regains 1d4 expended charges at dawn.';
    const { source, candidate, ir } = itemFixture('Variant Staff', 'Staff', [
      pool, [cell + 'Spell', cell + 'Charge Cost', ...rows].join('\n\n'),
    ], {
      pool: { max: 7, recovery: [{ period: 'dawn', type: 'formula', formula: '1d4' }], quote: pool },
      abilities: scripts.slice(0, 2).map(({ name, slug, base }, index) => ({
        id: slug, kind: 'spell', activation: 'action', consumption: base,
        spell: { name, identifier: slug }, quote: rows[index]!,
      })),
    });
    const input = { source, sourceName: 'Variant Staff', requestId: 'variant-staff', fvttVersion: '14.370', systemVersion: '6.0.6', nativeProjection };
    const provider = { providerName: 'fixture', extractionModel: 'fixture', reviewModel: 'fixture',
      discover: async () => ({ schemaVersion: 1 as const, candidates: [candidate] }),
      extract: async () => ir, repair: async () => ir, review: async () => { throw new Error('Review must stay disabled'); } };
    const analysis = await analyzeBrowserItemSourceWithAi(input, provider);
    if (analysis.status !== 'ready_to_generate') throw new Error(JSON.stringify(analysis.findings));
    expect(analysis.spellVariants?.map(spell => spell.rules)).toEqual(['2024', '2014']);
    const generation = await generateBrowserItemIntakeCandidate(input, analysis, provider);
    const response = generation.candidateResponse;
    if (!response || !('result' in response) || response.result.status !== 'accepted') throw new Error(JSON.stringify(generation.findings));
    const preview = renderForgeItemPreview(response.result.itemDocument, response.result.spellVariants);
    expect(preview).toContain('随物品创建的专用法术');
    expect(preview).toContain('Thunder Step · 心灵伤害 · 3 环 · 2014 旧版母本');
    expect(response.result.spellVariants?.map(spell => spell.baseUuid)).toEqual([...docs.keys()].slice(0, 2));
    const world = makeWorld();
    const request = { game: world.game, response, nativeProjection };
    world.onCreate = async (document) => {
      if (document.type !== 'spell') throw new Error('staff write failed');
      return world.addExisting(document);
    };
    await expect(createAcceptedForgeItem(request)).rejects.toThrow('staff write failed');
    expect(world.items).toHaveLength(0);
    world.onCreate = undefined;
    world.mutateCreated = data => {
      if (data.name === burst.name) {
        (data.effects as Array<{ origin: string }>)[0]!.origin = `Item.${data._id}`;
      }
      return data;
    };
    const result = await createAcceptedForgeItem(request);
    expect(world.items.map(item => (item.toObject() as any).type)).toEqual(['spell', 'spell', 'weapon']);
    const [root, itemFolder, spellFolder] = world.game.folders.contents;
    expect(world.game.folders.contents).toHaveLength(3);
    expect(root).toMatchObject({ name: 'Forge', type: 'Item' });
    expect(itemFolder).toMatchObject({ name: 'Item', type: 'Item', folder: { id: root.id } });
    expect(spellFolder).toMatchObject({ name: 'Spell', type: 'Item', folder: { id: root.id } });
    expect(world.items.map(item => (item.toObject() as any).folder)).toEqual([spellFolder.id, spellFolder.id, itemFolder.id]);
    const staff = result.item.toObject() as any;
    const casts = Object.values<any>(staff.system.activities);
    expect(casts.map(act => act.spell.uuid)).toEqual(result.spellUuids ?? []);
    for (const item of world.items.slice(0, 2)) {
      const saved = item.toObject() as any;
      expect(saved.flags['midi-qol']).toBeUndefined();
      expect(saved.system.activities.dnd5eactivity000.damage.parts[0].types).toEqual(['psychic']);
      expect(saved.system.description.value).toContain('psychic damage. Teleport');
    }
    const savedBurst = world.items[0]!.toObject() as any;
    expect(savedBurst.effects.map((effect: any) => effect.origin)).toEqual([result.spellUuids?.[0], otherOrigin]);
    expect(savedBurst.system.activities.dnd5eactivity000.effects).toEqual([{ _id: localEffectId }]);
    expect((await createAcceptedForgeItem(request)).status).toBe('existing');
    expect(world.items).toHaveLength(3);

    const rejectedChanges: Array<(spell: any) => void> = [
      spell => { spell.effects[0].origin = otherOrigin; },
      spell => { spell.effects[1].origin = `Item.${spell._id}`; },
      spell => { spell.effects[0]._id = 'differentEffect1'; },
      spell => { spell.effects[0].name = 'Changed effect'; },
      spell => { spell.system.activities.dnd5eactivity000.damage.parts[0].types = ['fire']; },
      spell => { spell._stats.compendiumSource = otherOrigin; },
    ];
    for (const change of rejectedChanges) {
      const drifted = makeWorld();
      drifted.mutateCreated = data => {
        world.mutateCreated!(data);
        if (data.name === burst.name) change(data);
        return data;
      };
      await expect(createAcceptedForgeItem({ ...request, game: drifted.game })).rejects.toThrow('Elemental Burst 的专用法术与预览不一致');
      expect(drifted.items).toHaveLength(0);
    }
  });

  test('runtime admission creates a formally projected Item on a later native6 runtime', async () => {
    for (const requestRuntime of [{fvttVersion:'14.370',systemVersion:'6.1.0'},{fvttVersion:'14.369',systemVersion:'6.0.6'}]) {
    const world = makeWorld();
    world.game.version = '14.370'; world.game.system.version = '6.1.0';
    const request = buildForgeItemRequest({ content: SHIELD_SOURCE, sourceId: 'item:v1:123e4567-e89b-42d3-a456-426614174000' as ForgeItemSourceId,
      displayName: 'Shield', requestId: 'future-native-item', ...requestRuntime });
    const response: any = await convertFinalItemSource(request, { nativeProjection: {
      target: FORGE_NATIVE_606_TARGET,
      runtime: { coreVersion: world.game.version, systemId: 'dnd5e', systemVersion: world.game.system.version },
      project(_kind, input) {
        for (const effect of input.effects) {
          effect.duration = { value: null, units: 'seconds', expiry: null, expired: false }; effect.start = null;
        }
        input.system.armor.magicalBonus = '2'; input.system.rarities = ['veryRare']; delete input.system.rarity;
        return input;
      },
    } });
    expect(response.result.target.fvttRuntimeVersion).toBe(world.game.version);
    expect(response.result.target.systemVersionObserved).toBe(world.game.system.version);
    expect(response.result.artifact._stats).toMatchObject(FORGE_NATIVE_606_TARGET.stats);
    const result = await createAcceptedForgeItem({ game: world.game, response });
    expect(result.status).toBe('created');
    expect(world.createCalls).toBe(1);
    expect((result.item.toObject() as any).flags['fvtt-json-forge'].target.systemVersionObserved).toBe(world.game.system.version);
    }
  });
  test('creates once, readbacks complete flags, reuses exactly, and never changes Actor count', async () => {
    const world = makeWorld();
    const actorCount = world.game.actors.contents.length;
    const first = await createAcceptedForgeItem({ game: world.game, response: acceptedResponse });
    expect(first.status).toBe('created');
    expect(first.uuid).toBe(`Item.${first.item.id}`);
    expect(world.createCalls).toBe(1);
    expect(world.game.actors.contents).toHaveLength(actorCount);
    const flags = (first.item.toObject() as any).flags['fvtt-json-forge'];
    expect(flags).toEqual({
      protocolVersion: 1,
      requestId: acceptedResponse.requestId,
      sourceId: (acceptedResponse as any).result.sourceIdentity.sourceId,
      sourceHash: (acceptedResponse as any).result.sourceIdentity.sourceHash,
      artifactHash: (acceptedResponse as any).result.artifactHash,
      target: (acceptedResponse as any).result.target,
    });

    const second = await createAcceptedForgeItem({ game: world.game, response: acceptedResponse });
    expect(second.status).toBe('existing');
    expect(second.uuid).toBe(first.uuid);
    expect(world.createCalls).toBe(1);
    expect(world.game.actors.contents).toHaveLength(actorCount);
  });

  test('records the selected Item icon in the saved artifact while preserving the accepted rules', async () => {
    const world = makeWorld();
    const icon = { path: 'icons/svg/item-bag.svg' };
    const result = await createAcceptedForgeItem({ game: world.game, response: acceptedResponse, icon });
    if (!('result' in acceptedResponse) || acceptedResponse.result.status !== 'accepted') throw new Error('Missing accepted fixture');
    const expected = { ...acceptedResponse.result.artifact, img: icon.path };
    const saved = result.item.toObject() as JsonObject;
    const ordinary = await createAcceptedForgeItem({ game: makeWorld().game, response: acceptedResponse });
    expect(saved.img).toBe(icon.path);
    expect(projectForgeItemDocument(saved)).toEqual(projectForgeItemDocument(ordinary.item.toObject()));
    expect(result.artifactHash).toBe(hashArtifact(expected));
    expect(await createAcceptedForgeItem({ game: world.game, response: acceptedResponse, icon })).toMatchObject({ status: 'existing', uuid: result.uuid });
    expect(world.createCalls).toBe(1);
  });

  test('accepts Foundry V14 readback after dnd5e moves Item effect changes into system.changes', async () => {
    const world = makeWorld();
    world.mutateCreated = (data) => {
      const changed = clone(data) as Record<string, any>;
      for (const effect of changed.effects ?? []) {
        const legacyChanges = Array.isArray(effect.changes) ? effect.changes : [];
        const canonicalChanges = Array.isArray(effect.system?.changes) ? effect.system.changes : [];
        const normalizedChanges = (canonicalChanges.length > 0
          ? canonicalChanges
          : legacyChanges.map((change: Record<string, unknown>) => ({
            key: change.key,
            type: change.mode,
            value: change.value,
            phase: change.priority,
          }))).map((change: Record<string, unknown>) => ({
            ...change,
            mode: change.type === 'add' ? 2 : change.type === 'override' ? 5 : change.mode,
          }));
        effect.system = {
          ...(effect.system ?? {}),
          changes: normalizedChanges,
        };
        effect.changes = normalizedChanges;
      }
      return changed;
    };

    const first = await createAcceptedForgeItem({ game: world.game, response: acceptedResponse });
    expect(first.status).toBe('created');
    const second = await createAcceptedForgeItem({ game: world.game, response: acceptedResponse });
    expect(second.status).toBe('existing');
    expect(second.uuid).toBe(first.uuid);
    expect(world.createCalls).toBe(1);
  });

  test('normalizes Foundry-added non-override Activity defaults without hiding active semantics', () => {
    if (!('result' in acceptedResponse) || acceptedResponse.result.status !== 'accepted') {
      throw new Error('Missing accepted fixture.');
    }
    const expected = clone(acceptedResponse.result.artifact) as Record<string, any>;
    const activity = Object.values(expected.system.activities)[0] as Record<string, any>;
    delete activity.description;
    activity.range = { override: false };
    activity.target = { override: false, template: { units: '' }, affects: { type: 'self' } };
    const readback = clone(expected) as Record<string, any>;
    const readbackActivity = Object.values(readback.system.activities)[0] as Record<string, any>;
    readbackActivity.description = {};
    readbackActivity.range.units = 'self';
    readbackActivity.target.template.units = 'ft';
    expected.system.armor.magicalBonus = null;
    delete readback.system.armor.magicalBonus;

    expect(projectForgeItemDocument(readback)).toEqual(projectForgeItemDocument(expected));
    expect(projectForgeItemDocument(readback).activities.find(entry=>entry.id===activity._id)?.target).toMatchObject({
      override: false,
      affects: { type: 'self' },
    });
  });

  test('fails closed when legacy and canonical Item effect changes conflict', async () => {
    const world = makeWorld();
    world.mutateCreated = (data) => {
      const changed = clone(data) as Record<string, any>;
      const effect = changed.effects?.[0];
      if (effect) {
        effect.system = {
          ...(effect.system ?? {}),
          changes: [{ key: 'system.attributes.ac.bonus', type: 'add', value: '+1', phase: 'initial' }],
        };
        effect.changes = [{ key: 'system.attributes.ac.bonus', mode: 'add', value: '+2', priority: 'initial' }];
      }
      return changed;
    };

    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse }))
      .rejects.toThrow(/cannot be projected/u);
    expect(world.items).toEqual([]);
    expect(world.deletedIds).toHaveLength(1);
  });

  test('reuses the atomic deterministic-ID winner after a concurrent create rejection', async () => {
    const world = makeWorld();
    world.onCreate = async (data) => {
      const winner = world.addExisting(data);
      throw Object.assign(new Error('duplicate deterministic id'), { winner });
    };
    const result = await createAcceptedForgeItem({ game: world.game, response: acceptedResponse });
    expect(result.status).toBe('existing');
    expect(world.createCalls).toBe(1);
    expect(world.items).toHaveLength(1);
  });

  test('rejects same-source hash conflicts, duplicate claims, and foreign deterministic-ID collisions without writes', async () => {
    const conflictingResponse = changedAcceptedResponse();

    const sourceConflict = makeWorld();
    const existing = await createAcceptedForgeItem({ game: sourceConflict.game, response: acceptedResponse });
    await expect(createAcceptedForgeItem({ game: sourceConflict.game, response: conflictingResponse })).rejects.toThrow(/different artifact hash/u);
    expect(sourceConflict.items.map((item) => item.uuid)).toEqual([existing.uuid]);
    expect(sourceConflict.createCalls).toBe(1);

    const duplicate = makeWorld();
    const created = await createAcceptedForgeItem({ game: duplicate.game, response: acceptedResponse });
    duplicate.addExisting(created.item.toObject() as Record<string, unknown>, 'second-claim-id');
    await expect(createAcceptedForgeItem({ game: duplicate.game, response: acceptedResponse })).rejects.toThrow(/Multiple existing Items/u);
    expect(duplicate.createCalls).toBe(1);

    const foreign = makeWorld();
    const sourceId = (acceptedResponse as any).result.sourceIdentity.sourceId;
    foreign.addExisting({ _id: forgeItemDocumentId(sourceId), name: 'Foreign Item', flags: {} });
    await expect(createAcceptedForgeItem({ game: foreign.game, response: acceptedResponse })).rejects.toThrow(/occupied/u);
    expect(foreign.createCalls).toBe(0);
  });

  test('rejects a matching source claim at the wrong deterministic ID without writes or cleanup', async () => {
    const seed = makeWorld();
    const created = await createAcceptedForgeItem({ game: seed.game, response: acceptedResponse });
    const world = makeWorld();
    const actorCount = world.game.actors.contents.length;
    const wrongIdClaim = world.addExisting(created.item.toObject() as Record<string, unknown>, 'wrong-source-claim');

    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse }))
      .rejects.toThrow(/instead of its deterministic ID/u);
    expect(world.createCalls).toBe(0);
    expect(world.items).toEqual([wrongIdClaim]);
    expect(world.deletedIds).toEqual([]);
    expect(world.game.actors.contents).toHaveLength(actorCount);
  });

  test('rejects needs_review, failed, wrong runtime, and non-GM input before world creation', async () => {
    const world = makeWorld();
    const needsReview = responseWithStatus('needs_review');
    const failed = responseWithStatus('failed');
    await expect(createAcceptedForgeItem({ game: world.game, response: needsReview })).rejects.toThrow(/accepted/u);
    await expect(createAcceptedForgeItem({ game: world.game, response: failed })).rejects.toThrow(/accepted/u);
    world.game.user.isGM = false;
    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse })).rejects.toThrow(/GM/u);
    world.game.user.isGM = true;
    world.game.version = '14.365';
    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse })).rejects.toThrow(/Core 14/u);
    expect(world.createCalls).toBe(0);
    expect(world.items).toHaveLength(0);
  });

  test('runtime admission on later native6 versions accepts direct native Item output', async () => {
    const world = makeWorld();
    world.game.version = '14.370';
    world.game.system.version = '6.1.0';
    const response = clone(acceptedResponse) as any;
    response.result.target.fvttRuntimeVersion = world.game.version;
    response.result.target.systemVersionObserved = world.game.system.version;
    expect((await createAcceptedForgeItem({ game: world.game, response })).status).toBe('created');
    expect(world.createCalls).toBe(1);
  });

  test('deletes only the newly created Item after readback drift', async () => {
    const world = makeWorld();
    const preexisting = world.addExisting({ _id: 'preexisting-item', name: 'Keep Me', flags: {} });
    world.mutateCreated = (data) => ({ ...data, name: 'Readback Drift' });
    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse })).rejects.toThrow(/readback does not match/u);
    expect(world.items).toEqual([preexisting]);
    expect(world.deletedIds).toHaveLength(1);
    expect(world.deletedIds).not.toContain('preexisting-item');
  });

  test.each(['item', 'activity'])('rejects lost %s artwork and deletes only this operation Item', async (scope) => {
    const world = makeWorld();
    const preexisting = world.addExisting({ _id: 'preexisting-item', name: 'Keep Me', flags: {} });
    world.mutateCreated = (data) => {
      const changed = clone(data) as Record<string, any>;
      if (scope === 'item') changed.img = 'icons/svg/mystery-man.svg';
      else (Object.values(changed.system.activities)[0] as Record<string, any>).img = 'icons/svg/mystery-man.svg';
      return changed;
    };
    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse })).rejects.toThrow(/readback does not match generated icons/u);
    expect(world.items).toEqual([preexisting]);
    expect(world.deletedIds).toHaveLength(1);
    expect(world.deletedIds).not.toContain('preexisting-item');
  });

  test('rejects and cleans up newly created Items when Item or Activity descriptions drift', async () => {
    const mutations: Array<(data: Record<string, any>) => void> = [
      (data) => { data.system.description.value = 'Truncated Item description'; },
      (data) => {
        const firstActivity = Object.values(data.system.activities)[0] as Record<string, any>;
        firstActivity.description.chatFlavor = 'Truncated Activity description';
      },
    ];
    for (const mutate of mutations) {
      const world = makeWorld();
      const actorCount = world.game.actors.contents.length;
      world.mutateCreated = (data) => {
        const changed = clone(data) as Record<string, any>;
        mutate(changed);
        return changed;
      };
      await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse }))
        .rejects.toThrow(/readback does not match/u);
      expect(world.items).toEqual([]);
      expect(world.deletedIds).toHaveLength(1);
      expect(world.game.actors.contents).toHaveLength(actorCount);
    }
  });

  test('rejects and cleans up a created Item when Foundry changes normalized Activity semantics', async () => {
    const world = makeWorld();
    const actorCount = world.game.actors.contents.length;
    world.mutateCreated = (data) => {
      const changed = clone(data) as Record<string, any>;
      const bash = Object.values(changed.system.activities)
        .find((activity: any) => activity.name === '强力猛击 Forceful Bash') as Record<string, any>;
      bash.activation.type = 'reaction';
      bash.range.value = '10';
      return changed;
    };

    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse }))
      .rejects.toThrow(/readback does not match/u);
    expect(world.items).toEqual([]);
    expect(world.deletedIds).toHaveLength(1);
    expect(world.game.actors.contents).toHaveLength(actorCount);
  });

  test('surfaces the exact Item UUID when cleanup of a failed readback also fails', async () => {
    const world = makeWorld();
    world.mutateCreated = (data) => ({ ...data, name: 'Readback Drift' });
    world.deleteFails = true;
    let caught: unknown;
    try {
      await createAcceptedForgeItem({ game: world.game, response: acceptedResponse });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ForgeTemporaryItemCleanupError);
    expect((caught as ForgeTemporaryItemCleanupError).itemUuid).toMatch(/^Item\.[A-Za-z0-9]{16}$/u);
    expect((caught as Error).message).toContain((caught as ForgeTemporaryItemCleanupError).itemUuid);
  });

  test('leaves the world unchanged on an ordinary create failure', async () => {
    const world = makeWorld();
    const preexisting = world.addExisting({ _id: 'keep-item', name: 'Keep', flags: {} });
    world.onCreate = async () => { throw new Error('create failed'); };
    await expect(createAcceptedForgeItem({ game: world.game, response: acceptedResponse })).rejects.toThrow(/create failed/u);
    expect(world.items).toEqual([preexisting]);
    expect(world.deletedIds).toEqual([]);
  });
});

function changedAcceptedResponse(): ForgeItemResponse {
  if (!('result' in acceptedResponse) || acceptedResponse.result.status !== 'accepted') throw new Error('Missing accepted fixture.');
  const artifact = { ...acceptedResponse.result.artifact, name: `${acceptedResponse.result.artifact.name} changed` } as JsonObject;
  return {
    ...acceptedResponse,
    result: {
      ...acceptedResponse.result,
      artifact,
      artifactHash: hashArtifact(artifact),
      itemVerification: { ...acceptedResponse.result.itemVerification, name: String(artifact.name) },
      itemDocument: { ...acceptedResponse.result.itemDocument, name: String(artifact.name) },
    },
  };
}

function responseWithStatus(status: 'needs_review' | 'failed'): ForgeItemResponse {
  if (!('result' in acceptedResponse) || acceptedResponse.result.status !== 'accepted') throw new Error('Missing accepted fixture.');
  const diagnostic = status === 'failed'
    ? { code: 'FAILED', severity: 'error' as const, stage: 'semantic' as const, path: 'item' as const, message: 'Failed.' }
    : { code: 'REVIEW', severity: 'warning' as const, stage: 'semantic' as const, path: 'item' as const, message: 'Review.' };
  const { artifactHash: _artifactHash, ...withoutHash } = acceptedResponse.result;
  return {
    protocolVersion: 1,
    requestId: acceptedResponse.requestId,
    result: {
      ...withoutHash,
      ...(status === 'failed' ? { artifact: undefined } : {}),
      status,
      diagnostics: [diagnostic],
      verification: { status, mechanicsCoverage: [] },
    } as any,
  };
}

function makeWorld() {
  const items: FakeItem[] = [];
  const deletedIds: string[] = [];
  const state: any = {
    items,
    deletedIds,
    createCalls: 0,
    deleteFails: false,
    mutateCreated: undefined as ((data: Record<string, unknown>) => Record<string, unknown>) | undefined,
    onCreate: undefined as ((data: Record<string, unknown>) => Promise<FakeItem>) | undefined,
  };
  const collection = {
    contents: items,
    get: (id: string) => items.find((item) => item.id === id),
    documentClass: {
      create: async (data: Record<string, unknown>) => {
        state.createCalls += 1;
        if (state.onCreate) return state.onCreate(data);
        return state.addExisting(state.mutateCreated ? state.mutateCreated(clone(data)) : data);
      },
    },
  };
  state.addExisting = (data: Record<string, unknown>, overrideId?: string) => {
    const payload = clone(data);
    if (overrideId) payload._id = overrideId;
    const item = new FakeItem(payload, () => {
      if (state.deleteFails) throw new Error('delete failed');
      const index = items.indexOf(item);
      if (index >= 0) items.splice(index, 1);
      deletedIds.push(item.id!);
    });
    items.push(item);
    return item;
  };
  state.game = {
    version: '14.370',
    system: { id: 'dnd5e', version: '6.0.6' },
    user: { isGM: true },
    items: collection,
    folders: fakeWorldFolders(),
    actors: { contents: [{ id: 'control-actor' }] },
  };
  return state as {
    items: FakeItem[];
    deletedIds: string[];
    createCalls: number;
    deleteFails: boolean;
    mutateCreated?: (data: Record<string, unknown>) => Record<string, unknown>;
    onCreate?: (data: Record<string, unknown>) => Promise<FakeItem>;
    addExisting: (data: Record<string, unknown>, overrideId?: string) => FakeItem;
    game: any;
  };
}

class FakeItem {
  public readonly id: string;
  public readonly uuid: string;
  public readonly flags: Record<string, unknown>;

  public constructor(private readonly data: Record<string, unknown>, private readonly onDelete: () => void) {
    this.id = String(data._id);
    this.uuid = `Item.${this.id}`;
    this.flags = (data.flags ?? {}) as Record<string, unknown>;
  }

  public toObject(): unknown { return clone(this.data); }
  public async delete(): Promise<void> { this.onDelete(); }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
