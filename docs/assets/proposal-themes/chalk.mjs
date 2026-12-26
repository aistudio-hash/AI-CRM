import { createRequire } from 'module'; import fs from 'fs'; const { chromium } = createRequire('/')('playwright');
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 2400, height: 576 } }); await p.goto('file://' + process.cwd() + '/chalk.html'); fs.mkdirSync('out', { recursive: true });
const ids = await p.$$eval('g.i', g => g.map(x => x.id));
for (const id of ids) { await p.evaluate(id => document.querySelectorAll('g.i').forEach(g => { g.style.display = g.id === id ? '' : 'none'; }), id); await p.screenshot({ path: `out/education-${id}.png`, omitBackground: true }); }
await b.close();
