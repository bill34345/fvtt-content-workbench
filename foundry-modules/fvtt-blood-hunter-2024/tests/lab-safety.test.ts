import { classicLevelForBloodHunterTests } from './helpers.ts';
import { lstat, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, test } from 'bun:test';

import { createDeterministicZip, inspectModuleTree, moduleUuid } from '../build.ts';
import {
  bloodHunterLabPaths,
  dryRunBloodHunterInstall as dryRunModule,
  installBloodHunterModule as installModule,
  parseBloodHunterLabCliArgs,
  verifyBloodHunterInstall,
} from '../lab.ts';
import {
  assertInsideRoot,
  assertNoReparsePathComponents,
  assertInstalledBloodHunterCore,
  createLabConfig,
} from '../labConfig.ts';
import type { BloodHunterLabConfig } from '../labConfig.ts';
import type { InstallOptions } from '../lab.ts';
import { EXPECTED_DND5E_EXTERNAL_UUIDS } from '../build.ts';

const CLASSIC_LEVEL_ENTRY = classicLevelForBloodHunterTests();
const temporaryRoots: string[] = [];
const stoppedFixture = async () => undefined;
const dryRunBloodHunterInstall = (config: BloodHunterLabConfig) => dryRunModule(config, { assertStopped: stoppedFixture });
const installBloodHunterModule = (config: BloodHunterLabConfig, options: InstallOptions) => installModule(config, { assertStopped: stoppedFixture, ...options });

