import { expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const require = createRequire(import.meta.url);
const config = require('../.dependency-cruiser.cjs');
const excluded = new RegExp(config.options.exclude.path);

test('nested test helpers and standalone test entrypoints remain test-only boundaries', () => {
  const rule = config.forbidden.find((r: { name: string }) => r.name === 'no-production-to-tests');
  const testCaller = new RegExp(rule.from.pathNot), testTarget = new RegExp(rule.to.path);
  for (const file of [
    'tests/helpers/legacy-next-inputs.mjs',
    'foundry-modules/fvtt-custom-conditions/tests/build-identity.test.ts',
    'tools/legacy-next-inputs/index.test.mjs',
    'tools/example/tests.mjs',
    'packages/parser/src/__tests__/input.test.ts',
  ]) {
    expect(testCaller.test(file)).toBe(true);
    expect(testTarget.test(file)).toBe(true);
  }
  for (const file of [
    'foundry-modules/fvtt-custom-conditions/src/index.ts',
    'tools/foundryLabConfig.ts',
    'tools/run-foundry-patch.ts',
    'packages/parser/src/testsupport.ts',
  ]) {
    expect(testCaller.test(file)).toBe(false);
    expect(testTarget.test(file)).toBe(false);
  }
});

test('architecture excludes dependencies at every depth and checks retained tool and module code', () => {
  for (const file of [
    'node_modules/x/index.js',
    'foundry-modules/fvtt-json-forge/node_modules/zod/index.js',
  ]) expect(excluded.test(file)).toBe(true);
  for (const file of [
    'foundry-modules/fvtt-json-forge/build.ts',
    'tools/foundryLabConfig.ts',
    'tools/run-foundry-patch.ts',
    'packages/blood-hunter-v14/src/source.ts',
  ]) expect(excluded.test(file)).toBe(false);
});

test('the published source-metadata surface exposes only the unchanged read-only functions', async () => {
  const manifest = JSON.parse(readFileSync(resolve(root, 'packages/blood-hunter-v14/package.json'), 'utf8'));
  expect(manifest.exports['./source-metadata']).toBe('./src/source-metadata.ts');
  const api = await import('../packages/blood-hunter-v14/src/source-metadata');
  expect(Object.keys(api).sort()).toEqual([
    'assertBloodHunterSourceBytes', 'collectBloodHunterFeatures', 'validateBloodHunterEnrichedSource',
  ]);
  expect(api.validateBloodHunterEnrichedSource({}).ok).toBe(false);
  expect(() => api.assertBloodHunterSourceBytes('untrusted source')).toThrow('SHA-256');
});
