import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));

export function manifestFor(source, target = 'chromium') {
  if (!['chromium', 'firefox'].includes(target)) throw new Error('Unknown build target: ' + target);
  const manifest = structuredClone(source);
  if (target === 'firefox') {
    delete manifest.minimum_chrome_version;
    manifest.background = { scripts: ['background/service-worker.js'], type: 'module', persistent: false };
    manifest.browser_specific_settings = { gecko: { id: 'ai-bookmark-organizer@github.io', strict_min_version: '127.0' } };
    // Firefox 127 uses optional_permissions for host permissions.
    manifest.optional_permissions = [...new Set([...(manifest.optional_permissions ?? []), ...(manifest.optional_host_permissions ?? [])])];
    delete manifest.optional_host_permissions;
  }
  return manifest;
}

export async function build(target = 'chromium') {
  const source = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'));
  const manifest = manifestFor(source, target);
  const directory = target === 'firefox' ? 'dist-firefox' : 'dist';
  const output = resolve(root, directory);
  execFileSync(process.execPath, [resolve(root, 'node_modules/typescript/bin/tsc'), '--outDir', output], { cwd: root, stdio: 'inherit' });
  await mkdir(resolve(output, 'ui'), { recursive: true });
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  await cp(resolve(root, 'src/partners.json'), resolve(output, 'partners.json'));
  await cp(resolve(root, 'src/_locales'), resolve(output, '_locales'), { recursive: true });
  await cp(resolve(root, 'src/ui'), resolve(output, 'ui'), { recursive: true });
  if (target === 'firefox') {
    // Lexical alias preserves the shared Promise-based business modules without
    // changing Firefox-owned globals or introducing a runtime polyfill library.
    for (const file of await readdir(output)) if (file.endsWith('.js')) {
      const path = resolve(output, file);
      let text = await readFile(path, 'utf8');
      if (/\bchrome\./.test(text)) text = 'const chrome = globalThis.browser;\n' + text;
      if (file === 'i18n.js') {
        const jsonImport = /import dictionaryData from ['"]\.\/locales\.json['"] with\s*\{\s*type:\s*['"]json['"]\s*\};/;
        if (!jsonImport.test(text)) throw new Error('Unexpected JSON import; refusing an incomplete Firefox build.');
        text = text.replace(jsonImport, "import dictionaryData from './locales-data.js';");
      }
      await writeFile(path, text.replaceAll('chrome://extensions/shortcuts', 'about:addons'));
    }
    // JSON import attributes are not supported by Firefox 127.
    const dictionaries = JSON.parse((await readFile(resolve(root, 'src/locales.json'), 'utf8')).replaceAll('chrome://extensions/shortcuts', 'about:addons'));
    await writeFile(resolve(output, 'locales-data.js'), 'export default ' + JSON.stringify(dictionaries) + ';\n');
    await writeFile(resolve(output, 'locales.json'), JSON.stringify(dictionaries, null, 2) + '\n');
    for (const file of ['index.html', 'options.html']) {
      const path = resolve(output, 'ui', file);
      await writeFile(path, (await readFile(path, 'utf8')).replaceAll('chrome://extensions/shortcuts', 'about:addons'));
    }
    await mkdir(resolve(output, 'background'), { recursive: true });
    await writeFile(resolve(output, 'background/service-worker.js'), "import '../background.js';\n");
  }
  for (const entry of [...(manifest.background.scripts ?? [manifest.background.service_worker]), manifest.action.default_popup, manifest.options_ui.page]) await readFile(resolve(output, entry));
  console.log(`Built ${target} MV3 extension in ${directory}/.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flags = process.argv.slice(2);
  if (flags.some(flag => !['--firefox', '--all'].includes(flag)) || flags.length > 1) throw new Error('Usage: node scripts/build.mjs [--firefox|--all]');
  if (flags.includes('--all')) { await build(); await build('firefox'); }
  else await build(flags.includes('--firefox') ? 'firefox' : 'chromium');
}
