import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const root = import.meta.dir;
const source = join(root, 'src');
const moduleRoot = join(root, 'dist', 'module');
const archive = join(root, 'dist', 'fvtt-exploration-roll-requests.zip');
const stylesheet = 'styles/requests.css';
const assets = ['module.json', stylesheet, 'lang/en.json', 'lang/zh-CN.json'];
const files = [...assets, 'scripts/index.js'];

const manifest = JSON.parse(await readFile(join(source, 'module.json'), 'utf8'));
const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
if (manifest.id !== 'fvtt-exploration-roll-requests' || manifest.version !== metadata.version) {
  throw new Error('Module manifest and workspace package must agree on the version.');
}

const build = await Bun.build({
  target: 'browser',
  format: 'esm',
  entrypoints: [join(source, 'index.ts')],
  outdir: join(moduleRoot, 'scripts'),
  naming: 'index.js',
});
if (!build.success) throw new AggregateError(build.logs, 'Exploration Roll Requests browser build failed.');

for (const name of assets) {
  const destination = join(moduleRoot, name);
  await mkdir(dirname(destination), { recursive: true });
  if (name === stylesheet) {
    const [moduleCss, pickerCss] = await Promise.all([
      readFile(join(source, stylesheet), 'utf8'),
      readFile(join(root, '..', 'choice-picker.css'), 'utf8'),
    ]);
    await writeFile(destination, [moduleCss, pickerCss].join('\n'));
  } else await copyFile(join(source, name), destination);
}

const local: Buffer[] = [];
const directory: Buffer[] = [];
let offset = 0;
for (const file of files) {
  const name = Buffer.from(file);
  const contents = await readFile(join(moduleRoot, file));
  const crc = Bun.hash.crc32(contents);
  // The stored ZIP contains exactly the files exposed to Foundry.
  const entry = Buffer.alloc(30);
  entry.writeUInt32LE(0x04034b50);
  entry.writeUInt16LE(20, 4);
  entry.writeUInt32LE(crc, 14);
  entry.writeUInt32LE(contents.length, 18);
  entry.writeUInt32LE(contents.length, 22);
  entry.writeUInt16LE(name.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(contents.length, 20);
  central.writeUInt32LE(contents.length, 24);
  central.writeUInt16LE(name.length, 28);
  central.writeUInt32LE(offset, 42);

  local.push(entry, name, contents);
  directory.push(central, name);
  offset += entry.length + name.length + contents.length;
}

const centralDirectory = Buffer.concat(directory);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(centralDirectory.length, 12);
end.writeUInt32LE(offset, 16);
await writeFile(archive, Buffer.concat([...local, centralDirectory, end]));
console.log(JSON.stringify({ version: manifest.version, moduleRoot, archive, files }, null, 2));
