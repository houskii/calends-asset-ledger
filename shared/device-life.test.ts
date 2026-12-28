import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAsset, cleanPlan, optionValue, type Asset, type LedgerEntry } from './asset-ledger.ts';
import { movements, cashTotals } from './cash-flow.ts';
import { stateFromNote } from './device-evidence.ts';
import { annotatedDevice, reviewedState, deviceStatus, setComponents, reconcileSets, setSummary, groupedDevices } from './device-life.ts';
import { portfolio } from './valuation.ts';
import { importQianji, previewQianji } from './qianji-import.ts';
import { targets, withdrawal, quoteBefore } from './investments.ts';
import { cleanSalary, emptySalary, pressure, recentPay, salarySchedule, withholding } from './pressure.ts';
import { outlook } from './outlook.ts';
import { maskForPublic } from './mask.ts';
import { householdReport } from './household-report.ts';
import { DEFAULT_SETTINGS, type AppState } from './types.ts';
import { FALLBACK_FX } from './billing.ts';
import { parseBackup } from '../worker/backup.ts';
import { prepareFinanceEdit } from '../worker/asset-ledger.ts';

const day = '2028-11-02',
  currency = 'CNY';
const device = (id: string, x: Partial<Asset> = {}): Asset => ({ id, name: id, currency, kind: 'digital', status: 'active', ...x });
const row = (id: string, amount: number, x: Partial<LedgerEntry> = {}): LedgerEntry => ({ id, amount, kind: 'expense', currency, date: '2028-06-09', ...x });
const state = (assets: Asset[] = []): AppState => ({
  assets,
  rev: 4,
  settings: { ...DEFAULT_SETTINGS, baseCurrency: currency },
  fx: FALLBACK_FX,
  methods: [],
  subscriptions: [],
  ledgerEntries: [],
});

test('an exact status annotation distinguishes gifts, losses, damage and idle equipment from disposals for cash', () => {
  for (const [note, status] of [
    ['已送人', 'gifted'],
    ['已丢失', 'lost'],
    ['直接丢了', 'discarded'],
    ['吃灰中', 'idle'],
    ['已损坏', 'damaged'],
  ]) {
    assert.equal(stateFromNote(note), status);
    const item = annotatedDevice(device('one', { name: note, marketValue: 19 }), [row('buy', 40, { note: 'camera', deviceNote: note })], false)!;
    assert.equal(item.name, 'camera');
    assert.equal(deviceStatus(cleanAsset(item)), status);
    assert.equal(portfolio([], [item], currency, day).net, ['idle', 'damaged'].includes(status) ? 1900 : undefined);
    assert.equal(item.salePrice, undefined);
  }
  const old = device('one', { note: '送人了', status: 'sold', salePrice: 0 });
  assert.equal(annotatedDevice(old, [], false)?.status, 'closed');
  assert.equal(annotatedDevice(old, [], true), undefined);
  assert.equal(annotatedDevice({ ...old, salePrice: 1 }, [], false), undefined);
  assert.equal(annotatedDevice(old, [row('second', 1, { deviceNote: '吃灰' })], false), undefined);
  assert.equal(stateFromNote('差点送人'), undefined);
  assert.throws(() => cleanAsset({ ...old, deviceState: 'lost' }));
  assert.throws(() => cleanAsset(device('bad', { acquiredMonth: '2021-13' })));
});

test('a grouped pair of disks adds capacity twice and its purchase cost exactly once, with unknown quotes kept distinct from zero', () => {
  const initial = [
    device('host', { acquiredMonth: '2027-05', costBasis: 520, marketValue: 230 }),
    device('drives', { driveTB: 3, quantity: 2, costBasis: 300 }),
    device('other', { marketValue: 0, costBasis: 40 }),
  ];
  const edit = prepareFinanceEdit(state(initial), { assets: setComponents(initial, 'host', ['drives', 'other']) });
  const assets = edit.assets!,
    port = portfolio([], assets, currency, day);
  assert.equal(port.net, 23000);
  assert.deepEqual(setSummary([...port.positions, port.positions[1]]), { cost: 86000, count: 3, priced: 2, value: 23000, withCost: 3, capacity: 6, drives: 2 });
  assert.equal(groupedDevices(port.positions, new Map())[0].parts.length, 2);
  assert.throws(() => setComponents(assets, 'other', ['host']));
  assert.throws(() => setComponents(assets, 'host', ['host']));
  assert.throws(() => setComponents(assets, 'host', ['other', 'other']));
  assert.throws(() =>
    reconcileSets(
      [],
      assets.map((a) => (a.id === 'drives' ? { ...a, currency: 'USD' } : a)),
    ),
  );
  const released = prepareFinanceEdit(state(assets), { assets: setComponents(assets, 'host', []) }).assets!;
  assert.ok(released.every((a) => !a.deviceHostId));
  const archived = prepareFinanceEdit(state(assets), { assets: [reviewedState(assets[0], 'gifted')] }).assets!;
  assert.ok(archived.every((a) => !a.deviceHostId));
  assert.equal(portfolio([], archived, currency, day).net, 0);
});

