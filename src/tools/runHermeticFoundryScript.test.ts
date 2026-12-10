import { describe, expect, test } from 'bun:test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertHermeticCiEnvironment } from './ciEnvironmentCheck';
import { createHermeticFoundryEnvironment, runHermeticFoundryScript } from './runHermeticFoundryScript';

describe('hermetic Foundry package-script environment', () => {
  test('redirects every writable root to the sandbox and removes production connection settings', () => {
    const sandbox = join(tmpdir(), 'fvtt-ci-sandbox-fixture');
    const entry = join(tmpdir(), 'runtime/app/14.364/node_modules/classic-level/index.js');
    const inherited = {
      FVTT_OPS_LAB_ROOT: 'persistent-lab',
      FVTT_OPS_EVIDENCE_ROOT: 'persistent-evidence',
      FVTT_OPS_BACKUP_ROOT: 'persistent-backups',
      FVTT_OPS_FOUNDRY_ZIP: 'persistent-zip',
      FVTT_OPS_WORLD_ID: 'persistent-world',
      FVTT_OPS_PRODUCTION_SSH_TARGET: 'fixture-production',
      FVTT_OPS_PRODUCTION_DATA_PATH: 'fixture-data',
      FVTT_OPS_PRODUCTION_SSH_IDENTITY: 'fixture-key',
      fvtt_ops_production_ssh_identity: 'fixture-case-insensitive-key',
      fvtt_ops_lab_root: 'case-insensitive-shadow',
      UNRELATED_SETTING: 'preserved',
    };
    const environment = createHermeticFoundryEnvironment(inherited, sandbox, entry);

    expect(environment.FVTT_OPS_LAB_ROOT).toBe(join(sandbox, 'lab'));
    expect(environment.FVTT_OPS_EVIDENCE_ROOT).toBe(join(sandbox, 'evidence'));
    expect(environment.FVTT_OPS_BACKUP_ROOT).toBe(join(sandbox, 'backups'));
    expect(environment.FVTT_OPS_FOUNDRY_ZIP).toBe(join(sandbox, 'inputs', 'FoundryVTT-Node-14.364.zip'));
    expect(environment.FVTT_OPS_WORLD_ID).toBe('fvtt-v14-module-matrix');
    expect(environment.FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY).toBe(entry);
    expect(environment.FVTT_OPS_PRODUCTION_SSH_TARGET).toBeUndefined();
    expect(environment.FVTT_OPS_PRODUCTION_DATA_PATH).toBeUndefined();
    expect(environment.FVTT_OPS_PRODUCTION_SSH_IDENTITY).toBeUndefined();
    expect(environment.fvtt_ops_production_ssh_identity).toBeUndefined();
    expect(environment.fvtt_ops_lab_root).toBeUndefined();
    expect(environment.UNRELATED_SETTING).toBe('preserved');
    expect(inherited.FVTT_OPS_PRODUCTION_SSH_TARGET).toBe('fixture-production');
    expect(() => assertHermeticCiEnvironment(environment)).not.toThrow();
  });

  test('rejects a directory at the configured classic-level entry before starting a child', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hermetic-dependency-fixture-'));
    try {
      const entry = join(root, 'app/14.364/node_modules/classic-level/index.js');
      await mkdir(entry, { recursive: true });
      await expect(runHermeticFoundryScript('test-env:check', {
        FVTT_OPS_TEST_CLASSIC_LEVEL_ENTRY: entry,
      })).rejects.toThrow('not an ordinary file');
    } finally {
      await rm(root, { recursive: true });
    }
  });
});
