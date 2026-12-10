import { GitCommandError, requireGitText, runGitCommand } from './gitCommand';

export type RepositoryHygieneRule =
  | 'disposable-generated-output'
  | 'generated-backup'
  | 'runtime-manifest'
  | 'local-workspace-state'
  | 'agent-tool-state'
  | 'private-operations-state'
  | 'migrated-private-artifact'
  | 'private-operations-reference'
  | 'upstream-reference-cache'
  | 'generated-local-media'
  | 'local-content-workspace'
  | 'credential-or-session-path'
  | 'local-runtime-state'
  | 'unclassified-root-scratch';

export interface RepositoryHygieneFinding {
  path: string;
  rule: RepositoryHygieneRule;
  message: string;
}

export interface RepositoryHygieneExecutionResult {
  exitCode: 0 | 1;
  stdout: string[];
  stderr: string[];
  findings: RepositoryHygieneFinding[];
}

export interface RepositoryHygieneDependencies {
  collectTrackedPaths?: () => string[];
  collectPrivateReferencePaths?: () => string[];
  repositoryRoot?: string;
  treeIsh?: string;
}

const RULE_MESSAGES: Record<RepositoryHygieneRule, string> = {
  'disposable-generated-output': 'Generated vault output belongs in the ignored output tree, not Git history.',
  'generated-backup': 'Workflow backup generations are local recovery state and must not be tracked.',
  'runtime-manifest': 'The sync manifest is machine-local workflow state and must be regenerated locally.',
  'local-workspace-state': 'Obsidian application, plugin, and workspace state is local tooling and must not be tracked.',
  'agent-tool-state': 'Agent-specific settings, plans, logs, and scratch state do not belong in the project repository.',
  'migrated-private-artifact': 'This migrated Foundry material belongs in its private repository.',
  'private-operations-reference': 'Use the public operations guide instead of private tool paths or endpoints.',
  'private-operations-state': 'Machine-specific production targets, handoffs, and maintenance scripts must stay in ignored operator storage.',
  'upstream-reference-cache': 'Large upstream/API mirrors are local reference caches; track only their small provenance and version locks.',
  'generated-local-media': 'Generated image candidates are local review artifacts until explicitly promoted with provenance.',
  'local-content-workspace': 'Operator translation queues and unsupported source-document workspaces are local content, not repository source.',
  'credential-or-session-path': 'Credential, cookie, or session material must never be tracked.',
  'local-runtime-state': 'Project-local Foundry/runtime state is machine-local and must not be tracked.',
  'unclassified-root-scratch': 'Root scratch/output paths must be promoted to a named source, fixture, tool, or documentation path.',
};

// anti-overfit: allow explicit-exception - Task 11 requires this CLI-generated Actor to remain tracked as the audited acceptance artifact.
const TRACKED_GENERATED_ACCEPTANCE_ARTIFACTS = new Set([
  'obsidian/dnd数据转fvttjson/output/warlock-of-the-rat-god.json',
]);

