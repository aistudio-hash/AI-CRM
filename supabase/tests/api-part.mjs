// One part of the API test: `node supabase/tests/api-part.mjs 2/4 <in.ts> <out.ts>` writes the part of api_integration.test.ts that CI job 2 of 4 runs.
//
// The file is a shared beginning (accounts, teams, first customers) followed by one top-level `{ ... }` block per feature. Every part runs the whole
// beginning; each block belongs to exactly one part. Parts are runs of neighbouring blocks, in the file's order, balanced with api-durations.json (the
// seconds of a block in CI, by its first line; a block it does not know counts by its length). Nothing is left out: the parts of any n together are
// the file, which api-part.test.ts proves. 1/1 is the file unchanged.
//
// A block may use what an earlier block made. People are found by themselves: a block that calls the API as 'sh' runs with the earlier block that did
// tokens.set('sh', ...). Anything else is said in the block, `// needs: <the first words of a check of the other block>`, words only that block has;
// that block then runs in this part too (as well as in its own). A forgotten one fails loudly in CI, in the part where the block now runs alone; the one-by-one run is unchanged.
import { readFileSync, writeFileSync } from 'node:fs';

/** The top-level blocks: a line that is only `{` to the next line that starts with `}`. */
export function blocksOf(source) {
  const lines = source.split('\n'), blocks = [];
  let from = -1;
  lines.forEach((l, i) => {
    if (l === '{' && from < 0) from = i;
    else if (from >= 0 && l.startsWith('}')) {
      const title = (lines.slice(from + 1, i).find(x => x.trim() && !x.includes('// needs: ')) ?? '').trim().replace(/^\/\/\s*(-+\s*)?/, '').slice(0, 90);
      const needs = lines.slice(from + 1, i).map(x => /^\s*\/\/ needs: (.+?)(?: \(.*\))?$/.exec(x)?.[1].trim()).filter(Boolean);
      blocks.push({ from, to: i, title, needs }); from = -1;
    }
  });
  // the beginning ends with the last statement outside a block (the closing lines of the file apart): the blocks before it belong to it
  const inside = new Uint8Array(lines.length); for (const b of blocks) inside.fill(1, b.from, b.to + 1);
  const end = blocks.at(-1)?.to ?? -1;
  let last = -1;
  lines.forEach((l, i) => { if (i < end && !inside[i] && l.trim() && !/^(\/\/|\/\*|\s*\*)/.test(l)) last = i; });
  return { lines, blocks: blocks.filter(b => b.from > last) };
}

