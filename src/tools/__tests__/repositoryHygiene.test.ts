import { describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  executeRepositoryHygiene,
  inspectTrackedArtifactPaths,
} from '../repositoryHygiene';
import { requireGitText } from '../gitCommand';

const noPrivateReferences = { collectPrivateReferencePaths: () => [] };

describe('repository hygiene gate', () => {
  it('classifies every prohibited artifact boundary while allowing named source and fixture paths', () => {
    const findings = inspectTrackedArtifactPaths([
      'AGENTS.md',
      'obsidian/dnd数据转fvttjson/input/white-tusk-shaman.md',
      'src/core/generator/__tests__/fixtures/white-tusk-shaman.md',
      'docs/acceptance/locked-evidence.json',
      'obsidian\\dnd数据转fvttjson\\output\\white-tusk-shaman.json',
      'obsidian/dnd数据转fvttjson/output_backup/white-tusk-shaman.old.json',
      'obsidian/dnd数据转fvttjson/.fvtt-sync-manifest.json',
      'obsidian/dnd数据转fvttjson/.obsidian/plugins/dataview/main.js',
      '.sisyphus/plans/old-agent-plan.md',
      '.gemini/settings.json',
      '.qwen/settings.json',
      '.superpowers/sdd/session.json',
      'docs/superpowers/plans/internal-plan.md',
      'docs/runbooks/FVTT-REMOTE-OPERATIONS-HANDOFF.zh-CN.md',
      'references/foundry-v12-api/classes/client.Actor.html',
      'references/foundry-v12-api-core/index.html',
      'references/foundry-v12-api-core-text/classes/client.Actor.txt',
      'obsidian/dnd数据转fvttjson/images/generated-monsters/local-candidate.png',
      'data/need_tran/pending-actor.json',
      'data/local-source.docx',
      '.env',
      '.local/foundry-v14/data/options.json',
      'secrets/session.cookies',
      'debug-parser.ts',
      'temp-items/shield.json',
      'temp-dragon.json',
      'output/dragon.json',
      'output.json',
      'test_regex.js',
      'verify.ts',
    ]);

    expect(findings.map((finding) => [finding.path, finding.rule])).toEqual([
      ['obsidian/dnd数据转fvttjson/output/white-tusk-shaman.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output_backup/white-tusk-shaman.old.json', 'generated-backup'],
      ['obsidian/dnd数据转fvttjson/.fvtt-sync-manifest.json', 'runtime-manifest'],
      ['obsidian/dnd数据转fvttjson/.obsidian/plugins/dataview/main.js', 'local-workspace-state'],
      ['.sisyphus/plans/old-agent-plan.md', 'agent-tool-state'],
      ['.gemini/settings.json', 'agent-tool-state'],
      ['.qwen/settings.json', 'agent-tool-state'],
      ['.superpowers/sdd/session.json', 'agent-tool-state'],
      ['docs/superpowers/plans/internal-plan.md', 'agent-tool-state'],
      ['docs/runbooks/FVTT-REMOTE-OPERATIONS-HANDOFF.zh-CN.md', 'private-operations-state'],
      ['references/foundry-v12-api/classes/client.Actor.html', 'upstream-reference-cache'],
      ['references/foundry-v12-api-core/index.html', 'upstream-reference-cache'],
      ['references/foundry-v12-api-core-text/classes/client.Actor.txt', 'upstream-reference-cache'],
      ['obsidian/dnd数据转fvttjson/images/generated-monsters/local-candidate.png', 'generated-local-media'],
      ['data/need_tran/pending-actor.json', 'local-content-workspace'],
      ['data/local-source.docx', 'local-content-workspace'],
      ['.env', 'credential-or-session-path'],
      ['.local/foundry-v14/data/options.json', 'local-runtime-state'],
      ['secrets/session.cookies', 'credential-or-session-path'],
      ['debug-parser.ts', 'unclassified-root-scratch'],
      ['temp-items/shield.json', 'unclassified-root-scratch'],
      ['temp-dragon.json', 'unclassified-root-scratch'],
      ['output/dragon.json', 'unclassified-root-scratch'],
      ['output.json', 'unclassified-root-scratch'],
      ['test_regex.js', 'unclassified-root-scratch'],
      ['verify.ts', 'unclassified-root-scratch'],
    ]);
  });

  it('rejects migrated private artifacts across checkout path styles and keeps public neighbors', () => {
    const migrated = [
      './tools/foundry-ops/src/cli.ts',
      String.raw`TOOLS\Foundry-MCP\readiness.ts`,
      'tools/crystalbleed-v12/index.ts',
      'foundry-modules/server-next-external-candidates/package.json',
      'foundry-modules/midi-qol/build.mjs',
      'foundry-modules/chat-memory-guard/src/module.json',
      'foundry-modules/fvtt-babele-rolltable-embed-translation/src/module.json',
      'foundry-modules/fvtt-battlefield-painter/src/module.json',
      'foundry-modules/fvtt-boss-combat-reminders/src/module.json',
      'foundry-modules/fvtt-exploration-roll-requests/src/module.json',
      'foundry-modules/fvtt-feature-cinematics/src/module.json',
      'foundry-modules/fvtt-house-rules/src/module.json',
      'foundry-modules/fvtt-injury-fading-spirits/src/module.json',
      'foundry-modules/fvtt-multiattack',
      'foundry-modules/fvtt-selected-token-sync/src/module.json',
      'foundry-modules/fvtt-suite-console/src/module.json',
      'foundry-modules/fvtt-trigger-engine/src/module.json',
      'foundry-modules/open-session-deck/src/module.json',
      'foundry-modules/session-monitor/src/module.json',
      'docs/reviews/2026-12-02-8080-session-console-audit.md',
      'docs/reviews/2026-12-04-private-ops.md',
      'docs/reviews/2026-12-05-private-ops.md',
      'docs/reviews/2026-12-06-exposure-manual-damage.md',
      'docs/reviews/2026-12-06-eyeless-gm-ruling.md',
    ];
    const retained = [
      'tools/foundryLabConfig.ts',
      'tools/run-foundry-patch.ts',
      'tools/foundry-mcp-guide.md',
      'tools/legacy-next-inputs/manifest.json',
      'foundry-modules/fvtt-blood-hunter-2024/src/module.json',
      'references/third-party/midi-qol/README.snapshot.md',
      'docs/reviews/2026-12-02-public-release.md',
      'docs/reviews/2026-12-06-public-release.md',
      'docs/runbooks/foundry-mcp-readiness.md',
    ];

    const result = executeRepositoryHygiene({ ...noPrivateReferences, collectTrackedPaths: () => [...migrated, ...retained] });
    expect(result.exitCode).toBe(1);
    expect(result.findings.map(({ path, rule }) => [path, rule])).toEqual(
      migrated.map(path => [path.replaceAll('\\', '/').replace(/^\.\//, ''), 'migrated-private-artifact']),
    );
  });

  it('scans all indexed and committed text, including source and fixtures', () => {
    const repositoryRoot = mkdtempSync(join(tmpdir(), 'fvtt-repository-hygiene-'));
    const git = (...args: string[]) => requireGitText(args, { cwd: repositoryRoot });
    const script = fileURLToPath(new URL('../repositoryHygiene.ts', import.meta.url));
    try {
      git('init', '-q');
      mkdirSync(join(repositoryRoot, 'src', '__fixtures__'), { recursive: true });
      writeFileSync(join(repositoryRoot, 'public.md'), [
        'X:/ExampleRoot/private-tools-notes.txt',
        'https://example.invalid/private-tools',
        '127.0.0.1:39999',
        '127.0.0.2:399999',
        '1127.0.0.2:39999',
        'sample-gm-credentials.py',
      ].join('\n'));
      git('add', '.');
      const commit = (message: string) => {
        git('-c', 'user.name=Hygiene fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', message);
        return git('rev-parse', 'HEAD');
      };
      const clean = commit('Clean boundary');

      const restricted = [
        ['src/location.ts', ['X:', 'ExampleRoot', 'private-tools', 'helper.py'].join('/')],
        ['src/windows.ts', ['Y:', 'Example Root', 'Nested', 'PRIVATE-TOOLS', 'helper.py'].join('\\')],
        ['src/__fixtures__/endpoint.json', ['127.0.0.2', '39999'].join(':')],
        ['工具手册.html', ['sample', 'gm-credential.py'].join('-')],
      ] as const;
      for (const [path, value] of restricted) writeFileSync(join(repositoryRoot, path), value);
      git('add', '.');
      const dirty = commit('Restricted references');
      writeFileSync(join(repositoryRoot, 'src/location.ts'), 'This change has not been staged.');

      const expected = restricted.map(([path]) => [path, 'private-operations-reference']).sort();
      for (const treeIsh of [undefined, dirty]) {
        const result = executeRepositoryHygiene({ repositoryRoot, treeIsh });
        expect(result.exitCode).toBe(1);
        expect(result.findings.map(({ path, rule }) => [path, rule]).sort()).toEqual(expected);
      }
      const cli = (ref: string) => spawnSync(process.execPath, [script, '--tree', ref], {
        cwd: join(repositoryRoot, 'src'), encoding: 'utf8', windowsHide: true,
      });
      const refused = cli(dirty);
      expect(refused.status).toBe(1);
      for (const [path, rule] of expected) expect(refused.stderr).toContain(`${path} ${rule}`);
      expect(cli(clean).status).toBe(0);
      expect(cli('missing-ref').status).toBe(1);

      for (const [path] of restricted) writeFileSync(join(repositoryRoot, path), 'Public example.');
      git('add', '.');
      expect(executeRepositoryHygiene({ repositoryRoot }).exitCode).toBe(0);
      expect(executeRepositoryHygiene({ repositoryRoot, treeIsh: dirty }).findings).toHaveLength(4);
    } finally {
      rmSync(repositoryRoot, { recursive: true });
    }
  });

  it('passes a nonzero clean tracked tree and reports the checked path count', () => {
    const result = executeRepositoryHygiene({
      ...noPrivateReferences,
      collectTrackedPaths: () => [
        'AGENTS.md',
        'src/tools/repositoryHygiene.ts',
        'src/tools/__tests__/fixtures/golden-item.json',
      ],
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout: ['repository hygiene passed (3 tracked paths checked)'],
      stderr: [],
      findings: [],
    });
  });

  it('allows only the explicitly approved Rat Warlock generated acceptance artifact', () => {
    const findings = inspectTrackedArtifactPaths([
      'obsidian/dnd数据转fvttjson/output/warlock-of-the-rat-god.json',
      'obsidian/dnd数据转fvttjson/output/another-rat-warlock.json',
    ]);

    expect(findings.map((finding) => [finding.path, finding.rule])).toEqual([
      ['obsidian/dnd数据转fvttjson/output/another-rat-warlock.json', 'disposable-generated-output'],
    ]);
  });

  it('allows only stable Species acceptance JSONs inside the vault output tree', () => {
    const findings = inspectTrackedArtifactPaths([
      'obsidian/dnd数据转fvttjson/output/species/accepted-ledger.json',
      'obsidian/dnd数据转fvttjson/output/species/ogre.json',
      'obsidian/dnd数据转fvttjson/output/species/v14-368/ogre.json',
      'obsidian/dnd数据转fvttjson/output/species/v14-368/Ogre.json',
      'obsidian/dnd数据转fvttjson/output/species/v14-369/ogre.json',
      'obsidian/dnd数据转fvttjson/output/species/v14-368/ogre/review.json',
      'obsidian/dnd数据转fvttjson/output/species/v14-368/accepted-ledger.json',
      'obsidian/dnd数据转fvttjson/output/species/Ogre.json',
      'obsidian/dnd数据转fvttjson/output/species/ogre/review.json',
      'obsidian/dnd数据转fvttjson/output/items/ogre.json',
    ]);

    expect(findings.map((finding) => [finding.path, finding.rule])).toEqual([
      ['obsidian/dnd数据转fvttjson/output/species/v14-368/Ogre.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output/species/v14-369/ogre.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output/species/v14-368/ogre/review.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output/species/v14-368/accepted-ledger.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output/species/Ogre.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output/species/ogre/review.json', 'disposable-generated-output'],
      ['obsidian/dnd数据转fvttjson/output/items/ogre.json', 'disposable-generated-output'],
    ]);
  });

  it('fails closed for prohibited paths, zero tracked paths, and Git collection errors', () => {
    const prohibited = executeRepositoryHygiene({
      ...noPrivateReferences,
      collectTrackedPaths: () => ['src/index.ts', 'output/actor.json'],
    });
    expect(prohibited.exitCode).toBe(1);
    expect(prohibited.stderr.join('\n')).toContain('unclassified-root-scratch');
    expect(prohibited.stderr.join('\n')).toContain('output/actor.json');

    const zero = executeRepositoryHygiene({ collectTrackedPaths: () => [] });
    expect(zero).toEqual(expect.objectContaining({
      exitCode: 1,
      stderr: ['repository hygiene failed: zero tracked paths were discovered'],
    }));

    const gitError = executeRepositoryHygiene({
      collectTrackedPaths: () => {
        throw new Error('git ls-files failed (exit 128): not a git repository');
      },
    });
    expect(gitError).toEqual(expect.objectContaining({
      exitCode: 1,
      stderr: ['repository hygiene failed: git ls-files failed (exit 128): not a git repository'],
    }));
  });
});
