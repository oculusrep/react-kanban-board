// deno test supabase/functions/_shared/budget-comparison_test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { easternToday, parsePnlByMonth } from './budget-comparison.ts';

const cols = [{ ColTitle: '', ColType: 'Account' }, { ColTitle: 'Nov 2026', ColType: 'Money' },
  { ColTitle: 'Dec 1-14, 2026', ColType: 'Money' }, { ColTitle: 'Total', ColType: 'Money' }];
const data = (name: string, id: string | undefined, nov: string, dec: string, tot: string) =>
  ({ type: 'Data', ColData: [{ value: name, id }, { value: nov }, { value: dec }, { value: tot }] });

const report = {
  Columns: { Column: cols },
  Rows: { Row: [
    { group: 'Income', type: 'Section', Rows: { Row: [data('Commissions', '1', '1000', '2000', '3000')] },
      Summary: { ColData: [{ value: 'Total Income' }, { value: '1000' }, { value: '2000' }, { value: '3000' }] } },
    { group: 'Expenses', type: 'Section', Rows: { Row: [
      // Parent "Office" with direct postings (data row with the parent's id) and a child.
      { type: 'Section', Header: { ColData: [{ value: 'Office', id: '10' }, { value: '' }, { value: '' }, { value: '' }] },
        Rows: { Row: [data('Office', '10', '5.00', '', '5.00'), data('Rent', '11', '1,200.00', '1,200.00', '2,400.00')] },
        Summary: { ColData: [{ value: 'Total Office' }, { value: '1205.00' }, { value: '1200.00' }, { value: '2405.00' }] } },
      data('Software', '12', '', '49.99', '49.99'),
      // Parent "Bank" whose own postings sit on its Header row (the live monthly P&L shape), plus a child.
      { type: 'Section', Header: { ColData: [{ value: 'Bank', id: '20' }, { value: '7.40' }, { value: '' }, { value: '7.40' }] },
        Rows: { Row: [data('Late Fees', '21', '39', '', '39')] },
        Summary: { ColData: [{ value: 'Total Bank' }, { value: '46.40' }, { value: '' }, { value: '46.40' }] } },
      data('Zero line', '13', '', '', ''),
    ] }, Summary: { ColData: [{ value: 'Total Expenses' }, { value: '1251.40' }, { value: '1249.99' }, { value: '2501.39' }] } },
    { group: 'OtherExpenses', type: 'Section', Rows: { Row: [data('Penalties', undefined, '10', '', '10')] },
      Summary: { ColData: [{ value: 'Total Other Expenses' }, { value: '10' }, { value: '' }, { value: '10' }] } },
  ] },
};

Deno.test('parsePnlByMonth: expense groups only, own amounts per account, partial-month column', () => {
  const p = parsePnlByMonth(report);
  assertEquals([...p.byAccount.keys()].sort(), ['10', '11', '12', '20', '21']);
  assertEquals(p.byAccount.get('20')!.months[10], 7.4);
  assertEquals(p.byAccount.get('21')!.months[10], 39);
  assertEquals(p.byAccount.get('10')!.months[10], 5);
  assertEquals(p.byAccount.get('11')!.months.slice(10), [1200, 1200]);
  assertEquals(p.byAccount.get('12')!.months[11], 49.99);
  assertEquals(p.noId, [{ name: 'Penalties', months: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 0] }]);
  assertEquals(p.reportedExpenseTotal, 2511.39);
});

Deno.test('easternToday uses New York, not UTC', () => {
  // 03:00 UTC on Dec 15 is still Dec 14 in New York.
  assertEquals(easternToday(new Date('2026-12-15T03:00:00Z')), { y: 2026, m: 12, d: 14 });
});
