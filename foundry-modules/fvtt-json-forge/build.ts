import { cp, lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { FORGE_PDF_ENGINE_VERSION } from '@fvtt-json-generator/forge-browser-runtime/pdf-types';

export const MODULE_ID = 'fvtt-json-forge' as const;
export const MODULE_VERSION = '0.7.0' as const;
export const RELEASE_TAG = `${MODULE_ID}-v${MODULE_VERSION}` as const;
export const REPOSITORY_URL = 'https://github.com/bill34345/fvtt-content-workbench' as const;
export const MANIFEST_URL = `https://raw.githubusercontent.com/bill34345/fvtt-content-workbench/master/foundry-modules/${MODULE_ID}/src/module.json` as const;
export const DOWNLOAD_URL = `${REPOSITORY_URL}/releases/download/${RELEASE_TAG}/${MODULE_ID}-${MODULE_VERSION}.zip` as const;

const packageRoot = resolve(import.meta.dir);
const sourceRoot = resolve(packageRoot, 'src');
const distRoot = resolve(packageRoot, 'dist');
const moduleRoot = resolve(distRoot, 'module');
const repoRoot = resolve(packageRoot, '../..');

const browserAdapterAliases = new Map([
  [bunPath(resolve(repoRoot, 'packages/parser/src/i18n.ts')), bunPath(resolve(repoRoot, 'packages/forge-browser-runtime/src/adapters/i18n.ts'))],
  [bunPath(resolve(repoRoot, 'packages/generation/src/resources.ts')), bunPath(resolve(repoRoot, 'packages/forge-browser-runtime/src/adapters/resources.ts'))],
  [bunPath(resolve(repoRoot, 'packages/generation/src/stableId.ts')), bunPath(resolve(repoRoot, 'packages/forge-browser-runtime/src/adapters/stableId.ts'))],
  [bunPath(resolve(repoRoot, 'packages/generation/src/spellsMapper.ts')), bunPath(resolve(repoRoot, 'packages/forge-browser-runtime/src/adapters/spellsMapper.ts'))],
  [bunPath(resolve(repoRoot, 'packages/generation/src/v14SpellCatalog.ts')), bunPath(resolve(repoRoot, 'packages/forge-browser-runtime/src/adapters/v14SpellCatalog.ts'))],
]);

export async function buildModule(): Promise<{ moduleRoot: string; files: string[] }> {
  if (await exists(distRoot)) await rm(distRoot, { recursive: true });
  await mkdir(resolve(moduleRoot, 'scripts'), { recursive: true });
  await buildBrowserBundle({
    entrypoint: resolve(sourceRoot, 'index.ts'),
    outdir: resolve(moduleRoot, 'scripts'),
    naming: 'index.js',
  });

  await mkdir(resolve(moduleRoot, 'templates'), { recursive: true });
  await mkdir(resolve(moduleRoot, 'styles'), { recursive: true });
  await cp(resolve(sourceRoot, 'icons'), resolve(moduleRoot, 'icons'), { recursive: true });
  await cp(resolve(sourceRoot, 'module.json'), resolve(moduleRoot, 'module.json'));
  await cp(resolve(sourceRoot, 'third-party-licenses.txt'), resolve(moduleRoot, 'third-party-licenses.txt'));
  await cp(resolve(sourceRoot, 'templates/forge-actor.hbs'), resolve(moduleRoot, 'templates/forge-actor.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-item.hbs'), resolve(moduleRoot, 'templates/forge-item.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-spell.hbs'), resolve(moduleRoot, 'templates/forge-spell.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-intake.hbs'), resolve(moduleRoot, 'templates/forge-intake.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-encounter.hbs'), resolve(moduleRoot, 'templates/forge-encounter.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-gear.hbs'), resolve(moduleRoot, 'templates/forge-gear.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-connection.hbs'), resolve(moduleRoot, 'templates/forge-connection.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-workspace.hbs'), resolve(moduleRoot, 'templates/forge-workspace.hbs'));
  await cp(resolve(sourceRoot, 'templates/forge-guide.hbs'), resolve(moduleRoot, 'templates/forge-guide.hbs'));
  await cp(resolve(sourceRoot, 'guide'), resolve(moduleRoot, 'guide'), {
    recursive: true,
    filter: path => !path.endsWith('guide-source.json'),
  });
  await cp(resolve(sourceRoot, 'styles/fvtt-json-forge.css'), resolve(moduleRoot, 'styles/fvtt-json-forge.css'));
  await copyPdfReaderAssets(resolve(moduleRoot, 'vendor/pdfjs'));

  const manifest = JSON.parse(await readFile(resolve(moduleRoot, 'module.json'), 'utf8')) as Record<string, unknown>;
  validateManifest(manifest);
  const browserText = await readFile(resolve(moduleRoot, 'scripts/index.js'), 'utf8');
  assertBrowserBundleSafe(browserText);

  const files = await collectFiles(moduleRoot);
  // Include the compiled variant and its UI, excluding the generated identifier itself.
  const digest = createHash('sha256');
  const workspace = resolve(moduleRoot, 'templates/forge-workspace.hbs');
  for (const file of files) {
    const name = relative(moduleRoot, file).replace(/\\/gu, '/');
    if (!/^(?:scripts|templates|styles|icons)\//u.test(name)) continue;
    digest.update(name).update('\0').update(await readFile(file)).update('\0');
  }
  const template = await readFile(workspace, 'utf8');
  if (!template.includes('data-forge-build="source"')) throw new Error('Forge 工作台缺少构建标识位置。');
  await writeFile(workspace, template.replace('data-forge-build="source"', `data-forge-build="${digest.digest('hex').slice(0, 12)}"`));
  return { moduleRoot, files: files.map((file) => relative(moduleRoot, file).replace(/\\/g, '/')) };
}

export async function copyPdfReaderAssets(destination: string): Promise<void> {
  const packagePath = Bun.resolveSync('pdfjs-dist/package.json', resolve(repoRoot, 'packages/forge-browser-runtime'));
  const pdfRoot = resolve(packagePath, '..');
  const manifest = JSON.parse(await readFile(packagePath, 'utf8'));
  if (manifest.version !== FORGE_PDF_ENGINE_VERSION) throw new Error('Forge PDF package version differs from the reader contract.');
  await mkdir(destination, { recursive: true });
  for (const file of ['pdf.mjs', 'pdf.worker.mjs']) {
    await cp(resolve(pdfRoot, 'build', file), resolve(destination, file));
  }
  for (const directory of ['cmaps', 'standard_fonts']) {
    await cp(resolve(pdfRoot, directory), resolve(destination, directory), { recursive: true });
  }
  await cp(resolve(pdfRoot, 'LICENSE'), resolve(destination, 'LICENSE'));
}

export interface BrowserBundleOptions {
  entrypoint: string;
  outdir: string;
  naming: string;
}

export async function buildBrowserBundle(options: BrowserBundleOptions): Promise<string> {
  const workspaceAliases = await loadWorkspaceAliases();
  const bundle = await Bun.build({
    entrypoints: [options.entrypoint],
    outdir: options.outdir,
    naming: options.naming,
    target: 'browser',
    format: 'esm',
    splitting: false,
    minify: false,
    sourcemap: 'none',
    plugins: [browserAdapterPlugin(workspaceAliases)],
  });
  if (!bundle.success) throw new Error(`FVTT JSON Forge browser build failed: ${bundle.logs.map((log) => log.message).join('; ')}`);
  return resolve(options.outdir, options.naming);
}

export function validateManifest(manifest: Record<string, unknown>): void {
  if (manifest.id !== MODULE_ID || manifest.version !== MODULE_VERSION) throw new Error('FVTT JSON Forge manifest identity/version drifted.');
  if (manifest.url !== `${REPOSITORY_URL}/tree/master/foundry-modules/${MODULE_ID}`) throw new Error('FVTT JSON Forge project URL drifted.');
  if (manifest.manifest !== MANIFEST_URL || manifest.download !== DOWNLOAD_URL) throw new Error('FVTT JSON Forge release URLs drifted.');
  const compatibility = asRecord(manifest.compatibility);
  if (compatibility.minimum !== '14.368' || compatibility.verified !== '14.370' || compatibility.maximum !== '14.999') {
    throw new Error('FVTT JSON Forge must retain the verified Core baseline and admit the Core 14 major.');
  }
  if (JSON.stringify(manifest.esmodules) !== JSON.stringify(['scripts/index.js'])) throw new Error('FVTT JSON Forge browser entry drifted.');
  const systems = Array.isArray(asRecord(manifest.relationships).systems) ? asRecord(manifest.relationships).systems : [];
  const dnd5e = systems.map((entry: unknown) => asRecord(entry)).find((entry: Record<string, any>) => entry.id === 'dnd5e');
  const systemCompatibility = asRecord(dnd5e?.compatibility);
  if (systemCompatibility.minimum !== '6.0.6' || systemCompatibility.verified !== '6.0.6' || systemCompatibility.maximum !== '6.999.999') {
    throw new Error('FVTT JSON Forge must declare the native dnd5e 6 baseline and major ceiling.');
  }
  if (manifest.socket !== false) throw new Error('FVTT JSON Forge must not declare a socket.');
}

export function assertBrowserBundleSafe(bundle: string): void {
  const forbidden = [
    /(?:from\s*["']|import\s*\(\s*["']|require\s*\(\s*["'])(?:node:|fs|path|os|url|crypto|child_process|sharp|crawlee|ssh)/iu,
    /(?:^|["'\s])node:(?:fs|path|os|url|crypto|child_process)/iu,
    /process\.env/iu,
    /\bBun\./u,
  ];
  const match = forbidden.find((pattern) => pattern.test(bundle));
  if (match) throw new Error(`FVTT JSON Forge browser bundle contains a forbidden server dependency: ${String(match)}`);
}

async function loadWorkspaceAliases(): Promise<Map<string, string>> {
  const packageNames = [
    'assets-icons',
    'contracts',
    'forge-browser-runtime',
    'forge-gateway-protocol',
    'generation',
    'ingest-plaintext',
    'intake-ai',
    'models',
    'parser',
    'spell-manifest-contracts',
    'workflows',
  ];
  const aliases = new Map<string, string>();
  for (const packageName of packageNames) {
    const packageRoot = resolve(repoRoot, 'packages', packageName);
    const manifest = JSON.parse(await readFile(resolve(packageRoot, 'package.json'), 'utf8')) as {
      name?: string;
      exports?: Record<string, string>;
    };
    if (!manifest.name || !manifest.exports) continue;
    for (const [subpath, target] of Object.entries(manifest.exports)) {
      if (typeof target !== 'string') continue;
      const specifier = subpath === '.' ? manifest.name : `${manifest.name}/${subpath.slice(2)}`;
      aliases.set(specifier, resolve(packageRoot, target));
    }
  }
  const jsYamlImport = resolve(repoRoot, 'packages/parser/node_modules/js-yaml/dist/js-yaml.mjs');
  if (await exists(jsYamlImport)) aliases.set('js-yaml', await realpath(jsYamlImport));
  const openccImport = resolve(repoRoot, 'packages/parser/node_modules/opencc-js/dist/esm/full.js');
  if (await exists(openccImport)) aliases.set('opencc-js', await realpath(openccImport));
  return aliases;
}

export function browserAdapterPlugin(workspaceAliases: ReadonlyMap<string, string>): any {
  return {
    name: 'fvtt-json-forge-browser-adapters',
    setup(build: any) {
      build.onResolve({ filter: /.*/ }, (args: { path: string; resolveDir: string }) => {
        if (args.path === 'node:crypto' || args.path === 'crypto') {
          return { path: bunPath(resolve(repoRoot, 'packages/forge-browser-runtime/src/adapters/crypto.ts')) };
        }
        const workspaceReplacement = workspaceAliases.get(args.path);
        if (workspaceReplacement) {
          const adapter = browserAdapterAliases.get(bunPath(workspaceReplacement));
          return { path: bunPath(adapter ?? workspaceReplacement) };
        }
        // Bun 1.3.14 on Windows requires normalized paths for this bundled ESM dependency graph.
        if (args.path === 'parse5' || args.path.startsWith('entities/')) {
          return { path: bunPath(Bun.resolveSync(args.path, args.resolveDir)) };
        }
        const candidate = resolve(args.resolveDir, args.path);
        const replacement = findBrowserAdapter(candidate);
        if (replacement) return { path: replacement };
        if (args.path.startsWith('.') || isAbsolute(args.path)) {
          const source = resolveExistingSource(candidate);
          if (source) return { path: bunPath(source) };
        }
        return undefined;
      });
    },
  };
}

async function collectFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, 'en'));
    for (const entry of entries) {
      const file = resolve(current, entry.name);
      const stats = await lstat(file);
      if (stats.isSymbolicLink()) throw new Error(`FVTT JSON Forge build contains a symlink: ${file}`);
      if (stats.isDirectory()) await visit(file);
      else if (stats.isFile()) files.push(file);
    }
  }
  await visit(directory);
  return files;
}

function asRecord(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};
}

async function exists(path: string): Promise<boolean> {
  return Boolean(await lstat(path).catch(() => undefined));
}

function bunPath(path: string): string {
  return path.replace(/\\/g, '/');
}

function findBrowserAdapter(candidate: string): string | undefined {
  for (const path of [candidate, `${candidate}.ts`, `${candidate}.tsx`, resolve(candidate, 'index.ts')]) {
    const replacement = browserAdapterAliases.get(bunPath(path));
    if (replacement) return replacement;
  }
  return undefined;
}

function resolveExistingSource(candidate: string): string | undefined {
  for (const path of [candidate, `${candidate}.ts`, `${candidate}.tsx`, `${candidate}.js`, `${candidate}.mjs`,
    `${candidate}.json`, resolve(candidate, 'index.ts'), resolve(candidate, 'index.tsx'), resolve(candidate, 'index.js')]) {
    if (statSync(path, { throwIfNoEntry: false })?.isFile()) return path;
  }
  return undefined;
}

if (import.meta.main) console.log(JSON.stringify({ ok: true, ...(await buildModule()) }, null, 2));
