/** The small ending of each n8n Code node. `nodeCode` puts in front of it only the engine rules that node uses, so every node runs the tested code. */
export const NODES = {
  // runs before anything is spent: join a running job, reuse a recent report in the same language, or refuse when too busy (2026-11-14)
  'Guard: busy or duplicate?': `
const job = $('Check the request').first().json.job;
return [{ json: guardDecision(job, $input.all().map((i) => i.json), Date.now()) }];`,
  // nearby businesses from map data (Geoapify, 2026-11-10): two planning nodes and two HTTP Request nodes (the key is an n8n credential)
  'Plan nearby search': `
return [{ json: nearbyGeocodePlan($('Check the request').first().json.job) }];`,
  'Plan nearby businesses': `
const store = typeof $getWorkflowStaticData === 'function' ? $getWorkflowStaticData('global') : {};
return [{ json: nearbyPlacesPlan($('Check the request').first().json.job, $input.first().json, store, Date.now()) }];`,
  'Make the search questions': `
const j = $('Check the request').first().json.job;
let nearby = { places: [], source: 'none', credits: 0 };
try {
  const store = typeof $getWorkflowStaticData === 'function' ? $getWorkflowStaticData('global') : null;
  nearby = nearbyResult(j, $('Plan nearby businesses').first().json, $('Geoapify: nearby businesses').first().json, store, Date.now());
} catch (e) { nearby = { places: [], source: 'none', reason: 'nearby step did not run', credits: 0 } }
// 2026-11-14: two questions, one item each (own, rival): the next HTTP Request node sends both to Claude at the same time
// BA 2026-12-08: the searches are reserved against the Rs 5 budget before they are sent (at most 4, never 0 per question)
const plan = searchBudgetPlan(j);
return searchPrompts({ ...j, nearby: nearby.places }, plan).map((q) => ({ json: { ...q, nearby, plan } }));`,
  'Search the web': `
// the answers of both questions, in the order they were asked, merged into one search result
const out = parseSearchResponses($input.all().map((i) => i.json || {}), $('Check the request').first().json.job, new Date().toISOString());
return [{ json: out }];`,
  'Collect the search results': `
const search = $('Search the web').first().json;
// BA: the map places (2.5 / 5 / 8 km) go to the competitor screening as well as to the search question
let nearby = [];
try { const mk = $('Make the search questions').first().json; nearby = (mk && mk.nearby && mk.nearby.places) || []; } catch (e) { nearby = []; }
return [{ json: collect({ ...$('Check the request').first().json.job, nearby }, search, search.retrievedAt || new Date().toISOString()) }];`,
  'Website facts': `
const c = $('Collect the search results').first().json;
const res = $input.first().json;
return [{ json: { facts: inspectWebsite(res && res.structured ? {} : res, c.job, c.structured.retrievedAt) } }];`,
  // the website audit in stages: these Code nodes only plan requests and read answers; HTTP Request nodes between them fetch
  'Plan audit robots': `
const c = $('Collect the search results').first().json;
return auditPlanRobots(c.job, c.structured, $('Website facts').first().json.facts).map((json) => ({ json }));`,
  'Plan audit pages': `
const plan = $('Plan audit robots').all().map((i) => i.json);
return auditPlanPages(plan, $input.all().map((i) => i.json)).map((json) => ({ json }));`,
  'Plan audit extra pages': `
const robotsPlan = $('Plan audit robots').all().map((i) => i.json);
const robotsGot = $('Fetch audit robots').all().map((i) => i.json);
const pagesPlan = $('Plan audit pages').all().map((i) => i.json);
return auditPlanExtra(robotsPlan, robotsGot, pagesPlan, $input.all().map((i) => i.json)).map((json) => ({ json }));`,
  'Audit the sites': `
const c = $('Collect the search results').first().json;
const stage = (plan, got) => ({ plan: $(plan).all().map((i) => i.json), got: $(got).all().map((i) => i.json) });
const stages = [stage('Plan audit robots', 'Fetch audit robots'), stage('Plan audit pages', 'Fetch audit pages'), stage('Plan audit extra pages', 'Fetch audit extra pages')];
return [{ json: { audit: auditFromFetched(c.job, c.structured, $('Website facts').first().json.facts, stages, new Date().toISOString()) } }];`,
  'Build the brief': `
const c = $('Collect the search results').first().json;
const a = $('Audit the sites').first().json || {};
// BA 2026-12-08: the writer runs only if what the searches cost plus its worst case fits the Rs 5 budget; otherwise local: true (templates)
const usage = ($('Search the web').first().json || {}).usage || {};
return [{ json: writerDecision(buildBrief(c.job, c.structured, $('Website facts').first().json.facts, a.audit), usage) }];`,
  'Check the report': `
const c = $('Collect the search results').first().json;
const search = $('Search the web').first().json || {};
const a = $('Audit the sites').first().json || {};
const inp = $input.first().json || {};
let out = assembleReport(c.job, c.structured, $('Website facts').first().json.facts, inp, Boolean(search.searchUsed), search, a.audit || null);
let writer = inp.local === true ? 'template (budget)' : 'claude-haiku-5-5';
// BA 2026-12-08: research runs once per client and its searches are paid, so a failed writer gives the template report, never a lost run
if (!out.ok && inp.local !== true) { writer = 'template (writer failed: ' + out.reason + ')'; out = assembleReport(c.job, c.structured, $('Website facts').first().json.facts, { local: true }, Boolean(search.searchUsed), search, a.audit || null); }
return [{ json: out.ok ? { ok: true, resultJson: out.resultJson, writer } : out }];`,
  'Plain words and fill-up': `
const inp = $input.first().json;
if (!inp.ok) return [{ json: inp }];
const rep = plainWords(JSON.parse(inp.resultJson));
// businesses of the same kind near the owner, from map data (Geoapify / OpenStreetMap): shown as map facts, never as verified rivals
let places = [];
try { const mk = $('Make the search questions').first().json; places = (mk && mk.nearby && mk.nearby.places) || []; } catch (e) { places = []; }
rep.nearby = nearbyForReport(places);
// BA 2026-12-08: what this report cost, from the token counts the API returned (an estimate; the bill is in the Anthropic console)
try {
  let wu = null;
  try { const w = $('Claude: write the report').first().json; wu = (w && w.body && w.body.usage) || null; } catch (e) { wu = null; }
  if (/^template/.test(inp.writer || '') && !/failed/.test(inp.writer || '')) wu = null;
  rep.cost = costRecord($('Make the search questions').first().json.plan, ($('Search the web').first().json || {}).usage || {}, wu, inp.writer || 'unknown');
} catch (e) { rep.cost = null; }
return [{ json: { ok: true, resultJson: JSON.stringify(rep) } }];`,
}

