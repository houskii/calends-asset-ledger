import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanPlan, type LedgerEntry, type CashPlan } from './asset-ledger.ts';
import { movements } from './cash-flow.ts';
import { outlook } from './outlook.ts';
import { emptySalary, pressure } from './pressure.ts';
import { cycleHint, declaredInterval, planEstimate, planOccurrences, upcomingMonth } from './plan-cycles.ts';
import { prepareFinanceEdit } from '../worker/asset-ledger.ts';
import type { AppState } from './types.ts';

const today = '2031-11-30';
const payment = (date: string, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id: 'e-' + date,
  date,
  currency: 'CNY',
  kind: 'expense',
  amount: 126.78,
  category: '汽车',
  subcategory: '停车费',
  note: '停车季卡',
  ...extra,
});
const reserve = (extra: Partial<CashPlan> = {}) =>
  cleanPlan(
    {
      id: 'quarterly',
      name: '测试停车位',
      group: 'fixed',
      mode: 'allowance',
      amount: 126.78,
      currency: 'CNY',
      intervalMonths: 3,
      reserveStart: '2031-12',
      ...extra,
    },
    '2031-10-18T05:00:00Z',
  );

test('reserves: one amount per quarter, same months in estimator, calendar and cash pressure', () => {
  const p = reserve();
  const b = outlook([], [p], [], 'CNY', today);
  assert.equal(b.total, 50712);
  assert.equal(b.scheduled, 0);
  assert.equal(b.series[0].next, undefined);
  assert.equal(b.series[0].nextReserve, '2031-12');
  assert.equal(b.series[0].interval, 3);
  assert.ok(b.due.every((d) => d.reserve));
  const expected = ['2031-12-01', '2032-03-01', '2032-06-01', '2032-09-01'];
  assert.deepEqual(
    b.due.map((d) => d.date),
    expected,
  );
  assert.deepEqual(planEstimate(p, today), { dates: expected, unit: 12678, annual: 50712, monthly: 4226 });
  const actual = pressure(b, [], today, emptySalary, false);
  assert.equal(actual.groups[0].key, 'parking');
  assert.equal(actual.annual, 50712);
  assert.deepEqual(
    actual.months.map((x) => x.fixed),
    [12678, 0, 0, 12678, 0, 0, 12678, 0, 0, 12678, 0, 0],
  );
  assert.ok(pressure(b, [], today, emptySalary).months.every((x) => x.fixed === 4226));
});

test('phase holds across years, end dates and arbitrary intervals, including legacy annual budgets', () => {
  const dates = (extra: Partial<CashPlan>, day = today) => planOccurrences(reserve(extra), day);
  assert.deepEqual(dates({ reserveStart: '2025-10', intervalMonths: 3, end: '2032-04-01' }), ['2032-01-01', '2032-04-01']);
  assert.deepEqual(dates({ reserveStart: '2031-10', intervalMonths: 2 }, '2032-02-29').slice(0, 2), ['2032-04-01', '2032-06-01']);
  assert.deepEqual(dates({ intervalMonths: 6 }), ['2031-12-01', '2032-06-01']);
  assert.deepEqual(dates({ intervalMonths: 5 }), ['2031-12-01', '2032-05-01', '2032-10-01']);
  assert.deepEqual(dates({ intervalMonths: 24, reserveStart: '2030-01' }), ['2032-01-01']);
  assert.deepEqual(dates({ intervalMonths: 24, reserveStart: '2030-01' }, '2032-03-31'), []);
  assert.deepEqual(dates({ intervalMonths: 3, reserveStart: undefined }), ['2032-02-01', '2032-05-01', '2032-08-01', '2032-11-01']);
  assert.equal(dates({ intervalMonths: 1, reserveStart: undefined }).length, 12);
  for (const intervalMonths of [1, 12]) assert.deepEqual(dates({ intervalMonths, reserveMonth: 4, reserveStart: undefined }), ['2032-04-01']);
  assert.deepEqual(dates({ mode: 'paused', reserveStart: undefined }), []);
  assert.equal(upcomingMonth('2032-01', 3, '2031-12'), '2032-03');
  assert.equal(upcomingMonth('2032-01', 3, '2031-10'), '2032-01');
});