test('options use gross quantity times price with a single final rounding and may stay outside net worth', () => {
  const a = cleanAsset(device('grant', { kind: 'investment', optionPrice: 0.335, quantity: 3, marketValue: 1, excluded: true }));
  assert.equal(optionValue(1, 1.005), 1.01);
  assert.equal(a.marketValue, 1.01);
  assert.equal(portfolio([], [a], currency, day).net, undefined);
  assert.equal(portfolio([], [{ ...a, excluded: false }], currency, day).net, 101);
  for (const bad of [{ quantity: 0 }, { quantity: 1.25 }, { accountId: 'x' }, { kind: 'cash' }, { optionPrice: -1 }, { optionPrice: 0.0000001 }])
    assert.throws(() => cleanAsset({ ...a, ...bad }));
});

test('portfolio withdrawals update both closing quotes exactly once, isolate currencies and reconcile against later imports only on approval', () => {
  const holdings = [
    device('invest', { kind: 'investment', accountId: 'Broker', marketValue: 900, valueAsOf: '2028-10-01' }),
    device('wallet', { kind: 'cash', marketValue: 100, valueAsOf: '2028-10-05' }),
  ];
  const fx = row('fx', 300, { currency: 'USD', kind: 'transfer', accountId: 'Bank', toAccountId: 'Broker', date: '2028-10-10' });
  const p = portfolio([fx], holdings, currency, day);
  const from = p.positions.find((x) => x.group === 'investment')!,
    to = targets(p.positions, from)[0];
  assert.equal(from.issue, 'mixed');
  assert.equal(quoteBefore(from), undefined);
  assert.equal(quoteBefore(to), 100);
  const opts = { from, to, day, currency, investment: 900, cash: 100, amount: 120.43 };
  for (const bad of [{ amount: 901 }, { to: from }, { cash: -1 }, { currency: 'USD' }, { amount: 0.001 }, { investment: NaN }])
    assert.equal(withdrawal({ ...opts, ...bad }), undefined);
  const saved = withdrawal(opts)!;
  const patch = prepareFinanceEdit({ ...state(holdings), ledgerEntries: [fx] }, saved);
  const port = portfolio(patch.ledgerEntries!, patch.assets!, currency, day);
  assert.equal(port.net, 100000);
  assert.equal(port.totals.investment, 77957);
  assert.equal(port.totals.cash, 22043);
  assert.equal(cashTotals(movements(patch.ledgerEntries!)).outflow, 0);
  const incoming = { ...saved.entries[0], id: 'qianji-official', source: 'qianji', sourceType: '转账' };
  const preview = previewQianji(patch.ledgerEntries!, [incoming]);
  assert.equal(preview.conflicts.length, 1);
  assert.equal(preview.additions.length, 0);
  assert.deepEqual(importQianji(patch.ledgerEntries!, preview), patch.ledgerEntries);
  const after = importQianji(patch.ledgerEntries!, preview, [incoming.id]);
  assert.equal(after.length, 2);
  assert.equal(previewQianji(after, [incoming]).identical, 1);
  assert.equal(portfolio(after, patch.assets!, currency, day).net, 100000);
});

test('cumulative payroll withholding transitions at seven statutory brackets and annual income conserves cents', () => {
  for (const [taxable, rate, tax] of [
    [0, 3, 0],
    [36000, 3, 1080],
    [36001, 10, 1080.1],
    [144000, 10, 11880],
    [144001, 20, 11880.2],
    [300001, 25, 43080.25],
    [420001, 30, 73080.3],
    [660001, 35, 145080.35],
    [960001, 45, 250080.45],
  ]) {
    assert.deepEqual(withholding(taxable * 100), { rate, tax: Math.round(tax * 100) });
  }
  const schedule = salarySchedule({ mode: 'gross', annual: 300000, social: 2000, deduction: 1000 });
  assert.equal(schedule[0].net, 2249000);
  assert.equal(
    schedule.reduce((n, m) => n + m.tax, 0),
    2388000,
  );
  assert.equal(
    schedule.reduce((n, m) => n + m.net, 0),
    25212000,
  );
  assert.throws(() => cleanSalary({ ...emptySalary, mode: 'gross', annual: 400, social: 50 }));
  assert.equal(
    salarySchedule({ ...emptySalary, mode: 'net', annual: 50000.01 }).reduce((n, m) => n + m.net, 0),
    5000001,
  );
});

