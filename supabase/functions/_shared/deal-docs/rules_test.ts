import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  addDays, auditDeal, isScannable, summarizeSignatures, decideExecutedStatus, decideType, easternDate, hasExecutedPrefix,
  parseDropboxSignAudit, proposePayoutDates, quoteOnPage, resolveMilestones, typeFromFileName,
  type AuditTrail,
} from './rules.ts';

const NO_AUDIT: AuditTrail = { present: false, provider: null, document_id: null, status: null, recipients: [], signers: [], completed: false, completed_at: null };

Deno.test('E. prefix', () => {
  assert(hasExecutedPrefix('E. SBUX Winder Commission Agreement.pdf'));
  assert(hasExecutedPrefix('E.SBUX Winder LOI.pdf'));
  assert(hasExecutedPrefix('e.(CA) - Winder Commission Agreement.pdf'));
  assert(!hasExecutedPrefix('SBUX Winder E. LOI.pdf'));
  assert(!hasExecutedPrefix('Executive summary.pdf'));
});

Deno.test('only PDFs are scanned; Word only when named E.', () => {
  assert(isScannable('E. Lease.pdf'));
  assert(isScannable('Lease draft.PDF'));
  assert(!isScannable('Winder LOI - FINAL CLEAN.docx'));
  assert(isScannable('E. Commission Agreement.docx'));
  assert(!isScannable('~$Lease.docx'));
  assert(!isScannable('Site plan.png'));
});

Deno.test('filename type precedence', () => {
  assertEquals(typeFromFileName('E. SBUX Winder Commission Agreement.pdf').type, 'Commission Agreement');
  assertEquals(typeFromFileName('First Amendment to Lease - Winder.pdf').type, 'Amendment');
  assertEquals(typeFromFileName('SBUX Winder LOI to Lease v3.docx').type, 'LOI');
  assertEquals(typeFromFileName('Winder Ground Lease (redline).docx').type, 'Lease');
  assertEquals(typeFromFileName('Winder PSA executed.pdf').subtype, 'psa');
  assertEquals(typeFromFileName('Winder Site Plan.pdf').type, 'Other');
  assertEquals(typeFromFileName('Scan_0042.pdf').type, null);
  assertEquals(typeFromFileName('FULLY EXECUTED Guaranty of Lease - Prudential.pdf').type, 'Other');
  assertEquals(typeFromFileName('Application for a New Lease 2025 (1).pdf').type, 'Other');
  assertEquals(typeFromFileName('r.Invoice_1704_from_Oculus_Real_Estate_Partners_LLC.pdf').type, 'Other');
});

Deno.test('decideType: filename confirmed by title', () => {
  const d = decideType('E. Winder Lease.pdf', 'GROUND LEASE AGREEMENT\nThis Ground Lease is made…');
  assertEquals(d.type, 'Lease');
  assertEquals(d.method, 'filename+text');
  assert(!d.needsModel);
});

Deno.test('decideType: disagreement asks the model', () => {
  const d = decideType('Winder plans.pdf', 'COMMISSION AGREEMENT\nThis agreement…');
  assert(d.needsModel);
});

Deno.test('decideType: unnamed scan asks the model', () => {
  const d = decideType('Scan_0042.pdf', '');
  assert(d.needsModel);
  assert(d.confidence < 0.6);
});

const AUDIT_PAGE = `Audit trail
Title E. SBUX Winder Commission Agreement
File name SBUX Winder Commission Agreement.pdf
Document ID 3f1c0a9b8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b
Audit trail date format MM / DD / YYYY
Status ● Signed
Document History
SENT 07 / 01 / 2026 14:02:11 UTC Sent for signature to Jane Landlord (jane@landlordco.com) and Mike Minihan (mike@oculusrep.com) from mike@oculusrep.com IP: 1.2.3.4
VIEWED 07 / 01 / 2026 15:10:00 UTC Viewed by Jane Landlord (jane@landlordco.com) IP: 5.6.7.8
SIGNED 07 / 02 / 2026 03:30:00 UTC Signed by Jane Landlord (jane@landlordco.com) IP: 5.6.7.8
SIGNED 07 / 02 / 2026 12:00:00 UTC Signed by Mike Minihan (mike@oculusrep.com) IP: 1.2.3.4
COMPLETED 07 / 02 / 2026 12:00:05 UTC The document has been completed.
Powered by Dropbox Sign`;