export const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** The engine split into its top-level pieces (each `const` or `function` with its name), comments left out. */
function pieces(engine) {
  const out = []
  let cur = null
  for (const line of engine.split('\n')) {
    const m = line.match(/^(?:export )?(?:async )?(?:const|function) (\w+)/)
    if (m) { cur = { name: m[1], lines: [line.replace(/^export /, '')] }; out.push(cur) } else if (cur && !/^(\/\*\*|\/\/| \*)/.test(line)) cur.lines.push(line)
  }
  return out.map((p) => ({ name: p.name, text: p.lines.filter((l) => l.trim() && !/^\s*\/\/ /.test(l)).join('\n') }))
}

/** One Code node's whole text: the pieces its ending needs, directly or through each other, in the engine's order, then that ending. */
export function nodeCode(engine, name) {
  const all = pieces(engine)
  const used = new Set()
  const visit = (text) => { for (const p of all) if (!used.has(p.name) && new RegExp('(?<![\\w]|(?<!\\.\\.)\\.)' + p.name + '\\b(?!\\s*:)').test(text)) { used.add(p.name); visit(p.text) } }
  visit(NODES[name])
  return `// GENERATED from n8n/ba-research/engine.mjs (the CRM copy). Change it there and run scripts/build-ba-research-workflow.mjs.\n${all.filter((p) => used.has(p.name)).map((p) => p.text).join('\n')}\n${NODES[name].trim()}\n`
}