const people = text => new Set([...text.matchAll(/tokens\.set\(\s*'([\w.-]+)'/g)].map(m => m[1]));
const callers = text => new Set([...text.matchAll(/\w\(\s*'([\w.-]+)',\s*'(?:GET|POST|PATCH|PUT|DELETE)'/g), ...text.matchAll(/tokens\.get\(\s*'([\w.-]+)'/g)].map(m => m[1]));

/** tokens.set(`rcx_${name}`, ...) makes everybody whose name starts with rcx_. */
const families = text => [...text.matchAll(/tokens\.set\(\s*`([\w.-]+)\$\{/g)].map(m => m[1]);

/** For each block, the earlier blocks it cannot run without. */
export function needsOf(lines, blocks) {
  const text = blocks.map(b => lines.slice(b.from, b.to + 1).join('\n')), made = text.map(people), groups = text.map(families);
  const start = people(lines.slice(0, blocks[0]?.from ?? 0).join('\n'));
  return blocks.map((b, i) => {
    const out = new Set();
    const known = new Set(made.slice(0, i).flatMap(m => [...m]));
    const named = [...text[i].matchAll(/'([\w.-]+)'/g)].map(m => m[1]).filter(n => known.has(n));   // also: for (const who of ['sh', 'dh']) api(who, ...)
    for (const who of new Set([...callers(text[i]), ...named])) {
      if (start.has(who) || made[i].has(who) || groups[i].some(g => who.startsWith(g))) continue;
      const j = made.findLastIndex((m, k) => k < i && (m.has(who) || groups[k].some(g => who.startsWith(g))));
      // made by a helper of the block, tokens.set(key, ...): the first block that names them; not one that this block calls itself first
      const k = j >= 0 ? j : text.findIndex((t, x) => x < i && t.includes(`'${who}'`));
      if (k >= 0) out.add(k);
    }
    for (const n of b.needs) {
      const found = text.flatMap((t, k) => (k < i && t.includes(`'${n}`) ? [k] : []));
      if (found.length !== 1) throw new Error(`"needs: ${n}" (line ${b.from + 1}) names ${found.length} earlier blocks`);
      out.add(found[0]);
    }
    return out;
  });
}

export function split(blocks, count, seconds = {}) {
  const w = blocks.map(b => seconds[b.title] ?? Math.max(0.3, (b.to - b.from) / 90));
  const total = w.reduce((a, b) => a + b, 0), part = [];
  let sum = 0;
  // a block goes where its middle falls, so the order of the file is kept and no part can be empty of a neighbour
  blocks.forEach((_, i) => { part.push(Math.min(count, 1 + Math.floor(((sum + w[i] / 2) / total) * count))); sum += w[i]; });
  return part;
}

export function partOf(source, index, count, seconds) {
  const { lines, blocks } = blocksOf(source), part = split(blocks, count, seconds);
  const needs = needsOf(lines, blocks), mine = new Set(blocks.flatMap((_, i) => (part[i] === index ? [i] : [])));
  for (const i of mine) for (const n of needs[i]) mine.add(n);   // a Set visited while it grows: what the needed block needs is added too
  blocks.forEach((b, i) => {
    // same line numbers as the file, so an error points at the right line
    lines[b.from] = mine.has(i) ? `{ await __block(${JSON.stringify(b.title)});` : 'if (false) {';
  });
  return { text: lines.join('\n'), blocks: blocks.length, mine: mine.size, own: part.filter(p => p === index).length };
}

if (process.argv[1]?.endsWith('api-part.mjs')) {
  const [, , which, input, output] = process.argv;
  const m = /^(\d+)\/(\d+)$/.exec(which ?? '');
  if (!m || +m[1] < 1 || +m[1] > +m[2]) { console.error('usage: api-part.mjs <part>/<parts> <in.ts> <out.ts>'); process.exit(2); }
  const source = readFileSync(input, 'utf8');
  const seconds = JSON.parse(readFileSync(new URL('./api-durations.json', import.meta.url), 'utf8'));
  const r = partOf(source, +m[1], +m[2], seconds);
  // At the start of each block: note the time, and take the login off the connections an earlier block left it on (set_config on a pooled connection stays
  // there; which connection the next query gets depends on what ran before, so with other neighbours a block could act as somebody else).
  const timer = `const __times: [string, number][] = []; async function __block(t: string) { __times.push([t, Date.now()]);
 const idle = await Promise.all(Array.from({ length: db.idleCount }, () => db.connect())); for (const c of idle) { await c.query("select set_config('request.jwt.claims', '', false)"); c.release(); } }
 process.on('exit', () => { __times.push(['', Date.now()]);
 console.log('BLOCK SECONDS ' + JSON.stringify(Object.fromEntries(__times.slice(0, -1).map(([t, at], i) => [t, Math.round((__times[i + 1][1] - at) / 100) / 10])))); });`.replace(/\n/g, ' ');
  // after the imports of the file (they are hoisted anyway): the first line stays the first line
  writeFileSync(output, `${r.text}\n${''}`.replace('\nlet passed = 0;', `\n${timer} let passed = 0;`));
  console.log(`API test part ${m[1]} of ${m[2]}: the shared beginning, ${r.own} of ${r.blocks} blocks, and ${r.mine - r.own} earlier ones they need`);
}