Deno.test('Dropbox Sign audit trail parses signers and completion', () => {
  const a = parseDropboxSignAudit(AUDIT_PAGE);
  assert(a.present);
  assert(a.completed);
  assertEquals(a.recipients.map((r) => r.email), ['jane@landlordco.com', 'mike@oculusrep.com']);
  assertEquals(a.signers.length, 2);
  assertEquals(a.signers[0].name, 'Jane Landlord');
  assertEquals(a.signers[0].signed_at, '2026-07-02T03:30:00Z');
  assertEquals(a.completed_at, '2026-07-02T12:00:05Z');
  // 03:30 UTC on Jul 2 is still Jul 1 in Eastern time.
  assertEquals(easternDate(a.signers[0].signed_at), '2026-07-01');
});

Deno.test('Dropbox Sign audit trail: one signer outstanding is not complete', () => {
  const partial = AUDIT_PAGE.replace(/SIGNED 07 \/ 02 \/ 2026 12:00:00 UTC Signed by Mike[^\n]*\n/, '').replace(/COMPLETED[^\n]*\n/, '').replace('● Signed', '● Awaiting signature');
  const a = parseDropboxSignAudit(partial);
  assert(a.present);
  assert(!a.completed);
});

Deno.test('non-audit text is not an audit trail', () => {
  assert(!parseDropboxSignAudit('IN WITNESS WHEREOF the parties have signed this Lease.').present);
});

Deno.test('executed_status rules', () => {
  const done = parseDropboxSignAudit(AUDIT_PAGE);
  assertEquals(decideExecutedStatus({ fileName: 'E. Comm Agmt.pdf', typeConfidence: 0.97, audit: done, signatureCheck: null }).status, 'executed');
  assertEquals(decideExecutedStatus({ fileName: 'E. Lease.pdf', typeConfidence: 0.97, audit: NO_AUDIT, signatureCheck: 'all_signed' }).status, 'executed');
  assertEquals(decideExecutedStatus({ fileName: 'E. Lease.pdf', typeConfidence: 0.97, audit: NO_AUDIT, signatureCheck: 'unverifiable' }).status, 'needs_review');
  assertEquals(decideExecutedStatus({ fileName: 'Comm Agmt.pdf', typeConfidence: 0.97, audit: done, signatureCheck: null }).status, 'needs_review');
  assertEquals(decideExecutedStatus({ fileName: 'E. Scan.pdf', typeConfidence: 0.3, audit: done, signatureCheck: null }).status, 'needs_review');
  assertEquals(decideExecutedStatus({ fileName: 'Lease draft.pdf', typeConfidence: 0.97, audit: NO_AUDIT, signatureCheck: null }).status, 'not_executed');
});

Deno.test('office rules: executed = "E." PDF filed in _Closed; Word never; "SIGNED" means nothing', () => {
  const done = parseDropboxSignAudit(AUDIT_PAGE);
  const base = { typeConfidence: 0.97, audit: done, signatureCheck: null };
  assertEquals(decideExecutedStatus({ ...base, fileName: 'E. Comm Agmt.pdf', dropboxPath: '/Opp/Deal/_Closed/E. Comm Agmt.pdf' }).status, 'executed');
  const misfiled = decideExecutedStatus({ ...base, fileName: 'E. Comm Agmt.pdf', dropboxPath: '/Opp/Deal/E. Comm Agmt.pdf' });
  assertEquals(misfiled.status, 'needs_review');
  assert(misfiled.reasons.some((r) => r.includes('_Closed')));
  assertEquals(decideExecutedStatus({ ...base, fileName: 'E. Comm Agmt.docx', dropboxPath: '/Opp/Deal/_Closed/E. Comm Agmt.docx' }).status, 'needs_review');
  assertEquals(decideExecutedStatus({ ...base, audit: NO_AUDIT, fileName: 'Comm Agmt.docx' }).status, 'not_executed');
  assertEquals(decideExecutedStatus({ typeConfidence: 0.97, audit: NO_AUDIT, signatureCheck: null, fileName: 'c.(CA) - Commission Agreement - SIGNED.pdf', dropboxPath: '/Opp/Deal/_Closed/c.(CA) - Commission Agreement - SIGNED.pdf' }).status, 'not_executed');
});