afterEach(async () => {
  for (const root of temporaryRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe('Blood Hunter Lab safety boundary', () => {
  test('selected Core 14 follows the shared override and verifies the actual installed release', async () => {
    const root = await mkdtemp(join(process.env.TEMP ?? process.cwd(), 'fvtt-bh-config-test-'));
    temporaryRoots.push(root);
    const config = createLabConfig(join(root, 'repo'), { FVTT_OPS_LAB_ROOT: join(root, 'lab'), FVTT_OPS_DEVELOPMENT_FOUNDRY_VERSION: '14.371' });
    expect(config.profiles.development).toMatchObject({ id: 'development', port: 30001 });
    expect(config.profiles.development.dataPath).toBe(join(root, 'lab/data/server-mirror'));
    expect(() => createLabConfig(join(root, 'repo'), { FVTT_OPS_MIRROR_FOUNDRY_VERSION: '14.370' })).toThrow('development 30001');
    expect(config.versions.foundry).toBe('14.371');
    expect(config.classicLevelEntry).toBe(join(root, 'lab/app/14.371/node_modules/classic-level/index.js'));
    const app = join(root, 'lab/app/14.371');
    await mkdir(app, { recursive: true });
    await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'foundryvtt', release: { generation: 14, build: 371 } }));
    expect(() => assertInstalledBloodHunterCore(config)).not.toThrow();
    await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'foundryvtt', release: { generation: 14, build: 370 } }));
    expect(() => assertInstalledBloodHunterCore(config)).toThrow('differs from selected');
    for (const version of ['14.367', '13.999', '15.1', '14.371-beta']) expect(() => createLabConfig(join(root, 'repo'), { FVTT_OPS_DEVELOPMENT_FOUNDRY_VERSION: version })).toThrow('Core 14.368');
  });

  test('CLI modes require exact source/apply syntax', () => {
    expect(parseBloodHunterLabCliArgs(['dry-run'])).toEqual({ action: 'dry-run', apply: false });
    expect(parseBloodHunterLabCliArgs(['build', '--source=C:\\source.json'])).toEqual({ action: 'build', apply: false, sourcePath: 'C:\\source.json' });
    expect(parseBloodHunterLabCliArgs(['build', '--source=C:\\source.json', '--target=server-next'])).toEqual({ action: 'build', apply: false, sourcePath: 'C:\\source.json', target: 'server-next' });
    expect(parseBloodHunterLabCliArgs(['install', '--apply'])).toEqual({ action: 'install', apply: true });
    expect(parseBloodHunterLabCliArgs(['verify-install'])).toEqual({ action: 'verify-install', apply: false });
    expect(() => parseBloodHunterLabCliArgs(['install', '--apply', '--apply'])).toThrow();
    expect(() => parseBloodHunterLabCliArgs(['build'])).toThrow(/source/);
    expect(() => parseBloodHunterLabCliArgs(['verify-install', '--source=C:\\source.json'])).toThrow();
    expect(() => parseBloodHunterLabCliArgs(['install', '--target=server-next'])).toThrow(/target/);
    expect(() => parseBloodHunterLabCliArgs(['build', '--source=C:\\source.json', '--target=unknown'])).toThrow(/target/);
  });

  test('production, 8080, and lexical path escapes are rejected before Lab operations', async () => {
    const root = await mkdtemp(join(process.env.TEMP ?? process.cwd(), 'fvtt-bh-path-test-'));
    temporaryRoots.push(root);
    const repo = join(root, 'repo');
    await mkdir(repo, { recursive: true });
    expect(() => createLabConfig(repo, { FVTT_OPS_LAB_ROOT: join(root, 'production-lab') })).toThrow(/production/);
    expect(() => createLabConfig(repo, { FVTT_OPS_LAB_ROOT: join(root, 'lab'), FVTT_OPS_EVIDENCE_ROOT: join(root, '8080-evidence') })).toThrow(/8080/);
    expect(() => assertInsideRoot(join(root, 'lab'), join(root, 'lab', '..', 'escape'), 'test target')).toThrow(/escapes/);
  });

  test('reparse/junction components are refused when the host permits creating the test junction', async () => {
    const root = await mkdtemp(join(process.env.TEMP ?? process.cwd(), 'fvtt-bh-reparse-test-'));
    temporaryRoots.push(root);
    const approved = join(root, 'approved');
    const outside = join(root, 'outside');
    const junction = join(approved, 'junction');
    await mkdir(approved, { recursive: true });
    await mkdir(outside, { recursive: true });
    try {
      await symlink(outside, junction, 'junction');
    } catch {
      // Windows hosts without junction privileges still exercise the lexical escape gate above.
      return;
    }
    expect(() => assertNoReparsePathComponents(approved, join(junction, 'child'), 'test junction')).toThrow(/unsafe|reparse|escapes/i);
  });

  test('random temporary Lab install keeps static and Item-pack content consistent', async () => {
    const sandbox = await makeSandbox();
    const first = await installBloodHunterModule(sandbox.config, { apply: true, now: () => new Date('2026-08-04T01:02:03.000Z') });
    expect(first.changed).toBe(true);
    expect(first.backupPath).toBeUndefined();
    const verified = await verifyBloodHunterInstall(sandbox.config);
    expect(verified.manifestConsistent).toBe(true);
    expect(verified.packConsistent).toBe(true);
    expect(verified.staticConsistent).toBe(true);
    const dryRun = await dryRunBloodHunterInstall(sandbox.config);
    expect(dryRun.changed).toBe(false);
    expect(dryRun.manifestConsistent).toBe(true);
    expect(dryRun.packConsistent).toBe(true);
    expect(dryRun.staticConsistent).toBe(true);
    const paths = bloodHunterLabPaths(sandbox.config);
    expect(paths.destination.startsWith(sandbox.labRoot)).toBe(true);
  });

  test('Item packs use the v14 items sublevel, reject root pseudo-indexes, and tolerate equivalent runtime LevelDB layout changes', async () => {
    const sandbox = await makeSandbox();
    const paths = bloodHunterLabPaths(sandbox.config);
    const classPack = join(paths.buildRoot, 'packs', 'classes');
    const initialLayout = await readPackLayout(classPack);
    expect(initialLayout.rootKeys).toEqual(['!items!aaaaaaaaaaaaaaaa']);
    expect(initialLayout.itemKeys).toEqual(['aaaaaaaaaaaaaaaa']);
    expect(initialLayout.rootKeys).not.toContain('!index');

    await writeRootPseudoIndex(classPack);
    await expect(inspectModuleTree(paths.buildRoot, sandbox.config, true)).rejects.toThrow(/root-level !index pseudo-index/);

    const clean = await makeSandbox();
    const cleanPaths = bloodHunterLabPaths(clean.config);
    await installBloodHunterModule(clean.config, { apply: true, now: () => new Date('2026-08-04T04:00:00.000Z') });
    const beforeRuntimeRewrite = await inspectModuleTree(cleanPaths.destination, clean.config, true);
    await rewriteItemPackLayout(join(cleanPaths.destination, 'packs', 'classes'));
    const afterRuntimeRewrite = await inspectModuleTree(cleanPaths.destination, clean.config, true);
    expect(afterRuntimeRewrite.hash).not.toBe(beforeRuntimeRewrite.hash);

    const verified = await verifyBloodHunterInstall(clean.config);
    expect(verified.staticConsistent).toBe(true);
    expect(verified.manifestConsistent).toBe(true);
    expect(verified.packConsistent).toBe(true);
    expect(verified.buildHash).not.toBe(verified.installHash);
    expect((await dryRunBloodHunterInstall(clean.config)).changed).toBe(false);
  });

  test('owned pre-v14 pack layout is replaced without making a backup', async () => {
    const sandbox = await makeSandbox();
    await installBloodHunterModule(sandbox.config, { apply: true, now: () => new Date('2026-08-04T05:00:00.000Z') });
    const paths = bloodHunterLabPaths(sandbox.config);
    await writeFile(join(paths.destination, 'data', 'owned-marker.json'), JSON.stringify({ owned: true, moduleId: 'fvtt-blood-hunter-2024', version: '1.0.0' }), 'utf8');
    await writeRootPseudoIndex(join(paths.destination, 'packs', 'classes'));

    const result = await installBloodHunterModule(sandbox.config, { apply: true, now: () => new Date('2026-08-04T05:01:00.000Z') });
    expect(result.changed).toBe(true);
    expect(result.backupPath).toBeUndefined();
    expect((await verifyBloodHunterInstall(sandbox.config)).packConsistent).toBe(true);
  });

  test('upgrades an owned 1.1.5 installation to the current release', async () => {
    const sandbox = await makeSandbox();
    await installBloodHunterModule(sandbox.config, { apply: true });
    const { destination } = bloodHunterLabPaths(sandbox.config);
    await writeFile(join(destination, 'data', 'owned-marker.json'), JSON.stringify({
      schemaVersion: 1, owned: true, moduleId: 'fvtt-blood-hunter-2024', version: '1.1.5',
    }), 'utf8');

    expect((await dryRunBloodHunterInstall(sandbox.config)).changed).toBe(true);
    const upgraded = await installBloodHunterModule(sandbox.config, { apply: true });
    expect(upgraded.changed).toBe(true);
    expect(upgraded.backupPath).toBeUndefined();
    expect((await verifyBloodHunterInstall(sandbox.config)).packConsistent).toBe(true);
  });

  test('foreign same-ID and a running-target preflight are fail-closed', async () => {
    const foreign = await makeSandbox();
    const foreignPaths = bloodHunterLabPaths(foreign.config);
    await mkdir(join(foreignPaths.destination, 'data'), { recursive: true });
    await writeFile(join(foreignPaths.destination, 'data', 'owned-marker.json'), JSON.stringify({ owned: false, moduleId: 'other-module' }), 'utf8');
    await expect(dryRunBloodHunterInstall(foreign.config)).rejects.toThrow(/Foreign same-ID/);

    await expect(installBloodHunterModule(foreign.config, { apply: true, assertStopped: async () => { throw new Error('A server-mirror Foundry process is running.'); } })).rejects.toThrow('process is running');
  });

  test.skipIf(process.platform !== 'win32')('a real LevelDB handle blocks replacement; a closed database retaining LOCK can upgrade unchanged by the probe', async () => {
    const sandbox = await makeSandbox();
    await installBloodHunterModule(sandbox.config, { apply: true });
    const paths = bloodHunterLabPaths(sandbox.config);
    const imported = await import(pathToFileURL(CLASSIC_LEVEL_ENTRY).href) as { ClassicLevel: new (path: string, options?: Record<string, unknown>) => any };
    const database = new imported.ClassicLevel(join(paths.destination, 'packs/classes'), { createIfMissing: false, keyEncoding: 'utf8', valueEncoding: 'json' });
    await database.open();
    try {
      const before = await snapshotTreeBytes(paths.destination);
      await expect(verifyBloodHunterInstall(sandbox.config)).rejects.toThrow(/LOCK is held|locked/);
      await expect(installBloodHunterModule(sandbox.config, { apply: true })).rejects.toThrow(/LOCK is held|locked/);
      expect(await snapshotTreeBytes(paths.destination)).toEqual(before);
    } finally { await database.close(); }
    expect(await readFile(join(paths.destination, 'packs/classes/LOCK'))).toHaveLength(0);
    const closed = await snapshotTreeBytes(paths.destination);
    expect((await verifyBloodHunterInstall(sandbox.config)).packConsistent).toBe(true);
    await writeFile(join(paths.buildRoot, 'scripts/index.js'), 'export const fixtureVersion = 2;\n');
    await writeFile(paths.zipPath, await createDeterministicZip(paths.buildRoot));
    expect((await dryRunBloodHunterInstall(sandbox.config)).changed).toBe(true);
    expect(await snapshotTreeBytes(paths.destination)).toEqual(closed);
    const installed = await installBloodHunterModule(sandbox.config, { apply: true });
    expect(installed.changed).toBe(true);
    expect(installed.backupPath).toBeUndefined();
    expect((await verifyBloodHunterInstall(sandbox.config)).packConsistent).toBe(true);
  }, 15_000);

  test('failed replacement retains validated staging and reports the no-backup state', async () => {
    const sandbox = await makeSandbox();
    await installBloodHunterModule(sandbox.config, { apply: true, now: () => new Date('2026-08-04T02:00:00.000Z') });
    const paths = bloodHunterLabPaths(sandbox.config);
    const destinationBefore = await inspectModuleTree(paths.destination, sandbox.config, true);
    await writeFile(join(paths.buildRoot, 'scripts', 'index.js'), 'export const fixtureVersion = 2;\n', 'utf8');
    await writeFile(paths.zipPath, await createDeterministicZip(paths.buildRoot));
    const buildAfter = await inspectModuleTree(paths.buildRoot, sandbox.config, true);
    let renameCalls = 0;
    await expect(installBloodHunterModule(sandbox.config, {
      apply: true,
      now: () => new Date('2026-08-04T03:00:00.000Z'),
      rename: async (from, to) => {
        renameCalls += 1;
        if (renameCalls === 1) throw new Error('synthetic stage swap failure');
        const fs = await import('node:fs/promises');
        await fs.rename(from, to);
      },
    })).rejects.toThrow(/install failed|stage swap/);
    const retained = await inspectModuleTree(paths.staging, sandbox.config, true);
    expect(retained.hash).toBe(buildAfter.hash);
    expect(renameCalls).toBe(1);
  }, 15_000);
});

