import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import {
  assertExactLabPath,
  assertNoReparsePathComponents,
  createLabConfig,
  resolveConfiguredClassicLevelEntry,
} from '../tools/foundryLabConfig';

const CLASSIC_LEVEL_PATH = 'app/14.364/node_modules/classic-level/index.js';

describe('standalone Foundry Lab configuration', () => {
  let root: string;
  let repo: string;

  beforeEach(() => {
    root = mkdtempSync(join(realpathSync.native(tmpdir()), 'lab-config-'));
    repo = join(root, 'repo');
  });

  afterEach(() => {
    rmSync(root, { recursive: true });
  });

  test('accepts the explicit absolute 14.364 entry outside the writable Lab', () => {
    const entry = join(root, 'runtime', CLASSIC_LEVEL_PATH);
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, '');
    expect(resolveConfiguredClassicLevelEntry(repo, {
      FVTT_OPS_LAB_ROOT: join(root, 'sandbox'),
      FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: '  ' + entry + '  ',
    })).toBe(entry);
  });

  test('rejects a relative entry and paths outside the exact pinned directory segments', () => {
    expect(() => resolveConfiguredClassicLevelEntry(repo, {
      FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: CLASSIC_LEVEL_PATH,
    })).toThrow('must be an absolute file path');
    for (const path of [
      'app/14.370/node_modules/classic-level/index.js',
      'app/14.364/main.js',
      'not-app/14.364/node_modules/classic-level/index.js',
    ]) {
      expect(() => resolveConfiguredClassicLevelEntry(repo, {
        FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: join(root, path),
      })).toThrow('must name the Foundry 14.364 classic-level entry');
    }
  });

  test('falls back to the configured or repository Lab under the same 14.364 pin', () => {
    const configuredLab = join(root, 'lab');
    expect(resolveConfiguredClassicLevelEntry(repo, {
      FVTT_OPS_LAB_ROOT: configuredLab,
      FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: ' ',
      FVTT_OPS_MIRROR_FOUNDRY_VERSION: ' 14.368 ',
    })).toBe(join(configuredLab, CLASSIC_LEVEL_PATH));

    const defaultLab = join(repo, '.local/foundry-v14');
    expect(resolveConfiguredClassicLevelEntry(repo, {})).toBe(join(defaultLab, CLASSIC_LEVEL_PATH));
    expect(createLabConfig(repo, {})).toEqual({
      repoRoot: repo,
      labRoot: defaultLab,
      evidenceRoot: join(defaultLab, 'evidence'),
      backupRoot: join(defaultLab, 'backups'),
      profiles: { serverMirror: { dataPath: join(defaultLab, 'data/server-mirror') } },
    });
  });

  test('validates the Lab, evidence and backup roots and the mirror version', () => {
    for (const key of ['FVTT_OPS_LAB_ROOT', 'FVTT_OPS_EVIDENCE_ROOT', 'FVTT_OPS_BACKUP_ROOT']) {
      for (const invalidRoot of [repo, parse(root).root]) {
        expect(() => resolveConfiguredClassicLevelEntry(repo, { [key]: invalidRoot }))
          .toThrow(key + ' must name a specific directory');
      }
    }
    expect(() => resolveConfiguredClassicLevelEntry(repo, {
      FVTT_OPS_MIRROR_FOUNDRY_VERSION: '14.370',
    })).toThrow('FVTT_OPS_MIRROR_FOUNDRY_VERSION supports only exact 14.364 or 14.368');
  });

  test('rejects inexact or escaping Lab destinations', () => {
    const config = createLabConfig(repo, {});
    expect(() => assertExactLabPath(config, config.profiles.serverMirror.dataPath, ['data', 'server-mirror'], 'Mirror'))
      .not.toThrow();
    expect(() => assertExactLabPath(config, join(config.labRoot, 'data/core-test'), ['data', 'server-mirror'], 'Mirror'))
      .toThrow('Mirror must be the exact configured Foundry lab path');
    expect(() => assertNoReparsePathComponents(config.labRoot, join(root, 'outside'), 'Mirror'))
      .toThrow('Mirror escapes its approved root');
  });

  test('rejects a junction at the configured Lab root and within the explicit entry path', () => {
    const target = join(root, 'target');
    const link = join(root, 'lab-junction');
    mkdirSync(dirname(join(target, CLASSIC_LEVEL_PATH)), { recursive: true });
    symlinkSync(target, link, 'junction');
    try {
      expect(() => resolveConfiguredClassicLevelEntry(repo, { FVTT_OPS_LAB_ROOT: link }))
        .toThrow('configured root contains an unsafe symlink, junction, or reparse point');
      expect(() => resolveConfiguredClassicLevelEntry(repo, {
        FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: join(link, CLASSIC_LEVEL_PATH),
      })).toThrow('read-only test dependency contains an unsafe symlink, junction, or reparse point');
    } finally {
      unlinkSync(link);
    }
  });

  test('rejects a junction inside a Lab installation destination', () => {
    const config = createLabConfig(repo, {});
    const target = join(root, 'target');
    const link = config.profiles.serverMirror.dataPath;
    mkdirSync(target);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link, 'junction');
    try {
      expect(() => assertExactLabPath(config, link, ['data', 'server-mirror'], 'Mirror'))
        .toThrow('path contains an unsafe symlink, junction, or reparse point');
    } finally {
      unlinkSync(link);
    }
  });
});