// Species packages and their accepted ledger are cumulative, validator-gated
// module build inputs rather than disposable CLI output. Keep this exception
// constrained to stable lowercase identifiers and the one ledger filename.
const TRACKED_SPECIES_ACCEPTANCE_ARTIFACT = /^obsidian\/[^/]+\/output\/species\/(?:accepted-ledger|[a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;
// The accepted ServerNext Species projection is a module build input at its
// explicit target directory. Do not allow arbitrary versions or nested output.
const TRACKED_NEXT_SPECIES_ACCEPTANCE_ARTIFACT = /^obsidian\/[^/]+\/output\/species\/v14-368\/(?!accepted-ledger\.json$)[a-z0-9]+(?:-[a-z0-9]+)*\.json$/;

const MIGRATED_FOUNDRY_DIRECTORIES = [
  'tools/foundry-ops',
  'tools/foundry-mcp',
  'tools/crystalbleed-v12',
  'foundry-modules/server-next-external-candidates',
  'foundry-modules/midi-qol',
  'foundry-modules/chat-memory-guard',
  'foundry-modules/fvtt-babele-rolltable-embed-translation',
  'foundry-modules/fvtt-battlefield-painter',
  'foundry-modules/fvtt-boss-combat-reminders',
  'foundry-modules/fvtt-exploration-roll-requests',
  'foundry-modules/fvtt-feature-cinematics',
  'foundry-modules/fvtt-house-rules',
  'foundry-modules/fvtt-injury-fading-spirits',
  'foundry-modules/fvtt-multiattack',
  'foundry-modules/fvtt-selected-token-sync',
  'foundry-modules/fvtt-suite-console',
  'foundry-modules/fvtt-trigger-engine',
  'foundry-modules/open-session-deck',
  'foundry-modules/session-monitor',
];

const MIGRATED_PRIVATE_REVIEW = /^docs\/reviews\/2026-12-(?:02-8080-|04-|05-|06-(?:exposure-manual-damage|eyeless-gm-ruling)[.]md$)/i;

export function inspectTrackedArtifactPaths(paths: string[]): RepositoryHygieneFinding[] {
  const findings: RepositoryHygieneFinding[] = [];
  for (const rawPath of paths) {
    const path = normalizePath(rawPath);
    const rule = classifyProhibitedPath(path);
    if (!rule) continue;
    findings.push({ path, rule, message: RULE_MESSAGES[rule] });
  }
  return findings;
}

export function executeRepositoryHygiene(
  dependencies: RepositoryHygieneDependencies = {},
): RepositoryHygieneExecutionResult {
  try {
    const { repositoryRoot, treeIsh } = dependencies;
    const tree = treeIsh === undefined ? undefined : requireGitText(
      ['rev-parse', '--verify', '--end-of-options', `${treeIsh}^{tree}`],
      { cwd: repositoryRoot },
    );
    const paths = dependencies.collectTrackedPaths?.() ?? collectTrackedPaths(repositoryRoot, tree);
    if (paths.length === 0) {
      return {
        exitCode: 1,
        stdout: [],
        stderr: ['repository hygiene failed: zero tracked paths were discovered'],
        findings: [],
      };
    }

    const findings = inspectTrackedArtifactPaths(paths);
    const privateReferences = dependencies.collectPrivateReferencePaths?.() ?? collectPrivateReferencePaths(repositoryRoot, tree);
    for (const path of privateReferences) {
      const rule = 'private-operations-reference';
      findings.push({ path, rule, message: RULE_MESSAGES[rule] });
    }
    if (findings.length === 0) {
      return {
        exitCode: 0,
        stdout: [`repository hygiene passed (${paths.length} tracked paths checked)`],
        stderr: [],
        findings,
      };
    }

    return {
      exitCode: 1,
      stdout: [],
      stderr: [
        `repository hygiene failed (${findings.length} finding${findings.length === 1 ? '' : 's'})`,
        ...findings.flatMap((finding) => [
          `${finding.path} ${finding.rule}`,
          `  ${finding.message}`,
        ]),
      ],
      findings,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      exitCode: 1,
      stdout: [],
      stderr: [`repository hygiene failed: ${message}`],
      findings: [],
    };
  }
}

function classifyProhibitedPath(path: string): RepositoryHygieneRule | null {
  if (/^obsidian\/[^/]+\/output_backup\//i.test(path)) return 'generated-backup';
  if (TRACKED_GENERATED_ACCEPTANCE_ARTIFACTS.has(path)) return null;
  if (TRACKED_SPECIES_ACCEPTANCE_ARTIFACT.test(path)) return null;
  if (TRACKED_NEXT_SPECIES_ACCEPTANCE_ARTIFACT.test(path)) return null;
  if (/^obsidian\/[^/]+\/output\//i.test(path)) return 'disposable-generated-output';
  if (/(?:^|\/)\.fvtt-sync-manifest\.json$/i.test(path)) return 'runtime-manifest';
  if (/(?:^|\/)\.obsidian(?:\/|$)/i.test(path)) return 'local-workspace-state';
  if (/^(?:\.sisyphus|\.gemini|\.qwen|\.superpowers|docs\/superpowers)(?:\/|$)/i.test(path)) return 'agent-tool-state';
  const lowerPath = path.toLowerCase();
  if (MIGRATED_FOUNDRY_DIRECTORIES.some(directory => lowerPath === directory || lowerPath.startsWith(`${directory}/`))
    || MIGRATED_PRIVATE_REVIEW.test(path)) return 'migrated-private-artifact';
  if (isPrivateOperationsPath(path)) return 'private-operations-state';
  if (/^references\/foundry-v12-api(?:-core(?:-text)?)?(?:\/|$)/i.test(path)) return 'upstream-reference-cache';
  if (/^obsidian\/[^/]+\/images\/generated-monsters(?:\/|$)/i.test(path)) return 'generated-local-media';
  if (/^data\/need_tran(?:\/|$)/i.test(path) || /^data\/[^/]+\.docx$/i.test(path)) return 'local-content-workspace';
  if (/^\.local(?:\/|$)/i.test(path)) return 'local-runtime-state';
  if (isCredentialOrSessionPath(path)) return 'credential-or-session-path';
  if (isUnclassifiedRootScratch(path)) return 'unclassified-root-scratch';
  return null;
}

function isCredentialOrSessionPath(path: string): boolean {
  const basename = path.split('/').at(-1) ?? path;
  if (/^\.env(?:\.|$)/i.test(basename) && !/\.(?:example|sample|template)$/i.test(basename)) return true;
  if (/\.(?:cookies?|pem|key)$/i.test(basename)) return true;
  if (/^(?:id_rsa|id_ed25519)$/i.test(basename)) return true;
  return /(?:^|\/)(?:secrets?|credentials?)(?:\/|$)/i.test(path)
    || /(?:^|\/)[^/]*cookie-header[^/]*$/i.test(path);
}

function isPrivateOperationsPath(path: string): boolean {
  return /^docs\/private(?:\/|$)/i.test(path)
    || /^docs\/plans\/2026-07-27-cor-cotn-production-migration\.md$/i.test(path)
    || /^docs\/runbooks\/(?:2026-07-22-fvtt-8080-maintenance-(?:plan|report)|2026-07-28-cor-cotn-production-migration-report|FVTT-REMOTE-OPERATIONS-HANDOFF\.zh-CN)\.md$/i.test(path)
    || /^docs\/runbooks\/scripts\/fvtt-8080-[^/]+$/i.test(path);
}

function isUnclassifiedRootScratch(path: string): boolean {
  return /^(?:debug-[^/]+|temp-items(?:\/|$)|temp(?:\/|-[^/]+)|output(?:\/|\.json$)|test_[^/]+\.js$|verify\.ts$)/i.test(path);
}

function collectTrackedPaths(cwd?: string, tree?: string): string[] {
  const args = tree
    ? ['ls-tree', '-r', '-z', '--full-tree', '--name-only', tree]
    : ['ls-files', '-z', '--full-name', '--', ':/'];
  return requireGitText(['-c', 'core.quotepath=false', ...args], { cwd, preserveStdout: true })
    .split('\0').filter(Boolean);
}

function collectPrivateReferencePaths(cwd?: string, tree?: string): string[] {
  const result = runGitCommand([
    'grep', '-z', '-I', '-l', '-i', '-E', '--full-name',
    '-e', "(^|[^a-z0-9_])[a-z]:[\\\\/]+([^\\\\/[:cntrl:]\"'`]+[\\\\/]+)*private-tools([\\\\/]|[^a-z0-9_-]|$)",
    '-e', String.raw`(^|[^0-9.])127\.0\.0\.2:[0-9]{4,5}([^0-9]|$)`,
    '-e', String.raw`[a-z0-9_-]+-gm-credential\.[a-z0-9]+`,
    ...(tree ? [tree] : ['--cached']),
    '--', ':/',
  ], { cwd, preserveStdout: true });
  if (result.ok) {
    const paths = result.stdout.split('\0').filter(Boolean);
    // Git prefixes tree-mode matches with the name of the tree it searched.
    return tree ? paths.map(path => path.slice(tree.length + 1)) : paths;
  }
  if (result.status === 1 && !result.stderr && !result.errorCode) return [];
  throw new GitCommandError(result);
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function runCli(args: string[]): void {
  const [flag, treeIsh] = args;
  if (args.length && (args.length !== 2 || flag !== '--tree' || !treeIsh)) {
    console.error('Usage: bun run hygiene:repository -- [--tree <ref>]');
    process.exitCode = 1;
    return;
  }
  const result = executeRepositoryHygiene({ treeIsh });
  for (const line of result.stdout) console.log(line);
  for (const line of result.stderr) console.error(line);
  process.exitCode = result.exitCode;
}

if (import.meta.main) {
  runCli(process.argv.slice(2));
}