interface Sandbox {
  root: string;
  repoRoot: string;
  labRoot: string;
  config: ReturnType<typeof createLabConfig>;
}

async function makeSandbox(): Promise<Sandbox> {
  const root = await mkdtemp(join(process.env.TEMP ?? process.cwd(), 'fvtt-bh-lab-test-'));
  temporaryRoots.push(root);
  const repoRoot = join(root, 'repo');
  const labRoot = join(root, 'lab');
  await mkdir(repoRoot, { recursive: true });
  await mkdir(labRoot, { recursive: true });
  await mkdir(join(labRoot, 'app/14.370'), { recursive: true });
  await writeFile(join(labRoot, 'app/14.370/package.json'), JSON.stringify({ name: 'foundryvtt', release: { generation: 14, build: 370 } }));
  const config = createLabConfig(repoRoot, {
    FVTT_OPS_LAB_ROOT: labRoot,
    FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: CLASSIC_LEVEL_ENTRY,
    FVTT_REFERENCE_CACHE_ROOT: join(root, 'reference-cache'),
  });
  const paths = bloodHunterLabPaths(config);
  await mkdir(join(paths.buildRoot, 'data'), { recursive: true });
  await mkdir(join(paths.buildRoot, 'scripts'), { recursive: true });
  await mkdir(join(paths.buildRoot, 'styles'), { recursive: true });
  await writeFile(join(paths.buildRoot, 'module.json'), await readFile(resolve(import.meta.dir, '../src/module.json')));
  await writeFile(join(paths.buildRoot, 'scripts', 'index.js'), 'export const fixtureVersion = 1;\n', 'utf8');
  await writeFile(join(paths.buildRoot, 'styles', 'migration.css'), '.fixture {}\n', 'utf8');
  const documents = {
    classes: [{ _id: 'aaaaaaaaaaaaaaaa', name: 'Fixture Class', type: 'class', img: 'icons/svg/book.svg', system: { activities: {} }, effects: [], flags: {} }],
    subclasses: [{ _id: 'bbbbbbbbbbbbbbbb', name: 'Fixture Subclass', type: 'subclass', img: 'icons/svg/book.svg', system: { activities: {} }, effects: [], flags: {} }],
    features: [{ _id: 'cccccccccccccccc', name: 'Fixture Feature', type: 'feat', img: 'icons/svg/book.svg', system: { activities: {} }, effects: [], flags: {} }],
  } as const;
  const identityDocuments = Object.entries(documents).flatMap(([pack, entries]) => entries.map((document) => ({ pack, id: document._id, uuid: moduleUuid(pack, document._id), name: document.name, type: document.type })));
  const identity = {
    schemaVersion: 1,
    moduleId: 'fvtt-blood-hunter-2024',
    version: '1.1.6',
    target: { foundry: '14.368', dnd5e: '6.0.2', rules: '2024', effectProfile: 'modded-v14' },
    sourceSha256: 'fixture-source',
    logicalHash: 'fixture-logical-hash',
    counts: { classes: 1, subclasses: 1, features: 1, ledger: 0, activities: 0 },
    packs: Object.entries(documents).map(([name, entries]) => ({ name, type: 'Item', documentIds: entries.map((entry) => entry._id), uuids: entries.map((entry) => moduleUuid(name, entry._id)) })),
    documents: identityDocuments,
    externalDnd5eUuids: [...EXPECTED_DND5E_EXTERNAL_UUIDS].sort(),
    externalReferenceContracts: [],
    activityCount: 0,
  };
  await writeFile(join(paths.buildRoot, 'data', 'identity-manifest.json'), `${JSON.stringify(identity, null, 2)}\n`, 'utf8');
  await writeFile(join(paths.buildRoot, 'data', 'owned-marker.json'), JSON.stringify({ schemaVersion: 1, owned: true, moduleId: 'fvtt-blood-hunter-2024', version: '1.1.6', logicalHash: identity.logicalHash }), 'utf8');
  await writeFile(join(paths.buildRoot, 'data', 'canonical-package.json'), '{}\n', 'utf8');
  await writeFile(join(paths.buildRoot, 'data', 'migration-contract.json'), '{}\n', 'utf8');
  await writeFile(join(paths.buildRoot, 'data', 'coverage-ledger.json'), '[]\n', 'utf8');
  await writeFile(join(paths.buildRoot, 'data', 'review.json'), '{}\n', 'utf8');
  for (const [pack, entries] of Object.entries(documents)) await writeLevelDbPack(join(paths.buildRoot, 'packs', pack), entries);
  await writeFile(paths.zipPath, await createDeterministicZip(paths.buildRoot));
  return { root, repoRoot, labRoot, config };
}

