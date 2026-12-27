import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanAsset, cleanLedgerEntry, cleanPlan, summarizeAssetLedger, type Asset, type LedgerEntry } from './asset-ledger.ts';
import { movements, cashTotals } from './cash-flow.ts';
import { outlook } from './outlook.ts';
import { bindPurchases, deviceBreakdown, deviceInventory } from './devices.ts';
import { importQianji, previewQianji } from './qianji-import.ts';
import { portfolio, valuation, valueOn } from './valuation.ts';
import { householdReport } from './household-report.ts';
import { maskForPublic } from './mask.ts';
import { DEFAULT_SETTINGS, type AppState, type Subscription } from './types.ts';
import { FALLBACK_FX } from './billing.ts';
import { prepareFinanceEdit } from '../worker/asset-ledger.ts';
import { RevConflictError } from '../worker/store.ts';
import { parseBackup } from '../worker/backup.ts';

const today = '2027-12-17';
const e = (id: string, amount: number, patch: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id,
  date: '2027-06-01',
  amount,
  kind: 'expense',
  currency: 'CNY',
  ...patch,
});
const a = (id: string, patch: Partial<Asset> = {}): Asset => ({ id, name: id, kind: 'vehicle', currency: 'CNY', ...patch });
const book = (entries: LedgerEntry[] = [], assets: Asset[] = []): AppState => ({
  rev: 4,
  settings: { ...DEFAULT_SETTINGS, baseCurrency: 'CNY' },
  fx: FALLBACK_FX,
  ledgerEntries: entries,
  assets,
  methods: [],
  subscriptions: [],
});
const annual = (entries: LedgerEntry[]) => outlook(movements(entries), [], [], 'CNY', today);

