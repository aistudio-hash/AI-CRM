// Builds the Chrome extension "Amuwa Meeting Assistant" (docs/MEETING_ASSISTANT.md): a folder for "Load unpacked" and the same as a ZIP.
//   npm run build:extension                      chrome-extension/config.staging.json -> dist-extension/
//   node scripts/build-extension.mjs --config=<file> --out=<folder>
// Only the test CRM has a configuration here. A production one is added when the owner releases the feature.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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
const define = { __CRM_URL__: JSON.stringify(config.crmUrl), __ENVIRONMENT__: JSON.stringify(config.environment), __VERSION__: JSON.stringify(manifest.version) };
await build({
  entryPoints: { background: path.join(src, 'src/background.ts'), meet: path.join(src, 'src/meet.ts'), crm: path.join(src, 'src/crm.ts'), popup: path.join(src, 'src/popup.ts') },
  outdir: out, bundle: true, format: 'iife', target: 'chrome116', charset: 'utf8', legalComments: 'none', logLevel: 'warning',
  define
});
await build({
  entryPoints: { offscreen: path.join(src, 'src/speech/offscreen.ts'), setup: path.join(src, 'src/setup.ts') }, outdir: out, bundle: true, format: 'iife', target: 'chrome116', charset: 'utf8', legalComments: 'none', logLevel: 'warning', define: { ...define, __MODEL_HOST__: JSON.stringify(config.modelHost ?? '') }
});
// a classic worker: it loads the Shruti engine, which is no module, from inside the extension
await build({ entryPoints: { whistle: path.join(src, 'src/speech/whistle.worker.ts') }, outdir: out, bundle: true, format: 'iife', platform: 'browser', target: 'chrome116', charset: 'utf8', legalComments: 'none', logLevel: 'warning', define: { __MODEL_HOST__: JSON.stringify(config.modelHost ?? '') } });
// the speech engines: their code and their WebAssembly are inside the extension; only the language packs' data files are downloaded
await build({
  entryPoints: { asr: path.join(src, 'src/speech/asr.worker.ts'), ctc: path.join(src, 'src/speech/ctc.worker.ts'), vad: path.join(src, 'src/speech/vad.worker.ts') }, outdir: out, bundle: true, format: 'esm', platform: 'browser', target: 'chrome116', minify: true, charset: 'utf8', legalComments: 'none', logLevel: 'error',
  define: { __MODEL_HOST__: JSON.stringify(config.modelHost ?? '') }
});
const ort = path.dirname(createRequire(import.meta.url).resolve('onnxruntime-web/wasm'));
for (const d of ['ort', 'assets', 'needle']) mkdirSync(path.join(out, d), { recursive: true });
for (const f of ['ort-wasm-simd-threaded', 'ort-wasm-simd-threaded.asyncify']) for (const e of ['mjs', 'wasm']) copyFileSync(path.join(ort, `${f}.${e}`), path.join(out, 'ort', `${f}.${e}`));
for (const f of readdirSync(path.join(src, 'assets'))) copyFileSync(path.join(src, 'assets', f), path.join(out, 'assets', f));
for (const f of readdirSync(path.join(src, 'vendor/needle'))) copyFileSync(path.join(src, 'vendor/needle', f), path.join(out, 'needle', f));
for (const f of ['popup.html', 'popup.css', 'offscreen.html', 'setup.html', 'INSTALL.txt', 'THIRD_PARTY.txt']) copyFileSync(path.join(src, f), path.join(out, f));
for (const f of readdirSync(path.join(src, 'icons'))) copyFileSync(path.join(src, 'icons', f), path.join(out, 'icons', f));

const zip = new JSZip(), folder = zip.folder('amuwa-meeting-assistant');
const add = (dir, to) => { for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) add(path.join(dir, e.name), to.folder(e.name)); else to.file(e.name, readFileSync(path.join(dir, e.name))); };
add(out, folder);
writeFileSync(path.join(base, `amuwa-meeting-assistant-${url.hostname.startsWith('test.') ? 'test-' : ''}${manifest.version}.zip`), await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
console.log(`Amuwa Meeting Assistant ${manifest.version} for ${config.crmUrl}: ${path.relative(root, out)}`);