async function writeLevelDbPack(path: string, documents: readonly Record<string, unknown>[]): Promise<void> {
  const imported = await import(pathToFileURL(CLASSIC_LEVEL_ENTRY).href) as { ClassicLevel: new (path: string, options?: Record<string, unknown>) => any };
  const database = new imported.ClassicLevel(path, { createIfMissing: true, errorIfExists: true, keyEncoding: 'utf8', valueEncoding: 'json' });
  await database.open();
  try {
    const items = database.sublevel('items', { keyEncoding: 'utf8', valueEncoding: 'json' });
    for (const document of documents) await items.put(String(document._id), document);
  } finally {
    await database.close();
  }
  const fs = await import('node:fs/promises');
  await fs.unlink(join(path, 'LOCK')).catch(() => undefined);
}

async function readPackLayout(path: string): Promise<{ rootKeys: string[]; itemKeys: string[] }> {
  const imported = await import(pathToFileURL(CLASSIC_LEVEL_ENTRY).href) as { ClassicLevel: new (path: string, options?: Record<string, unknown>) => any };
  const database = new imported.ClassicLevel(path, { createIfMissing: false, readOnly: true, keyEncoding: 'utf8', valueEncoding: 'json' });
  await database.open();
  try {
    const items = database.sublevel('items', { keyEncoding: 'utf8', valueEncoding: 'json' });
    const rootKeys: string[] = [];
    for await (const [key] of database.iterator()) rootKeys.push(key);
    const itemKeys: string[] = [];
    for await (const [key] of items.iterator()) itemKeys.push(key);
    return { rootKeys: rootKeys.sort(), itemKeys: itemKeys.sort() };
  } finally {
    await database.close();
    await removeLevelDbLock(path);
  }
}

