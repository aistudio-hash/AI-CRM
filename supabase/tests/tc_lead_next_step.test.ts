import { leadNextStep } from '../../src/components/telecaller/leadNextStep';

const today = '2026-12-15';
const cases: [Parameters<typeof leadNextStep>[0], string | null, string][] = [
  [{ converted: { contactId: 'c', convertedAt: today, businessAssociate: null }, callStatus: 'INTERESTED', followUpDate: '2026-12-01' }, null, 'in Appointo: nothing'],
  [{ converted: null, callStatus: 'NOT_INTERESTED', followUpDate: null }, null, 'not interested: nothing'],
  [{ converted: null, callStatus: 'CONTACTED', followUpDate: '2026-12-11' }, 'Follow up (due 11 Dec)', 'overdue follow-up first'],
  [{ converted: null, callStatus: 'INTERESTED', followUpDate: today }, 'Follow up (due 15 Dec)', 'due today'],
  [{ converted: null, callStatus: 'PENDING', followUpDate: '2026-12-20' }, 'Call the client', 'future follow-up, not called'],
  [{ converted: null, callStatus: null, followUpDate: null }, 'Call the client', 'no status'],
  [{ converted: null, callStatus: 'INTERESTED', followUpDate: null }, 'Request a demo', 'interested'],
  [{ converted: null, callStatus: 'CONTACTED', followUpDate: null }, null, 'contacted, nothing due']
];
for (const [lead, want, name] of cases) {
  const got = leadNextStep(lead, today);
  if (got !== want) { console.error(`not ok - ${name}: got ${got}, want ${want}`); process.exit(1); }
  console.log(`ok - ${name}`);
}
console.log('TC LEAD NEXT STEP CHECKS PASSED');
