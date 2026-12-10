import { cp, lstat, mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { assertExactLabPath, createLabConfig, type FoundryLabConfig } from '../../tools/foundryLabConfig.ts';
import { buildModule, MODULE_ID, MODULE_VERSION } from './build.ts';

const APPROVED_LAB = resolve('F:/FoundryLab/foundry-v14');
const REPO_ROOT = resolve(import.meta.dir, '../..');

export function createModuleLabConfig(): FoundryLabConfig { return createLabConfig(REPO_ROOT); }

function modulePaths(config: FoundryLabConfig) {
  return {
    destination: resolve(config.profiles.serverMirror.dataPath, 'Data/modules', MODULE_ID),
    staging: resolve(config.profiles.serverMirror.dataPath, 'Data/modules', `.${MODULE_ID}.installing`),
    buildRoot: resolve(config.repoRoot, 'foundry-modules', MODULE_ID, 'dist/module'),
  };
}

export function assertApprovedLab(config: FoundryLabConfig): void {
  if (resolve(config.labRoot).toLocaleLowerCase('en') !== APPROVED_LAB.toLocaleLowerCase('en')) throw new Error(`Refusing installation outside the approved local Lab: ${APPROVED_LAB}`);
}

export async function installLocal(config = createModuleLabConfig(), apply = false): Promise<Record<string, unknown>> {
  assertApprovedLab(config);
  const paths = modulePaths(config);
  assertExactLabPath(config, paths.destination, ['data', 'server-mirror', 'Data', 'modules', MODULE_ID], 'Custom Conditions destination');
  assertExactLabPath(config, paths.staging, ['data', 'server-mirror', 'Data', 'modules', `.${MODULE_ID}.installing`], 'Custom Conditions staging');
  await buildModule();
  if (await exists(paths.destination)) throw new Error(`Refusing to overwrite an existing module at ${paths.destination}; no backup or overwrite is permitted.`);
  if (await exists(paths.staging)) throw new Error(`Stale staging directory exists: ${paths.staging}`);
  const preview = { apply, destination: paths.destination, buildRoot: paths.buildRoot, production: false, backup: false };
  if (!apply) return preview;
  try {
    await mkdir(resolve(paths.destination, '..'), { recursive: true });
    await cp(paths.buildRoot, paths.staging, { recursive: true, errorOnExist: true, force: false });
    const expected = await hashTree(paths.buildRoot); const actual = await hashTree(paths.staging);
    if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Staged module bytes differ from the built artifact.');
    await rename(paths.staging, paths.destination); await assertOwned(paths.destination, true);
    return { ...preview, changed: true, hash: treeHash(actual) };
  } catch (error) { if (await exists(paths.staging)) await rm(paths.staging, { recursive: true }); throw error; }
}

export async function verifyInstall(config = createModuleLabConfig()): Promise<Record<string, unknown>> {
  assertApprovedLab(config); const paths = modulePaths(config); assertExactLabPath(config, paths.destination, ['data', 'server-mirror', 'Data', 'modules', MODULE_ID], 'Custom Conditions destination'); await buildModule(); await assertOwned(paths.destination, true);
  const expected = await hashTree(paths.buildRoot); const actual = await hashTree(paths.destination); if (JSON.stringify(expected) !== JSON.stringify(actual)) throw new Error('Installed module bytes differ from the current deterministic build.');
  return { ok: true, destination: paths.destination, version: MODULE_VERSION, hash: treeHash(actual), runtimeVerified: false };
}

async function assertOwned(path: string, exactVersion: boolean): Promise<void> {
  const stats = await lstat(path); if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error(`Unsafe module path: ${path}`);
  const manifest = JSON.parse(await readFile(resolve(path, 'module.json'), 'utf8')) as Record<string, unknown>;
  if (manifest.id !== MODULE_ID || (exactVersion && manifest.version !== MODULE_VERSION)) throw new Error(`Refusing to accept a foreign module at ${path}`);
}

export async function hashTree(root: string): Promise<Array<{ path: string; sha256: string }>> {
  const result: Array<{ path: string; sha256: string }> = [];
  async function visit(directory: string): Promise<void> { const entries = await readdir(directory, { withFileTypes: true }); entries.sort((a, b) => a.name.localeCompare(b.name, 'en')); for (const entry of entries) { const path = resolve(directory, entry.name); const stats = await lstat(path); if (stats.isSymbolicLink()) throw new Error(`Module tree contains a symlink/junction: ${path}`); if (stats.isDirectory()) await visit(path); else if (stats.isFile()) result.push({ path: path.slice(root.length + 1).replace(/\\/g, '/'), sha256: createHash('sha256').update(await readFile(path)).digest('hex') }); } }
  await visit(root); return result;
}

export function treeHash(entries: Array<{ path: string; sha256: string }>): string { return createHash('sha256').update(JSON.stringify(entries)).digest('hex'); }
async function exists(path: string): Promise<boolean> { return Boolean(await lstat(path).catch(() => undefined)); }
