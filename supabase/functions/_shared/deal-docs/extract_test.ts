import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { pickDocsForExtraction } from './extract.ts';
const doc = (file_name: string, doc_type: string, executed_status: string, has_e_prefix = false): any => ({ file_name, doc_type, executed_status, has_e_prefix, error: null, server_modified: '2026-01-01', dropbox_path: '/x/' + file_name });
Deno.test('lease draft PDFs are not a source; executed LOI is the fallback', () => {
  const docs = [doc('CA.pdf', 'Commission Agreement', 'not_executed'), doc('2 - TT Redline Lease.pdf', 'Lease', 'not_executed'), doc('e.LOI.pdf', 'LOI', 'executed', true)];
  assertEquals(pickDocsForExtraction(docs).map((d) => d.file_name), ['CA.pdf', 'e.LOI.pdf']);
});
Deno.test('an executed lease replaces the LOI', () => {
  const docs = [doc('e.Lease.pdf', 'Lease', 'executed', true), doc('e.LOI.pdf', 'LOI', 'executed', true)];
  assertEquals(pickDocsForExtraction(docs).map((d) => d.file_name), ['e.Lease.pdf']);
});
Deno.test('no signed lease or LOI: no lease-terms source', () => {
  const docs = [doc('Lease redline.pdf', 'Lease', 'not_executed'), doc('LOI draft.pdf', 'LOI', 'not_executed')];
  assertEquals(pickDocsForExtraction(docs).map((d) => d.file_name), []);
});
