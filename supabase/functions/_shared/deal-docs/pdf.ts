/**
 * PDF / DOCX reading for Deal Docs.
 *
 *  - pageTexts(): text layer of chosen pages only (pdf.js via unpdf). A 100-page
 *    lease is never fully parsed here — classification needs the first pages and
 *    the last pages (where Dropbox Sign appends its audit trail), and quote
 *    verification needs only the cited pages. That keeps CPU inside the edge limit.
 *  - subsetPdf(): a new PDF of chosen pages (pdf-lib). NOT used by the scan: pdf-lib
 *    parses the whole file and blew the edge function's compute limit on the first
 *    live run (2026-12-01, WORKER_RESOURCE_LIMIT). The scan sends the whole PDF instead.
 *  - docxText(): reused from Knowledge Capture's reader.
 *
 * References: https://github.com/unjs/unpdf , https://pdf-lib.js.org/docs/api/classes/pdfdocument
 */
export { docxText } from '../knowledge-capture/readers.ts';

export async function pageTexts(bytes: Uint8Array, pages: number[] | 'first-last', opts: { first?: number; last?: number } = {}) {
  const { getDocumentProxy } = await import('npm:unpdf@1.0.6');
  const pdf = await getDocumentProxy(bytes.slice());
  try {
    const total = pdf.numPages as number;
    let wanted: number[];
    if (pages === 'first-last') {
      const first = opts.first ?? 2;
      const last = opts.last ?? 3;
      const set = new Set<number>();
      for (let n = 1; n <= Math.min(first, total); n++) set.add(n);
      for (let n = Math.max(1, total - last + 1); n <= total; n++) set.add(n);
      wanted = [...set].sort((a, b) => a - b);
    } else {
      wanted = [...new Set(pages)].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
    }
    const texts = new Map<number, string>();
    for (const n of wanted) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      texts.set(n, (content.items as Array<{ str?: string; hasEOL?: boolean }>).map((i) => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join(''));
      page.cleanup();
    }
    return { total, texts };
  } finally {
    await pdf.destroy();
  }
}

/** A PDF of just `pages` (1-based, original order kept). */
export async function subsetPdf(bytes: Uint8Array, pages: number[]): Promise<Uint8Array> {
  const { PDFDocument } = await import('npm:pdf-lib@1.17.1');
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const out = await PDFDocument.create();
  const idx = [...new Set(pages)].filter((n) => n >= 1 && n <= src.getPageCount()).sort((a, b) => a - b).map((n) => n - 1);
  const copied = await out.copyPages(src, idx);
  for (const p of copied) out.addPage(p);
  return await out.save();
}

/** Pages to show the model for a signature check: the opening pages and the tail. */
export function signatureSamplePages(total: number): number[] {
  const set = new Set<number>();
  for (let n = 1; n <= Math.min(2, total); n++) set.add(n);
  for (let n = Math.max(1, total - 7); n <= total; n++) set.add(n);
  return [...set].sort((a, b) => a - b);
}