test('cross-account recurrences distinguish bills, variable usage and merchant purchases', () => {
  const r = annual([
    e('old', 123, { date: '2026-05-01', subcategory: '话费网费', accountId: 'A', note: '宽带' }),
    e('new', 321, { date: '2027-06-10', subcategory: '水电煤', accountId: 'B', note: '宽带' }),
    e('gas', 10, { subcategory: '话费网费', note: '燃气费' }),
    e('sim', 5, { subcategory: '话费网费', note: '海外sim卡' }),
    e('tel', 12.99, { subcategory: '话费网费' }),
    e('milk', 40, { category: '孩子', note: '奶粉' }),
    e('gadget', 28, { category: '孩子', note: '理发器' }),
    e('member', 99, { category: '会员', note: '微信读书' }),
    ...['03', '06', '08', '10', '12'].map((m, i) => e('cut' + i, 12 + i, { date: '2027-' + m + '-01', subcategory: '理发', accountId: String(i) })),
  ]);
  assert.equal(r.series.find((s) => s.key === 'broadband')?.rows.length, 2);
  assert.equal(r.owners.get('gas'), 'CNY-gas');
  assert.equal(r.owners.get('tel'), 'CNY-communications');
  for (const key of ['sim', 'gadget']) assert.equal(r.owners.has(key), false);
  assert.equal(r.series.find((s) => s.key === 'haircut')?.annual, 7000);
  assert.equal(r.series.find((s) => s.key === 'baby-formula')?.state, 'review');
  assert.equal(r.series.find((s) => s.key === 'wechat-reading')?.state, 'review');
  assert.equal(
    r.due.some((d) => !d.reserve),
    false,
  );
  assert.equal(
    r.total,
    r.series.reduce((n, s) => n + s.annual, 0),
  );
});
test('split assessments, loan outliers, rider premiums and missing months never multiply the forecast', () => {
  const r = annual([
    ...[
      ['2025-11-01', 120],
      ['2026-02-11', 60],
      ['2026-08-01', 59],
      ['2026-12-25', 120],
      ['2027-12-12', 123],
    ].map(([date, n], i) => e('p' + i, Number(n), { date: String(date), note: '物业费' })),
    e('m', 900, { date: '2026-10-20', subcategory: '房贷' }),
    e('a', 105000, { subcategory: '房贷' }),
    e('b', 200000, { subcategory: '房贷', treatment: 'prepayment' }),
    e('c1', 100, { category: '汽车', subcategory: '车保险', date: '2026-01-06' }),
    e('c2', 35, { category: '汽车', subcategory: '车险', date: '2026-01-05' }),
    e('c3', 92, { category: '汽车', subcategory: '车险', date: '2027-01-05' }),
  ]);
  assert.equal(r.mortgage?.amount, 90000);
  assert.equal(r.owners.has('a') || r.owners.has('b'), false);
  assert.equal(r.series.find((s) => s.key === 'property-fee')?.recent, 24300);
  assert.equal(r.scheduled, 21500);
  assert.equal(r.due.filter((x) => !x.reserve).length, 2);
  assert.deepEqual(
    r.due.map((x) => x.date),
    ['2028-01-05', '2028-12-12'],
  );
});
test('a payment in an open month suppresses duplicate manual dates and handles month-end clamping', () => {
  const p = cleanPlan({
    id: 'b',
    name: 'Example plan',
    mode: 'scheduled',
    currency: 'CNY',
    amount: 12.34,
    intervalMonths: 1,
    next: '2027-12-31',
    group: 'fixed',
    end: '2028-03-31',
  });
  const r = outlook(movements([e('r', 12.34, { planId: 'b', date: '2027-12-01' })]), [p], [], 'CNY', today);
  assert.deepEqual(
    r.due.map((x) => x.date),
    ['2028-01-31', '2028-02-29', '2028-03-31'],
  );
  assert.equal(r.scheduled, 3 * 1234);
  assert.throws(() => cleanPlan({ ...p, intervalMonths: 0 }));
  assert.throws(() => cleanPlan({ ...p, next: '2028-02-31' }));
});
test('loan principal, repayments, calibration and linked refunds stay out of ordinary spending', () => {
  const rows = movements([
    e('i', 10, { kind: 'income' }),
    e('p', 6.99),
    e('r', 2.11, { kind: 'refund', relatedEntryId: 'p' }),
    e('t', 90, { kind: 'transfer' }),
    e('b', 150, { kind: 'debt-borrow' }),
    e('d', 10, { kind: 'debt-collect' }),
    e('x', 100, { kind: 'debt-repay' }),
    e('a', 123, { kind: 'income', note: '平账记录(0 -> 123)' }),
    e('skip', 15, { excluded: true }),
    e('f', 13.33, { category: '装修' }),
    e('fr', 4.34, { kind: 'refund', relatedEntryId: 'f' }),
    e('l', 100, { treatment: 'prepayment' }),
  ]);
  const t = cashTotals(rows);
  assert.equal(t.living, 488);
  assert.equal(t.income, 1000);
  assert.equal(t.capital, 899);
  assert.equal(t.outflow, 11387);
  assert.equal(rows.filter((x) => x.treatment === 'adjustment').length, 1);
  const summary = summarizeAssetLedger(
    rows.map((m) => m.entry),
    [],
    today,
  );
  assert.equal(summary.byCurrency.CNY.net, 5.12);
  assert.equal(summary.byCurrency.CNY.totalOutflow, 113.87);
  assert.equal(summary.byCurrency.CNY.netCashFlow, -103.87);
});
test('unknown, sold and unsupported holdings never inflate covered net; quotes reset the depreciation anchor', () => {
  const car = a('car', { costBasis: 10000, acquiredOn: '2026-12-17', depreciationRate: 20, netReturns: 200 });
  const rows = movements([
    e('policy', 20, { assetId: 'car' }),
    e('refund', 3, { kind: 'refund', relatedEntryId: 'policy' }),
    e('cost', 10000, { assetId: 'car', kind: 'asset-buy' }),
  ]);
  const v = valuation(car, today, rows);
  assert.ok(Math.abs(v.value! - 800000) < 150);
  assert.equal(v.costs, 1700);
  assert.equal(v.profit, v.value! + 18300 - 1000000);
  assert.equal(v.roi, v.profit! / 1000000);
  assert.equal(valueOn({ ...car, marketValue: 4532, valueAsOf: today }, today), 453200);
  assert.equal(valueOn({ ...car, residualValue: 9500 }, today), 950000);
  assert.equal(valueOn(a('unknown', { costBasis: 1200 }), today), undefined);
  const p = portfolio(
    [],
    [
      a('closed', { status: 'sold', marketValue: 5000 }),
      a('unknown', { costBasis: 7500 }),
      a('x', { marketValue: 700, provisional: true }),
      a('cash', { kind: 'cash', marketValue: 13 }),
      a('debt', { kind: 'liability', marketValue: 5 }),
    ],
    'CNY',
    today,
  );
  assert.equal(p.net, 800);
  assert.equal(p.missing, 2);
  assert.equal(p.counted, 2);
  assert.throws(() => cleanAsset({ ...car, depreciationRate: -15 }));
  assert.throws(() => cleanLedgerEntry(e('x', 20, { date: '2023-02-29' })));
});
test('account anchor, both transfer ends, late corrections, missing counterparties, stale and cross-currency balances', () => {
  const es = [
    e('base', 10, { note: '平账(10 ~ 100)', accountId: 'A', time: '09:00:00' }),
    e('b', 10, { note: 'Change balance(0 ~ -40)', accountId: '信用卡', time: '09:00:00' }),
    e('pre', 3, { accountId: 'A', time: '08:59:59' }),
    e('post', 10, { accountId: 'A', time: '09:00:01' }),
    e('t', 13, { kind: 'transfer', accountId: 'A', toAccountId: '信用卡', date: '2027-07-01' }),
    e('lost', 10, { kind: 'debt-borrow', sourceType: '债务-借入', accountId: 'counterparty' }),
    e('other', 28, { accountId: 'B', currency: 'USD' }),
    e('mixed', 30, { accountId: 'B', date: '2027-05-01', note: '平账(0 ~ 30)' }),
    e('old', 10, { accountId: 'C', date: '2020-05-01', note: '平账(0 ~ 10)' }),
  ];
  const p = portfolio(es, [], 'CNY', today);
  assert.equal(p.net, 5000);
  assert.equal(p.totals.liability, 2700);
  assert.equal(p.missing, 2);
  assert.ok(!p.positions.some((x) => x.name === 'counterparty'));
  const adjusted = portfolio(es, [a('cash', { kind: 'cash', accountId: 'A', marketValue: 500, valueAsOf: '2027-06-01' })], 'CNY', today);
  assert.equal(adjusted.totals.cash, 48700);
  assert.equal(adjusted.positions.filter((x) => x.name === 'A' || x.account === 'A').length, 1);
});
test('re-import by external ID preserves review, rejects races, uses one revision and leaves untouched keys unwritten', () => {
  const old = e('qianji-original', 100, { source: 'qianji', treatment: 'capital', assetId: 'camera', reviewNote: 'review' });
  const st = book([old], [a('camera')]);
  const changed = prepareFinanceEdit(st, { entries: [{ ...old, amount: 90, treatment: undefined, assetId: undefined, reviewNote: undefined }] });
  assert.equal(changed.ledgerEntries?.length, 1);
  assert.equal(changed.ledgerEntries?.[0].assetId, 'camera');
  assert.equal(changed.ledgerEntries?.[0].amount, 90);
  assert.equal(changed.assets, undefined);
  assert.equal(prepareFinanceEdit(st, { assets: [a('another')] }).ledgerEntries, undefined);
  assert.equal(prepareFinanceEdit(st, { entries: [{ ...old, amount: 2 }], review: true }).ledgerEntries?.[0].amount, 100);
  assert.throws(() => prepareFinanceEdit(st, { plans: [], expectedRev: 3 }), RevConflictError);
  assert.throws(() => prepareFinanceEdit(st, { entries: [old, old] }));
  assert.throws(() => parseBackup({ version: 6, subscriptions: [], assets: [], ledgerEntries: [] }));
  assert.deepEqual(parseBackup({ version: 4, subscriptions: [] }).cashPlans, []);
});
test('aggregate reporting and public masking never leak account names, notes or plans', () => {
  const st = book(
    [e('q', 43.2, { accountId: 'private account', note: 'private memo' }), e('x', 9, { currency: 'USD' })],
    [a('private vehicle', { marketValue: 20 })],
  );
  st.cashPlans = [cleanPlan({ id: 'secret', name: 'private plan', currency: 'CNY', mode: 'allowance', amount: 10, group: 'routine', intervalMonths: 1 })];
  const r = householdReport(st, today, 'CNY');
  assert.equal(r.year?.living_net, 43.2);
  assert.equal(r.forecast.annual, 120);
  assert.equal(r.month, null);
  assert.doesNotMatch(JSON.stringify(r), /private|secret/);
  const masked = maskForPublic(st);
  assert.ok(!masked.ledgerEntries && !masked.assets && !masked.cashPlans);
});
test('native subscription projections take precedence over matching cash plans', () => {
  const sub = {
    id: 'native',
    name: 'Annual pass',
    category: 'Example',
    currency: 'CNY',
    price: 20,
    status: 'active',
    cycle: { unit: 'year', every: 1 },
    start: '2027-08-31',
    payments: [],
  } as Subscription;
  const plan = cleanPlan({
    id: 'cash',
    name: sub.name,
    currency: 'CNY',
    mode: 'scheduled',
    amount: 20,
    group: 'membership',
    intervalMonths: 12,
    next: '2028-08-31',
  });
  const r = outlook([], [plan], [sub], 'CNY', today);
  assert.equal(r.scheduled, 2000);
  assert.equal(r.due.length, 1);
});

