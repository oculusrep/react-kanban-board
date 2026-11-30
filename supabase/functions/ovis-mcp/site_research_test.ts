import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { capRows, capText, fitRows, SITE_RESEARCH_TOOL_IMPLS, SITE_RESEARCH_TOOLS } from './site_research.ts';

Deno.test('every Site Story tool has an implementation, and nothing else does', () => {
  assertEquals(
    SITE_RESEARCH_TOOLS.map((t) => t.name).sort(),
    Object.keys(SITE_RESEARCH_TOOL_IMPLS).sort(),
  );
});

Deno.test('no Site Story tool is a write tool', () => {
  for (const t of SITE_RESEARCH_TOOLS) {
    assert(/^(find|get|read)_/.test(t.name), `${t.name} does not read`);
    assert(t.description.includes('Read-only'), `${t.name} does not say it is read-only`);
  }
});

Deno.test('capText leaves short text alone', () => {
  assertEquals(capText('abc', 10), { text: 'abc', truncated: false, total_chars: 3, shown_chars: 3 });
  assertEquals(capText(null, 10), null);
});

Deno.test('capText cuts long text, prefers a line boundary, and says so in the text', () => {
  const text = Array.from({ length: 100 }, (_, i) => `row ${i},a,b,c`).join('\n');
  const c = capText(text, 500, 'schools.csv')!;
  assert(c.truncated);
  assertEquals(c.total_chars, text.length);
  assert(c.shown_chars <= 500);
  assertEquals(text[c.shown_chars], '\n'); // cut on a row boundary
  assert(c.text.includes(`[TRUNCATED: schools.csv shows the first ${c.shown_chars} of ${text.length.toLocaleString('en-US')} characters.]`));
});

Deno.test('capRows cuts lists only, keeps counts, and records the cut', () => {
  const r = capRows({ approved_count: 50, approved: Array.from({ length: 50 }, (_, i) => i), pending: [1, 2] }, 10) as Record<string, unknown>;
  assertEquals((r.approved as number[]).length, 10);
  assertEquals(r.pending, [1, 2]);
  assertEquals(r.approved_count, 50);
  assertEquals(r.truncated_lists, { approved: { shown: 10, total: 50 } });
  assert(typeof r.truncation_note === 'string');
});

Deno.test('capRows marks nothing when nothing is cut', () => {
  const r = capRows({ rows: [1, 2, 3] }, 10) as Record<string, unknown>;
  assertEquals(r, { rows: [1, 2, 3] });
});

Deno.test('fitRows tightens the row cap until the result fits', () => {
  const big = { rows: Array.from({ length: 40 }, () => 'x'.repeat(1_000)) };
  const r = fitRows(big, 12_000) as { rows: string[]; truncated_lists: Record<string, { shown: number }> };
  assertEquals(r.rows.length, 10);
  assertEquals(r.truncated_lists.rows.shown, 10);
  assert(JSON.stringify(r).length <= 12_000);
});