Deno.test('deal audit colours', () => {
  const doc = (doc_type: any, executed_status: any, file_name = 'x.pdf') => ({ doc_type, executed_status, file_name, dropbox_path: `/d/${file_name}`, confidence: 0.97 });
  assertEquals(auditDeal([doc('LOI', 'executed'), doc('Lease', 'executed'), doc('Commission Agreement', 'executed')]).status, 'GREEN');
  const y = auditDeal([doc('LOI', 'executed'), doc('Lease', 'executed'), doc('Commission Agreement', 'needs_review', 'Comm.pdf')]);
  assertEquals(y.status, 'YELLOW');
  assert(y.summary.includes('misnamed'));
  const r = auditDeal([doc('LOI', 'executed'), doc('Lease', 'not_executed'), doc('Commission Agreement', 'executed')]);
  assertEquals(r.status, 'RED');
  assertEquals(r.missing, ['Lease']);
});

Deno.test('milestones resolve through relative rules; manual beats extracted', () => {
  const m = resolveMilestones(
    [
      { milestone: 'lease_execution', date: '2027-01-31', basis: 'deal_field', source: 'deal.estimated_execution_date' },
      { milestone: 'lease_execution', date: '2027-02-03', basis: 'manual', source: 'critical_date' },
    ],
    [{ milestone: 'permit_contingency_expiration', anchor: 'lease_execution', offset_days: 120, source: 'Lease p.4' }],
  );
  assertEquals(m.get('lease_execution')!.date, '2027-02-03');
  assertEquals(m.get('permit_contingency_expiration')!.date, addDays('2027-02-03', 120));
  assertEquals(m.get('permit_contingency_expiration')!.basis, 'derived');
});

Deno.test('payout proposals: milestone-based vs estimate', () => {
  const payments = [
    { id: 'p1', payment_sequence: 1, payment_amount: 27300, payment_date_estimated: '2026-05-24', payment_date_source: 'auto', payment_received: false },
    { id: 'p2', payment_sequence: 2, payment_amount: 27300, payment_date_estimated: '2026-11-20', payment_date_source: 'auto', payment_received: false },
  ];
  const triggers = [
    { installment: 1, trigger: 'lease_execution' as const, trigger_text: '50% upon lease execution', percent: 50, amount: null, lag_days: 0, source: 'E. Comm.pdf p.1', from_executed_doc: true },
    { installment: 2, trigger: 'store_opening' as const, trigger_text: '50% upon opening', percent: 50, amount: null, lag_days: 30, source: 'E. Comm.pdf p.1', from_executed_doc: true },
  ];
  const ms = resolveMilestones([{ milestone: 'lease_execution', date: '2027-01-31', basis: 'deal_field', source: 'deal.estimated_execution_date' }], []);
  const [a, b] = proposePayoutDates(payments, triggers, ms);
  assertEquals(a.proposed_date, '2027-01-31');
  assertEquals(a.basis, 'estimate (unverified)'); // anchor date is only the deal's estimate
  assert(a.changes);
  assertEquals(b.proposed_date, null);
  assert(b.reasons[0].includes('Estimated Open Date'));

  const solid = resolveMilestones([{ milestone: 'lease_execution', date: '2027-02-02', basis: 'extracted', source: 'E. Lease.pdf audit trail' }], []);
  assertEquals(proposePayoutDates(payments, triggers, solid)[0].basis, 'milestone-based');
});

Deno.test('quote verification tolerates whitespace, quotes and ±1 page', () => {
  const pages = new Map([[3, 'Broker shall be paid fifty percent (50%)\nof the Commission upon full execution of the Lease.']]);
  assert(quoteOnPage('fifty percent (50%) of the Commission upon full execution of the Lease', pages, 4));
  assert(!quoteOnPage('one hundred percent upon opening of the store for business', pages, 3));
});

Deno.test('signature summary uses main blocks only; blank exhibit forms ignored', () => {
  // Winder LOI: both parties signed p.7, tenant line on the workletter exhibit blank.
  assertEquals(summarizeSignatures([
    { signed: 'signed', role: 'main' }, { signed: 'signed', role: 'main' }, { signed: 'unsigned', role: 'exhibit' },
  ]), 'all_signed');
  // Winder CA: landlord signed, Oculus broker line blank — genuinely not fully executed.
  assertEquals(summarizeSignatures([{ signed: 'signed', role: 'main' }, { signed: 'unsigned', role: 'main' }]), 'some_unsigned');
  assertEquals(summarizeSignatures([{ signed: 'unsigned', role: 'main' }, { signed: 'unsigned', role: 'main' }]), 'none_signed');
  assertEquals(summarizeSignatures([{ signed: 'unsigned', role: 'exhibit' }]), 'unverifiable');
  assertEquals(summarizeSignatures([{ signed: 'signed', role: 'main' }, { signed: 'unclear', role: 'main' }]), 'unverifiable');
});