test('full and incremental imports skip repeated IDs, merge selected source edits and preserve private links', async () => {
  const { qianjiRows, previewQianji, importQianji } = await import('./qianji-import.ts');
  const headers = ['ID', '时间', '金额', '类型', '币种', '分类', '备注', '账单标记', '关联账单', '账本', '账户1', '账户2', '二级分类'];
  const sample = ['mock', '2027-04-12 10:26:33', '77.20', '支出', 'CNY', '生活', '理发', '', '', '工作', '测试账户', '', ''];
  const incoming = qianjiRows([headers, sample]);
  const existing = { ...incoming[0], reviewNote: 'mine', treatment: 'spend' as const, assetId: 'appliance', planId: 'basic' };
  const old = [existing, e('local', 10)];
  const duplicate = previewQianji(old, [...incoming, ...incoming]);
  assert.equal(duplicate.identical, 1);
  assert.equal(duplicate.repeated, 1);
  assert.equal(duplicate.additions.length, 0);
  const delta = previewQianji(old, [
    { ...existing, amount: 20 },
    { ...incoming[0], id: 'qianji-fresh', treatment: 'internal', assetId: 'untrusted' },
  ]);
  assert.equal(delta.additions.length, 1);
  assert.deepEqual(delta.conflicts[0].fields, ['amount']);
  const merged = importQianji(old, delta);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].amount, 77.2);
  assert.equal(merged.at(-1)?.treatment, undefined);
  assert.equal(merged.at(-1)?.assetId, undefined);
  const updated = importQianji(old, delta, [existing.id]);
  assert.equal(updated[0].amount, 20);
  assert.equal(updated[0].reviewNote, 'mine');
  assert.equal(updated[0].assetId, 'appliance');
  assert.equal(updated[0].planId, 'basic');
  assert.equal(
    previewQianji(
      updated,
      updated.filter((r) => r.source === 'qianji'),
    ).identical,
    2,
  );
  assert.throws(() => previewQianji(old, [existing, { ...existing, amount: 900 }]));
  assert.throws(() => qianjiRows([headers, ['', 'bad']]));
  assert.throws(() => previewQianji(old, [{ ...existing, sourceType: '转账' }]));
});

