// Bundles the CRM's recommendation rules (server/ba/researchRecommend.ts) into src/generated/ so the worker uses exactly the same rules as the app.
// esbuild comes from the CRM's own node_modules (one folder up), so the worker needs no extra dependency.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const here = path.dirname(fileURLToPath(import.meta.url));
await build({ entryPoints: [path.join(here, '..', 'server', 'ba', 'researchRecommend.ts')], bundle: true, format: 'esm', platform: 'node', outfile: path.join(here, 'src', 'generated', 'recommend.mjs'), logLevel: 'warning' });
console.log('Built src/generated/recommend.mjs');
