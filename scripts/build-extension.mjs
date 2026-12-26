// Builds the Chrome extension "Amuwa Meeting Assistant" (docs/MEETING_ASSISTANT.md): a folder for "Load unpacked" and the same as a ZIP.
//   npm run build:extension                      chrome-extension/config.staging.json -> dist-extension/
//   node scripts/build-extension.mjs --config=<file> --out=<folder>
// Only the test CRM has a configuration here. A production one is added when the owner releases the feature.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import JSZip from 'jszip';

const arg = (name, fallback) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const root = path.resolve(import.meta.dirname, '..'), src = path.join(root, 'chrome-extension');
const config = JSON.parse(readFileSync(path.resolve(root, arg('config', 'chrome-extension/config.staging.json')), 'utf8'));
const url = new URL(config.crmUrl);
if (url.origin !== config.crmUrl) throw new Error('crmUrl is an origin without a path, for example https://test.amuwacorporation.com');
const base = path.resolve(root, arg('out', 'dist-extension')), out = path.join(base, 'amuwa-meeting-assistant');
rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, 'icons'), { recursive: true });

// a match pattern knows no port
const manifest = JSON.parse(readFileSync(path.join(src, 'manifest.json'), 'utf8').replaceAll('__CRM__', `${url.protocol}//${url.hostname}`));
manifest.name += config.nameSuffix ?? '';
writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
await build({
  entryPoints: { background: path.join(src, 'src/background.ts'), meet: path.join(src, 'src/meet.ts'), crm: path.join(src, 'src/crm.ts'), popup: path.join(src, 'src/popup.ts') },
  outdir: out, bundle: true, format: 'iife', target: 'chrome116', charset: 'utf8', legalComments: 'none', logLevel: 'warning',
  define: { __CRM_URL__: JSON.stringify(config.crmUrl), __ENVIRONMENT__: JSON.stringify(config.environment), __VERSION__: JSON.stringify(manifest.version) }
});
for (const f of ['popup.html', 'popup.css']) copyFileSync(path.join(src, f), path.join(out, f));
for (const f of readdirSync(path.join(src, 'icons'))) copyFileSync(path.join(src, 'icons', f), path.join(out, 'icons', f));

const zip = new JSZip(), folder = zip.folder('amuwa-meeting-assistant');
const add = (dir, to) => { for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) add(path.join(dir, e.name), to.folder(e.name)); else to.file(e.name, readFileSync(path.join(dir, e.name))); };
add(out, folder);
writeFileSync(path.join(base, `amuwa-meeting-assistant-${url.hostname.startsWith('test.') ? 'test-' : ''}${manifest.version}.zip`), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`Amuwa Meeting Assistant ${manifest.version} for ${config.crmUrl}: ${path.relative(root, out)}`);
