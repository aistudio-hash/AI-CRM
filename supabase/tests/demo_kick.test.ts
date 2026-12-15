// Which API calls kick the Google Calendar sync right away (server/meetings/demoKick.ts).
import assert from 'node:assert/strict';
import { changesDemos } from '../../server/meetings/demoKick.js';

let n = 0;
const yes = (m: string, p: string) => { assert.equal(changesDemos(m, p), true, `${m} ${p} should kick`); n++; };
const no = (m: string, p: string) => { assert.equal(changesDemos(m, p), false, `${m} ${p} should not kick`); n++; };

yes('POST', '/demo-pipeline/leads/abc/book');
yes('POST', '/demo-pipeline/demos/abc/hand-back');
yes('POST', '/demo-pipeline/demos/abc/end');
yes('POST', '/ba/demos');
yes('PATCH', '/ba/demos/abc');
yes('POST', '/ba/demos/abc/status');
yes('POST', '/ba/contacts/abc/demo-status');
yes('POST', '/ba/contacts/abc/reassign');
yes('POST', '/telecaller/leads/abc/demo-required');
yes('POST', '/crocodial/leads/X-1/demo-required');

no('GET', '/ba/demos');
no('GET', '/ba/demos/abc');
no('POST', '/ba/demos/abc/summary');
no('POST', '/meetings');
no('PATCH', '/demo-pipeline/config');
no('POST', '/ba/demos/abc/status/extra');
no('POST', '/pipeline/leads');

console.log(`demo kick: ${n} passed`);