test('exact bill retains the original day on month ends and skips paid months', () => {
  const p = reserve({ mode: 'scheduled', reserveStart: undefined, next: '2031-05-31' });
  const day = '2031-11-18';
  assert.deepEqual(planOccurrences(p, day), ['2031-11-30', '2032-02-29', '2032-05-31', '2032-08-31', '2032-11-30']);
  const result = outlook(movements([payment('2031-11-03', { planId: p.id })]), [p], [], 'CNY', day);
  assert.deepEqual(
    result.due.map((d) => d.date),
    planEstimate(p, day).dates,
  );
  assert.equal(result.scheduled, 50712);
  assert.equal(result.allowances, 0);
  assert.equal(result.series[0].next, '2032-02-29');
  assert.equal(result.series[0].nextReserve, undefined);
});

test('invalid start months and inconsistent date or interval fields fail early', () => {
  for (const reserveStart of ['', '2031-1', '2031-00', '2031-13', '2031-11-01', 'tomorrow']) assert.throws(() => reserve({ reserveStart }));
  for (const intervalMonths of [1.5, 0, 121]) assert.throws(() => reserve({ intervalMonths }));
  assert.throws(() => reserve({ reserveMonth: 8 }));
  assert.throws(() => reserve({ next: '2032-01-10' }));
  assert.throws(() => reserve({ end: '2031-11-30' }));
  assert.throws(() => reserve({ mode: 'scheduled', next: '2032-05-31' }));
});

test('suggest from purpose across categories, accounts, variable cost and missed cycles without changing dates', () => {
  const receipts = ['2030-12-13', '2031-03-18', '2031-06-14', '2031-09-22'].map((d, i) =>
    payment(d, {
      note: i % 2 ? '停车费' : '',
      category: i % 2 ? '交通' : '汽车',
      subcategory: i % 2 ? '' : '停车费',
      amount: 350 + i,
      accountId: 'account-' + i,
    }),
  );
  const b = outlook(movements(receipts), [], [], 'CNY', today);
  assert.equal(b.series.length, 1);
  assert.equal(b.series[0].hint?.interval, 3);
  assert.equal(b.series[0].hint?.count, 4);
  assert.equal(b.series[0].hint?.amount, 35300);
  assert.equal(b.scheduled, 0);
  assert.equal(b.total, (350 + 351 + 352 + 353) * 100);
  const gapped = movements(['2030-10-01', '2031-01-02', '2031-07-02', '2031-10-03'].map((d) => payment(d, { note: '', amount: 460 })));
  assert.equal(cycleHint(gapped)?.missed, 1);
  assert.equal(cycleHint(gapped)?.interval, 3);
  assert.equal(cycleHint(gapped.slice(1)), undefined);
  assert.equal(cycleHint(movements(receipts.map((x, i) => ({ ...x, amount: i === 3 ? 1 : 50 })))), undefined);
  const fee = payment('2031-04-01', { note: '理发半年卡' });
  assert.equal(cycleHint(movements([fee]))?.interval, 6);
  assert.equal(cycleHint(movements([fee, { ...fee, id: 'cancelled', kind: 'refund', relatedEntryId: fee.id }])), undefined);
  for (const [text, n] of [
    ['包月x2', 2],
    ['每 3 个月', 3],
    ['水费季缴', 3],
    ['团课 4 个月', 4],
    ['每半年', 6],
    ['年卡', 12],
    ['每月', 1],
    ['偶尔购买', undefined],
    ['包月x999', undefined],
  ] as const)
    assert.equal(declaredInterval(text), n);
});

