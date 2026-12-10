import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LOCAL_SOURCE_CONTRACTS, selectSourceContractScope } from '../ciSourceContracts';
import type { LocalSourceContract } from '../ciSourceContracts';
import { createLocalSourceContractPlan } from '../runLocalSourceContracts';

const repositoryRoot = resolve(import.meta.dir, '../../..');
const sourceName = 'fixtures loads the locked source';
const contracts: readonly LocalSourceContract[] = [
  { id: 'whole', files: ['tests/fixtures/local-source.test.ts'], reason: 'Whole-file source contract.' },
  {
    id: 'mixed',
    files: ['tests/fixtures/mixed-source.test.ts'],
    testNames: [sourceName],
    reason: 'Only the named case requires the local source.',
  },
];
const wholeFile = contracts[0]!.files[0]!;
const mixedFile = contracts[1]!.files[0]!;

describe('audited local source contracts', () => {
  test('both public profiles select the entire inventory while there are no local source contracts', () => {
    const files = ['tests/legacy-next-inputs.test.ts', 'tools/legacy-next-inputs/index.test.mjs'];
    expect(LOCAL_SOURCE_CONTRACTS).toEqual([]);
    for (const profile of ['complete', 'portable'] as const) {
      expect(selectSourceContractScope(files, profile, 'unit|source')).toEqual({
        files, testNamePattern: 'unit|source', deferred: [],
      });
    }
  });

  test('portable scope removes exact whole-file and mixed contracts', () => {
    const portable = ['tests/legacy-next-inputs.test.ts', `${wholeFile}.companion.test.ts`];
    const files = [wholeFile, mixedFile, ...portable];
    expect(selectSourceContractScope(files, 'complete', '.*', contracts).files).toEqual(files);
    const result = selectSourceContractScope(files, 'portable', '^(?!separate gate$)', contracts);
    expect(result.files).toEqual([mixedFile, ...portable]);
    expect(result.deferred).toEqual(contracts);
    expect(selectSourceContractScope([wholeFile.replaceAll('/', '\\')], 'portable', '.*', contracts).files).toEqual([]);
    const selected = new RegExp(result.testNamePattern);
    expect(selected.test(sourceName)).toBeFalse();
    expect(selected.test(`${sourceName} additional assertion`)).toBeTrue();
    expect(selected.test(`prefix ${sourceName}`)).toBeTrue();
    expect(selected.test('separate gate')).toBeFalse();
    expect(new RegExp(selectSourceContractScope([mixedFile], 'portable', 'portable', contracts).testNamePattern).test('suite portable assertion')).toBeTrue();
  });

  test('invalid profiles, repository paths and patterns fail before scope selection', () => {
    expect(() => selectSourceContractScope([], 'typo' as 'portable', '.*')).toThrow('Unknown');
    for (const file of ['', '../outside.test.ts', 'src/../outside.test.ts', '/outside.test.ts', 'F:/outside.test.ts', '\\\\host\\share.test.ts', './tests/a.test.ts', 'tests//a.test.ts', 'tests/a.test.ts\0']) {
      expect(() => selectSourceContractScope([file], 'portable', '.*')).toThrow('Invalid repository');
    }
    expect(() => selectSourceContractScope([], 'complete', '[')).toThrow();
  });

  test('Bun excludes exact full names before callbacks and retains portable and near-match companions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'fvtt-source-filter-'));
    try {
      const [suite, ...rest] = sourceName.split(' ');
      const file = join(root, 'filter.test.ts');
      await writeFile(file, `import {describe,test,expect} from 'bun:test';
describe(${JSON.stringify(suite)},()=>{
test(${JSON.stringify(rest.join(' '))},()=>{throw new Error('LOCAL_SOURCE_CALLBACK_EXECUTED')});
test(${JSON.stringify(`${rest.join(' ')} additional assertion`)},()=>expect(true).toBe(true));
});
test('portable companion',()=>expect(true).toBe(true));`);
      const scope = selectSourceContractScope([mixedFile], 'portable', '.*', contracts);
      const child = Bun.spawn([process.execPath, 'test', file, '--test-name-pattern', scope.testNamePattern], { stdout: 'pipe', stderr: 'pipe' });
      const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      expect(exitCode).toBe(0);
      expect(stdout + stderr).not.toContain('LOCAL_SOURCE_CALLBACK_EXECUTED');
      expect(stdout + stderr).toContain('2 pass');
      expect(stdout + stderr).toContain('1 filtered out');
    } finally { await rm(root, { recursive: true }); }
  });

  test('the public local runner reports an empty catalog and rejects an unknown contract', () => {
    const runner = resolve(repositoryRoot, 'src/tools/runLocalSourceContracts.ts');
    const empty = Bun.spawnSync([process.execPath, 'run', runner]);
    expect(empty.exitCode).toBe(0);
    expect(empty.stdout.toString()).toContain('No local source contracts are registered');
    expect(() => createLocalSourceContractPlan(['unknown'])).toThrow('Unknown local source contract');
  });
});
