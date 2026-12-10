import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';

const LAB_ENVIRONMENT = {
  labRoot: 'FVTT_OPS_LAB_ROOT',
  evidenceRoot: 'FVTT_OPS_EVIDENCE_ROOT',
  backupRoot: 'FVTT_OPS_BACKUP_ROOT',
  testClassicLevelEntry: 'FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY',
  mirrorFoundryVersion: 'FVTT_OPS_MIRROR_FOUNDRY_VERSION',
} as const;

const CLASSIC_LEVEL_ENTRY_SEGMENTS = ['app', '14.364', 'node_modules', 'classic-level', 'index.js'] as const;

type Environment = Readonly<Record<string, string | undefined>>;

export interface FoundryLabConfig {
  repoRoot: string;
  labRoot: string;
  evidenceRoot: string;
  backupRoot: string;
  profiles: {
    serverMirror: { dataPath: string };
  };
}

export function createLabConfig(repoRoot = process.cwd(), environment: Environment = process.env): FoundryLabConfig {
  const root = resolve(repoRoot);
  const labRoot = resolve(environment[LAB_ENVIRONMENT.labRoot] || resolve(root, '.local/foundry-v14'));
  const evidenceRoot = resolve(environment[LAB_ENVIRONMENT.evidenceRoot] || resolve(labRoot, 'evidence'));
  const backupRoot = resolve(environment[LAB_ENVIRONMENT.backupRoot] || resolve(labRoot, 'backups'));
  // The server-mirror setting is validated independently of the pinned CI dependency.
  const mirrorVersion = environment[LAB_ENVIRONMENT.mirrorFoundryVersion]?.trim() || '14.364';
  if (mirrorVersion !== '14.364' && mirrorVersion !== '14.368') {
    throw new Error(`${LAB_ENVIRONMENT.mirrorFoundryVersion} supports only exact 14.364 or 14.368`);
  }
  assertConfiguredRootIsSpecific(root, labRoot, LAB_ENVIRONMENT.labRoot);
  assertConfiguredRootIsSpecific(root, evidenceRoot, LAB_ENVIRONMENT.evidenceRoot);
  assertConfiguredRootIsSpecific(root, backupRoot, LAB_ENVIRONMENT.backupRoot);

  return {
    repoRoot: root,
    labRoot,
    evidenceRoot,
    backupRoot,
    profiles: {
      serverMirror: { dataPath: resolve(labRoot, 'data/server-mirror') },
    },
  };
}

export function resolveConfiguredClassicLevelEntry(
  repoRoot = process.cwd(),
  environment: Environment = process.env,
): string {
  const explicitEntry = environment[LAB_ENVIRONMENT.testClassicLevelEntry]?.trim();
  if (explicitEntry) {
    if (!isAbsolute(explicitEntry)) {
      throw new Error(`${LAB_ENVIRONMENT.testClassicLevelEntry} must be an absolute file path`);
    }
    const entry = resolve(explicitEntry);
    const volumeRoot = parse(entry).root;
    const suffix = entry.slice(volumeRoot.length).toLowerCase().split(sep)
      .slice(-CLASSIC_LEVEL_ENTRY_SEGMENTS.length);
    if (!CLASSIC_LEVEL_ENTRY_SEGMENTS.every((segment, index) => suffix[index] === segment)) {
      throw new Error(`${LAB_ENVIRONMENT.testClassicLevelEntry} must name the Foundry 14.364 classic-level entry`);
    }
    assertNoReparsePathComponents(volumeRoot, entry, 'Foundry classic-level read-only test dependency');
    return entry;
  }
  const config = createLabConfig(repoRoot, environment);
  const entry = resolve(config.labRoot, ...CLASSIC_LEVEL_ENTRY_SEGMENTS);
  assertExactLabPath(config, entry, CLASSIC_LEVEL_ENTRY_SEGMENTS, 'Foundry classic-level read-only runtime entry');
  return entry;
}

export function assertExactLabPath(
  config: FoundryLabConfig,
  target: string,
  labRelativeSegments: readonly string[],
  label: string,
): void {
  const expected = resolve(config.labRoot, ...labRelativeSegments);
  if (relative(expected, resolve(target)) !== '') {
    throw new Error(`${label} must be the exact configured Foundry lab path: ${expected}`);
  }
  assertInsideLabRoot(config, target);
}

export function assertNoReparsePathComponents(root: string, target: string, label: string): void {
  const lexicalRoot = resolve(root);
  const lexicalTarget = resolve(target);
  if (resolvesOutside(lexicalRoot, lexicalTarget)) {
    throw new Error(`${label} escapes its approved root: ${lexicalTarget}`);
  }
  const rel = relative(lexicalRoot, lexicalTarget);
  let current = lexicalRoot;
  for (const segment of rel.split(sep).filter(Boolean)) {
    current = resolve(current, segment);
    try {
      const stats = lstatSync(current);
      if (stats.isSymbolicLink()) {
        throw new Error(`${label} contains an unsafe symlink, junction, or reparse point: ${current}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

function assertConfiguredRootIsSpecific(repoRoot: string, target: string, variable: string): void {
  const resolvedTarget = resolve(target);
  const volumeRoot = parse(resolvedTarget).root;
  if (relative(volumeRoot, resolvedTarget) === '' || relative(repoRoot, resolvedTarget) === '') {
    throw new Error(`${variable} must name a specific directory, not a volume or repository root: ${resolvedTarget}`);
  }
}

function resolvesOutside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

function resolveThroughExistingAncestor(target: string): string {
  let existingAncestor = resolve(target);
  const missingSegments: string[] = [];

  while (true) {
    try {
      const stats = lstatSync(existingAncestor);
      if (stats.isSymbolicLink()) {
        throw new Error(`Unsafe symlink or junction in path: ${existingAncestor}`);
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const parent = dirname(existingAncestor);
    if (parent === existingAncestor) return resolve(existingAncestor, ...missingSegments.reverse());
    missingSegments.push(basename(existingAncestor));
    existingAncestor = parent;
  }

  return resolve(realpathSync.native(existingAncestor), ...missingSegments.reverse());
}

function assertInsideLabRoot(config: FoundryLabConfig, target: string): void {
  const candidate = resolve(target);
  const approvedRoots = [...new Set([config.labRoot, config.evidenceRoot, config.backupRoot].map((root) => resolve(root)))];
  const approvedRoot = approvedRoots.find((root) => !resolvesOutside(root, candidate));
  if (!isAbsolute(candidate) || !approvedRoot) {
    throw new Error(`Target escapes Foundry lab root: ${candidate}`);
  }

  const volumeRoot = parse(approvedRoot).root;
  assertNoReparsePathComponents(volumeRoot, approvedRoot, 'Target escapes Foundry lab root; configured root');
  assertNoReparsePathComponents(approvedRoot, candidate, 'Target escapes Foundry lab root; path');
  const physicalRoot = resolveThroughExistingAncestor(approvedRoot);
  const physicalCandidate = resolveThroughExistingAncestor(candidate);
  if (resolvesOutside(physicalRoot, physicalCandidate)) {
    throw new Error(`Target escapes Foundry lab root: ${candidate}`);
  }
}