test('monthly pressure separates loans, fixed childcare, recurring supplies and annual services from suspicious one-offs', () => {
  const entries = [
    ...['03', '05', '06'].flatMap((d) => [
      row('food' + d, 22, { date: '2028-' + d + '-11', category: '孩子', note: '奶粉' }),
      row('care' + d, 8.21, { date: '2028-' + d + '-21', category: '孩子', note: '纸尿裤' }),
    ]),
    row('child', 4000, { category: '孩子' }),
    row('unknown', 12500, { category: '育儿' }),
    row('old', 3000, { category: '住房', subcategory: '房贷' }),
    row('line', 30, { category: '会员', note: '加速器' }),
    row('west', 9, { category: '会员', note: 'WestData' }),
    row('sim', 89, { subcategory: '话费网费', note: '新加坡SIM卡' }),
    row('ladder', 34, { category: '装修', subcategory: '辅助材料', note: '梯子' }),
    row('roaming', 20, { subcategory: '话费网费', note: '海外sim卡' }),
    row('pay', 8010, { kind: 'income', category: '工资', date: '2028-10-04' }),
    row('bonus', 10000, { kind: 'income', category: '工资', note: '年终奖' }),
  ];
  const rows = movements(entries);
  const make = (key: string, amount: number, month?: number) =>
    cleanPlan({
      id: 'CNY-' + key,
      name: key,
      mode: 'allowance',
      group: month ? 'membership' : 'fixed',
      currency,
      amount,
      reserveMonth: month,
      intervalMonths: month ? 12 : 1,
    });
  const plans = [make('mortgage', 2500), make('childcare-allowance', 500), make('accelerator', 30, 7), make('westdata', 9, 5), make('sim-annual', 89, 10)];
  assert.throws(() => make('annual', 22, 13));
  const b = outlook(rows, plans, [], currency, day);
  for (const p of plans) assert.equal(b.series.find((s) => s.id === p.id)?.rows.length, 1, p.id);
  assert.equal(b.owners.has('roaming'), false);
  assert.notEqual(b.owners.get('ladder'), 'CNY-accelerator');
  assert.equal(b.mortgage, undefined);
  assert.equal(recentPay(rows, day).net, 801000);
  const x = pressure(b, rows, day, emptySalary),
    y = pressure(b, rows, day, emptySalary, false);
  assert.equal(x.debt, 3000000);
  assert.equal(x.annual, 3621863);
  assert.equal(x.annual, y.annual);
  assert.equal(x.groups.find((g) => g.key === 'network')?.annual, 12800);
  assert.equal(x.membership.annual, 12800);
  assert.equal(x.membership.included.length, 3);
  assert.equal(
    x.months.reduce((n, m) => n + m.fixed, 0),
    y.months.reduce((n, m) => n + m.fixed, 0),
  );
  assert.ok(x.review.some((s) => s.key === 'home-service-unknown'));
  assert.equal(b.months.find((m) => m.month.endsWith('-05'))?.events.filter((e) => e.id === 'CNY-westdata').length, 1);
  const gross = pressure(b, rows, day, { mode: 'gross', annual: 300000, social: 2000, deduction: 1000 });
  assert.equal(gross.months[0].month, '2028-12');
  assert.ok(gross.months[0].wage.tax > gross.months[1].wage.tax);
  assert.equal(pressure(b, [], day, emptySalary).remaining, undefined);
});

test('salary profile participates in revision checks and private backup but stays outside public masking and AI reports', () => {
  const profile = { mode: 'net' as const, annual: 123456.78, social: 0, deduction: 0 };
  assert.throws(() => prepareFinanceEdit(state(), { salaryProfile: profile, expectedRev: 3 }));
  const st = { ...state(), ...prepareFinanceEdit(state(), { salaryProfile: profile, expectedRev: 4 }) };
  const b = { version: 7, ...st, cashPlans: [] };
  assert.deepEqual(parseBackup(b).salaryProfile, profile);
  assert.equal(maskForPublic(st).salaryProfile, undefined);
  assert.doesNotMatch(JSON.stringify(householdReport(st, day, currency)), /123456|salaryProfile/);
  assert.equal(parseBackup({ ...b, version: 6, salaryProfile: undefined }).salaryProfile, undefined);
});