test('only confirmed links move spending, never a same-price dinner, refund or another currency', () => {
  const p = reserve();
  const a = payment('2031-06-18', { planId: p.id });
  const b = payment('2031-09-04', { planId: p.id, note: '测试商户', category: '交通', subcategory: '' });
  const prior = payment('2031-03-10');
  const c = payment('2031-12-19', { note: '测试商户', category: '交通', subcategory: '', accountId: 'new account' });
  const meal = payment('2031-12-02', { category: '吃喝', subcategory: '', note: '' });
  const offMonth = payment('2031-11-15');
  const refund = payment('2031-12-21', { kind: 'refund', relatedEntryId: prior.id });
  const input = [c, prior, b, a, meal, refund, offMonth, payment('2031-12-15', { currency: 'USD' })];
  const series = (entries: LedgerEntry[]) => outlook(movements(entries), [p], [], 'CNY', '2031-12-27');
  const out = series(input);
  const s = out.series.find((x) => x.id === p.id)!;
  assert.equal(s.recent, 3 * 12678);
  assert.equal(s.annual, 4 * 12678);
  assert.equal(s.hint, undefined);
  assert.equal(out.owners.get(c.id), p.id);
  assert.equal(out.owners.get(refund.id), out.owners.get(prior.id));
  for (const e of [prior, meal, offMonth]) assert.notEqual(out.owners.get(e.id), p.id);
  assert.equal(c.planId, undefined);
  const duplicate = series([...input, payment('2031-12-20')]);
  assert.notEqual(duplicate.owners.get(c.id), p.id);
  assert.notEqual(series([a, c]).owners.get(c.id), p.id);
});

test('manual association survives a corrected import while keeping unrelated data unchanged', () => {
  const source = payment('2030-08-01', { source: 'qianji', id: 'qianji-fake' });
  const plan = reserve();
  const st = { rev: 3, assets: [], ledgerEntries: [source], cashPlans: [] } as unknown as AppState;
  const patch = prepareFinanceEdit(st, { review: true, entries: [{ ...source, planId: plan.id }], plans: [plan], expectedRev: 3 });
  assert.equal(patch.cashPlans?.[0].reserveStart, plan.reserveStart);
  assert.equal(patch.ledgerEntries?.[0].planId, plan.id);
  const changed = prepareFinanceEdit({ ...st, ...patch }, { entries: [{ ...source, note: 'updated' }] });
  assert.equal(changed.ledgerEntries?.[0].planId, plan.id);
  assert.equal(changed.ledgerEntries?.[0].note, 'updated');
  assert.equal(changed.cashPlans, undefined);
  assert.equal(changed.assets, undefined);
});

test('review-only evidence suggests a period without adding any obligations', () => {
  const rows = movements(
    ['2031-02-06', '2031-04-03', '2031-06-08'].map((d, i) => payment(d, { amount: i === 0 ? 325 : 480, note: '停车费', treatment: 'review' })),
  );
  const b = outlook(rows, [], [], 'CNY', today);
  assert.equal(b.series[0].hint?.interval, 2);
  assert.equal(b.series[0].state, 'review');
  assert.equal(b.total, 0);
  const paused = reserve({ mode: 'paused' });
  assert.equal(paused.reserveStart, '2031-12');
  assert.equal(planEstimate(paused, today).annual, 0);
});
test('manual grouping controls fixed pressure while preserving the overall budget', () => {
  const b = outlook([], [reserve({ name: '示例网费', group: 'routine' })], [], 'CNY', today);
  assert.equal(pressure(b, [], today, emptySalary).annual, 0);
  assert.equal(b.total, 50712);
});
test('old manually budgeted parking groups remain stable on upgrade', () => {
  const p = reserve({ id: 'CNY-parking-monthly' });
  const b = outlook(movements([payment('2031-04-05', { amount: 624, category: '交通', subcategory: '', note: '停车费' })]), [p], [], 'CNY', today);
  assert.equal(b.series.length, 1);
  assert.equal(b.series[0].recent, 62400);
  assert.equal(b.total, 50712);
});