test('linked asset costs roll forward after incremental purchases, refunds and edits without resetting a quote', () => {
  const d = cleanAsset(a('item', { kind: 'digital', costFromLedger: true, costBasis: 999, marketValue: 72, valueAsOf: '2027-01-01' }));
  const purchase = e('buy', 100, { assetId: 'item', category: '电器数码', kind: 'asset-buy' });
  const refund = e('credit', 10, { kind: 'refund', relatedEntryId: 'buy' });
  const additions = e('extra', 12.34, { kind: 'asset-buy', assetId: 'item' });
  const old = portfolio([purchase], [d], 'CNY', today);
  assert.equal(old.positions[0].asset?.costBasis, 100);
  const es = [purchase, refund, additions, e('other', 234, { assetId: 'item', kind: 'asset-buy', currency: 'USD' })];
  const p = portfolio(es, [d], 'CNY', today);
  assert.equal(p.positions[0].asset?.costBasis, 102.34);
  assert.equal(p.net, 7200);
  assert.equal(summarizeAssetLedger(es, [d], today).assetCostBasis.CNY, 102.34);
  assert.equal(portfolio([{ ...purchase, amount: 80 }, refund], [d], 'CNY', today).positions[0].asset?.costBasis, 70);
  assert.equal(portfolio([], [d], 'CNY', today).positions[0].asset?.costBasis, undefined);
  assert.equal(d.costBasis, 999);
});

