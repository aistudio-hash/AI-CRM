// Regenerates the Code nodes of the BA research n8n import file (docs/n8n/amuwa-crm-ba-business-research.workflow.json) from the CRM's
// copy of the research engine (n8n/ba-research/engine.mjs). Run: node scripts/build-ba-research-workflow.mjs
// Nothing here talks to n8n: the live workflow changes only when the file is imported there, with the owner's approval.
// The copy was taken from amuwa-webapp research/engine.mjs at commit f42aa7f (21 Nov 2026); the Customer Qualification workflow is not touched.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NODES, nodeCode } from '../n8n/ba-research/nodes.mjs';

// the CRM copy has its own guard (hourly limit only; reuse is the CRM's job), written by hand in the workflow
const OWN_NODES = new Set(['Guard: busy or duplicate?']);
const WORKFLOW = new URL('../docs/n8n/amuwa-crm-ba-business-research.workflow.json', import.meta.url);
const ENGINE = new URL('../n8n/ba-research/engine.mjs', import.meta.url);

/** The workflow text with every generated Code node rebuilt from the engine. Throws when a node is missing (renamed in n8n). */
export function buildWorkflow(text, engine) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const wf = JSON.parse(text);
  for (const name of Object.keys(NODES)) {
    if (OWN_NODES.has(name)) continue;
    const node = wf.nodes.find((n) => n.name === name);
    if (!node) throw new Error(`the workflow has no Code node "${name}"`);
    node.parameters.jsCode = nodeCode(engine.replace(/\r\n/g, '\n'), name);
  }
  return JSON.stringify(wf, null, 2).replace(/\n/g, eol) + eol;
}

export const readSources = () => ({ text: readFileSync(WORKFLOW, 'utf8'), engine: readFileSync(ENGINE, 'utf8') });

// run only as the command (tests bundle this file and import buildWorkflow)
if (/build-ba-research-workflow.mjs$/.test(process.argv[1] ?? '')) {
  const { text, engine } = readSources();
  const next = buildWorkflow(text, engine);
  if (next === text) console.log('the workflow is already up to date');
  else { writeFileSync(WORKFLOW, next); console.log('rebuilt the generated Code nodes in', fileURLToPath(WORKFLOW)); }
}