async function writeRootPseudoIndex(path: string): Promise<void> {
  const imported = await import(pathToFileURL(CLASSIC_LEVEL_ENTRY).href) as { ClassicLevel: new (path: string, options?: Record<string, unknown>) => any };
  const database = new imported.ClassicLevel(path, { createIfMissing: false, keyEncoding: 'utf8', valueEncoding: 'json' });
  await database.open();
  try {
    await database.put('!index', []);
  } finally {
    await database.close();
    await removeLevelDbLock(path);
  }
}

async function rewriteItemPackLayout(path: string): Promise<void> {
  const imported = await import(pathToFileURL(CLASSIC_LEVEL_ENTRY).href) as { ClassicLevel: new (path: string, options?: Record<string, unknown>) => any };
  const database = new imported.ClassicLevel(path, { createIfMissing: false, keyEncoding: 'utf8', valueEncoding: 'json' });
  await database.open();
  try {
    const items = database.sublevel('items', { keyEncoding: 'utf8', valueEncoding: 'json' });
    const entries = await items.iterator().all();
    const [key, value] = entries[0] ?? [];
    if (typeof key !== 'string') throw new Error('Synthetic runtime rewrite fixture needs an Item document.');
    await items.put(key, value);
  } finally {
    await database.close();
    await removeLevelDbLock(path);
  }
}

async function removeLevelDbLock(path: string): Promise<void> {
  const fs = await import('node:fs/promises');
  await fs.unlink(join(path, 'LOCK')).catch(() => undefined);
}

async function snapshotTreeBytes(root: string): Promise<Array<[string, string]>> {
  const files: Array<[string, string]> = [];
  async function visit(directory: string) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.name === 'LOCK') {
        const info = await lstat(path);
        files.push([relative(root, path), `LOCK:${info.size}:${info.mtimeMs}`]);
      } else files.push([relative(root, path), (await readFile(path)).toString('base64')]);
    }
  }
  await visit(root);
  return files.sort(([left], [right]) => left.localeCompare(right));
}