test('a transfer-derived investment is a traceable reference until priced, with no double counting after calibration', () => {
  const accountId = '示例基金';
  const es = [
    e('old', 3, { accountId, note: '平账(0 ~ 9)', time: '11:00:00' }),
    e('old-change', 1, { accountId, time: '11:30:00' }),
    e('anchor', 2, { accountId, note: '平账(8 ~ 6)', time: '12:00:00' }),
    e('from', 25.1, { accountId: '样例现金', toAccountId: accountId, kind: 'transfer', time: '12:00:01' }),
    e('out', 7.02, { accountId, toAccountId: '样例现金', kind: 'transfer', date: '2027-08-01' }),
  ].reverse();
  const find = (assets: Asset[]) => portfolio(es, assets, 'CNY', today).positions.find((p) => p.account === accountId)!;
  const ref = find([]);
  assert.equal(ref.issue, 'unpriced');
  assert.equal(ref.value, 2408);
  assert.equal(ref.opening, 600);
  assert.deepEqual(ref.evidence, {
    sourceId: 'anchor',
    inflow: 2510,
    outflow: 702,
    changes: [
      { id: 'from', delta: 2510 },
      { id: 'out', delta: -702 },
    ],
  });
  assert.equal(portfolio(es, [], 'CNY', today).net, undefined);
  const report = householdReport(book(es), today, 'CNY');
  assert.equal(report.assets.covered_net, null);
  assert.ok(!JSON.stringify(report).includes(accountId));
  const quote = a('quote', { kind: 'investment', accountId, marketValue: 64.17, valueAsOf: '2027-08-01' });
  assert.equal(find([quote]).evidence?.changes.length, 0);
  assert.equal(find([quote]).issue, undefined);
  assert.equal(portfolio(es, [quote], 'CNY', today).net, 6417);
  assert.equal(summarizeAssetLedger(es, [quote], today).coveredNet.CNY, 64.17);
  const outdated = find([{ ...quote, valueAsOf: '2027-07-31' }]);
  assert.equal(outdated.issue, 'unpriced');
  assert.equal(outdated.value, 5715);
  assert.equal(find([{ ...quote, excluded: true }]).issue, 'excluded');
  assert.equal(portfolio(es, [{ ...quote, marketValue: 0 }], 'CNY', today).net, 0);
});

