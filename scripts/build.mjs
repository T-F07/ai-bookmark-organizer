import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc')], { cwd: root, stdio: 'inherit' });
await mkdir(resolve(root, 'dist/ui'), { recursive: true });
await cp(resolve(root, 'manifest.json'), resolve(root, 'dist/manifest.json'));
await cp(resolve(root, 'src/partners.json'), resolve(root, 'dist/partners.json'));
await cp(resolve(root, 'src/_locales'), resolve(root, 'dist/_locales'), { recursive: true });
await cp(resolve(root, 'src/ui'), resolve(root, 'dist/ui'), { recursive: true });
const manifest = JSON.parse(await readFile(resolve(root, 'dist/manifest.json'), 'utf8'));
for (const entry of [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page]) {
  await readFile(resolve(root, 'dist', entry));
}
console.log('Built MV3 extension in dist/.');