test('device purchases, refunds and shared parts are reconciled per item while family ownership stays editable', () => {
  const bucket = a('asset-mobile-devices', { kind: 'digital', costFromLedger: true, provisional: true });
  const phone = (id: string, n: number) =>
    e('qianji-' + id, n, { source: 'qianji', sourceType: '支出', assetId: bucket.id, category: '电器数码', subcategory: '手机', note: '同款' });
  const one = phone('one', 1200),
    two = phone('two', 900);
  const part = { ...phone('part', 600), assetId: undefined, subcategory: '电脑', note: '显示器' };
  const full = phone('return', 700);
  const es = [
    one,
    two,
    part,
    full,
    e('refund', 700, { kind: 'refund', relatedEntryId: full.id }),
    e('partial', 120, { kind: 'refund', relatedEntryId: one.id, assetId: bucket.id }),
    e('home', 3400, { category: '电器数码', subcategory: '家电', note: '冰箱' }),
  ];
  const inventory = deviceInventory(movements(es), [bucket]);
  assert.equal(inventory.pending.length, 3);
  const confirmed = { ...bucket, provisional: undefined };
  const stillSeparate = deviceInventory(movements(es), [confirmed]);
  assert.equal(stillSeparate.pending.length, 3);
  assert.equal(stillSeparate.assigned.size, 0);
  assert.equal(stillSeparate.pending.filter((p) => p.confirmedGroup === confirmed.name).length, 2);
  assert.equal(summarizeAssetLedger(es, [confirmed], today).assetCount, 0);
  assert.equal(portfolio(es, [confirmed], 'CNY', today).positions.length, 0);
  assert.equal(deviceInventory(movements(es), [{ ...confirmed, excluded: true }]).pending.length, 1);
  assert.equal(inventory.returned[0].basis, 0);
  assert.equal(portfolio(es, [bucket], 'CNY', today).positions.length, 0);
  const item = (id: string) => inventory.pending.find((i) => i.row.entry.id === id)!;
  assert.equal(item(one.id).basis, 108000);
  const asset = (id: string, owner: string, marketValue: number): Asset =>
    a(id, { kind: 'digital', name: '同款', owner, marketValue, costFromLedger: true, deviceCategory: 'phone', valueAsOf: today });
  const first = asset('p1', '示例甲', 620),
    second = asset('p2', '示例乙', 310);
  const st = book(es, [bucket]);
  const patch = prepareFinanceEdit(st, {
    assets: [first, second],
    review: true,
    entries: [...bindPurchases([item(one.id), item(part.id)], first.id), ...bindPurchases([item(two.id)], second.id)],
    expectedRev: st.rev,
  });
  const entries = patch.ledgerEntries!,
    assets = patch.assets!;
  const p = portfolio(entries, assets, 'CNY', today);
  assert.equal(p.net, 93000);
  assert.equal(p.counted, 2);
  assert.equal(p.positions.find((x) => x.asset?.id === first.id)?.asset?.costBasis, 1680);
  assert.equal(deviceInventory(movements(entries), assets).pending.length, 0);
  const cancelled = [...entries, e('late-refund', two.amount, { kind: 'refund', relatedEntryId: two.id, date: '2027-12-10' })];
  const afterRefund = portfolio(cancelled, assets, 'CNY', today);
  assert.equal(afterRefund.net, 62000);
  assert.equal(afterRefund.positions.find((x) => x.asset?.id === second.id)?.issue, 'purchase-review');
  assert.equal(summarizeAssetLedger(cancelled, assets, today).assetCount, 1);
  assert.equal(deviceBreakdown(afterRefund.positions, 'owner').has('示例乙'), false);
  assert.equal(deviceInventory(movements(cancelled), assets).assigned.get(second.id)?.[0].basis, 0);
  assert.equal(deviceBreakdown(p.positions, 'owner').get('示例甲')?.value, 62000);
  assert.equal(deviceBreakdown(p.positions, 'deviceCategory').get('phone')?.items.length, 2);
  const corrected = { ...one, amount: 1300 };
  const source = importQianji(entries, previewQianji(entries, [corrected]), [one.id]);
  assert.equal(source.find((x) => x.id === one.id)?.assetId, 'p1');
  assert.equal(portfolio(source, assets, 'CNY', today).positions.find((x) => x.asset?.id === first.id)?.asset?.costBasis, 1780);
  const moved = prepareFinanceEdit(
    { ...st, ...patch },
    {
      assets: [
        { ...first, owner: '示例乙' },
        { ...second, status: 'sold' },
      ],
    },
  );
  const after = portfolio(entries, moved.assets!, 'CNY', today);
  assert.equal(after.net, 62000);
  assert.equal(deviceBreakdown(after.positions, 'owner').get('示例乙')?.items.length, 1);
  assert.equal(deviceInventory(movements(entries), moved.assets!).pending.length, 0);
  const unbound = bindPurchases([item(part.id)]);
  assert.equal(unbound[0].assetId, undefined);
  const masked = maskForPublic({ ...st, ...patch });
  assert.ok(!JSON.stringify(masked).includes('示例甲'));
  assert.ok(!JSON.stringify(householdReport({ ...st, ...patch }, today, 'CNY')).includes('示例甲'));
});

test('unknown price stays unknown and manually valued legacy devices are preserved', () => {
  const legacy = a('asset-computer-devices', { kind: 'digital', provisional: true, costFromLedger: true, marketValue: 400 });
  const current = cleanAsset(a('device', { kind: 'digital', deviceCategory: 'computer', owner: '  member  ', costBasis: 250 }));
  const p = portfolio([], [legacy, current], 'CNY', today);
  assert.equal(p.positions.length, 2);
  assert.equal(p.net, undefined);
  assert.equal(current.owner, 'member');
  assert.equal(deviceBreakdown(p.positions, 'owner').get('member')?.valued, 0);
});
