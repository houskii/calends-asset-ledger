import assert from 'node:assert/strict';
import test from 'node:test';
import { membershipClue } from './membership-discovery.ts';
import { cleanMembershipReview, membershipInbox, reviewCost, validateReviews, type MembershipReview } from './membership-review.ts';
import { cleanPlan, type CashPlan, type LedgerEntry } from './asset-ledger.ts';
import { movements } from './cash-flow.ts';
import { maskForPublic } from './mask.ts';
import { outlook } from './outlook.ts';
import { householdReport } from './household-report.ts';
import { FALLBACK_FX } from './billing.ts';
import { DEFAULT_SETTINGS, type AppState, type Subscription } from './types.ts';
import { prepareFinanceEdit } from '../worker/asset-ledger.ts';
import { parseBackup } from '../worker/backup.ts';
import { RevConflictError } from '../worker/store.ts';

const day = '2031-09-18';
const charge = (id: string, note: string, extra: Partial<LedgerEntry> = {}): LedgerEntry => ({
  id,
  kind: 'expense',
  category: '会员',
  note,
  amount: 18.27,
  date: '2024-01-12',
  currency: 'CNY',
  source: 'qianji',
  ...extra,
});
const book = (entries: LedgerEntry[]): AppState => ({
  rev: 5,
  settings: { ...DEFAULT_SETTINGS, baseCurrency: 'CNY' },
  fx: FALLBACK_FX,
  ledgerEntries: entries,
  subscriptions: [],
  assets: [],
  methods: [],
  cashPlans: [],
});
const inspect = (entries: LedgerEntry[], r: MembershipReview[] = [], plans: CashPlan[] = []) => membershipInbox(entries, plans, [], r, day);
const manual = (id: string, name: string, extra: Partial<CashPlan> = {}) =>
  cleanPlan({ id, name, group: 'membership', currency: 'CNY', mode: 'allowance', amount: 48.25, intervalMonths: 12, reserveStart: '2032-04', ...extra });

test('history spans books, price changes, payment accounts and unlabelled receipts without joining by price', () => {
  const es = [
    charge('old', 'QQ音乐', { date: '2016-10-05' }),
    charge('new', 'qq 音乐', { date: '2019-03-09', amount: 45, book: 'another', accountId: 'other' }),
    charge('foreign', 'QQ音乐', { currency: 'USD' }),
    charge('blank1', ''),
    charge('blank2', ''),
  ];
  const { items, source } = inspect(es);
  assert.equal(items.length, 4);
  assert.equal(source.size, 5);
  assert.equal(source.get('new'), source.get('old'));
  assert.equal(source.get('new')?.state, 'pending');
  assert.equal(source.get('old')?.latest?.id, 'new');
  assert.equal(reviewCost(source.get('new')!), 6327);
  assert.notEqual(source.get('old'), source.get('foreign'));
  assert.notEqual(source.get('blank1'), source.get('blank2'));
});
test('misclassified goods, meal merchants, top-ups, real passes and other payments stay distinct', () => {
  const raw = (category: string, subcategory: string, note: string) => membershipClue(charge('sample', note, { category, subcategory }));
  assert.equal(raw('会员', 'Apple One', '数据线')?.bucket, 'reference');
  assert.equal(raw('会员', 'Apple One', '')?.bucket, 'service');
  assert.equal(raw('日常', '学习', 'GPT')?.bucket, 'possible');
  assert.equal(raw('日常', '学习', '知乎')?.bucket, 'possible');
  assert.equal(raw('三餐', '早餐', '麦当劳'), undefined);
  assert.equal(raw('其他', '', '麦当劳会员')?.key, 'mcdonalds');
  assert.equal(raw('装修', '辅助材料', '梯子')?.bucket, 'reference');
  assert.equal(raw('生活', '话费网费', '梯子')?.key, 'accelerator');
  assert.equal(raw('日常', '话费网费', '电费')?.bucket, 'reference');
  assert.equal(raw('订阅&会员', 'TOKEN直充', '')?.bucket, 'reference');
  assert.equal(raw('日常', '运动', '月卡')?.bucket, 'service');
  assert.equal(raw('日常', '水电煤', '宽带')?.key, 'broadband');
  assert.equal(raw('衣服', '', '哔哩哔哩会员购')?.bucket, 'reference');
  assert.equal(membershipClue(charge('x', 'QQ音乐', { kind: 'transfer' })), undefined);
});
test('linked refunds count once without appearing as additional services', () => {
  const es = [
    charge('base', '微信读书'),
    charge('refund', '微信读书', { kind: 'refund', relatedEntryId: 'base', amount: 2.01 }),
    charge('wrong', '微信读书', { kind: 'refund', relatedEntryId: 'base', currency: 'USD' }),
  ];
  const x = inspect(es);
  assert.equal(x.items.length, 1);
  assert.equal(x.items[0].rows.length, 2);
  assert.equal(reviewCost(x.items[0]), 1626);
  assert.equal(x.items[0].latest?.id, 'base');
});
test('owner status with unknown terms never invents a charge, and a later payment reopens a closed service', () => {
  const e = charge('paid', 'Cursor');
  const id = inspect([e]).items[0].id;
  const active: MembershipReview = { id, decision: 'active', lastEntry: e.id };
  const st = book([e]);
  const pending = { ...st, ...prepareFinanceEdit(st, { membershipReviews: [active], review: true, expectedRev: 5 }) };
  assert.equal(inspect([e], pending.membershipReviews).items[0].state, 'active');
  assert.equal(householdReport(pending, day, 'CNY').forecast.annual, 0);
  const stop: MembershipReview = { ...active, decision: 'ended' };
  assert.equal(inspect([e], [stop]).items[0].state, 'ended');
  const later = charge('late', 'Cursor', { date: '2031-04-14' });
  const check = inspect([later, e], [stop]).items[0];
  assert.equal(check.newCharge, true);
  assert.equal(check.state, 'pending');
  assert.equal(outlook(movements([later, e]), [], [], 'CNY', day, [stop]).total, 0);
  assert.deepEqual(pending.ledgerEntries, [e]);
  assert.equal(pending.cashPlans?.length, 0);
});
test('manual terms and matching receipts count once even if an old payment was under another label', () => {
  const e = charge('main', '微信读书');
  const other = charge('other', '', { date: '2027-05-05' });
  const [a, b] = [e, other].map((entry) => inspect([entry]).items[0].id);
  const p = manual(a, '微信读书');
  const st = { ...book([e, other]), cashPlans: [p] };
  const link: MembershipReview = { id: b, decision: 'linked', target: a, lastEntry: other.id };
  const patch = prepareFinanceEdit(st, { review: true, expectedRev: 5, membershipReviews: [link] });
  const items = inspect([e, other], patch.membershipReviews, [p]).items;
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].linked, [b]);
  assert.equal(items[0].state, 'active');
  const r = outlook(movements([other, e]), [p], [], 'CNY', day, patch.membershipReviews);
  assert.equal(r.owners.get(other.id), a);
  assert.equal(r.owners.get(e.id), a);
  assert.equal(r.total, 4825);
  const detached = prepareFinanceEdit(
    { ...st, ...patch },
    { review: true, expectedRev: 5, membershipReviews: [{ id: b, decision: 'unsure', lastEntry: other.id }] },
  );
  assert.equal(inspect([e, other], detached.membershipReviews, [p]).items.length, 2);
  assert.equal(inspect([e, other], detached.membershipReviews, [p]).source.get('other')?.state, 'unsure');
});

test('one AI receipt becomes an explicit plan, other usage stays distinct and actuals are unchanged', () => {
  const es = ['03', '04', '05', '06', '07', '08'].map((m, i) =>
    charge('ai' + m, '', { category: '订阅&会员', subcategory: 'AI订阅费', date: '2031-' + m + '-01', amount: 10 + i }),
  );
  const first = inspect(es);
  assert.equal(first.items.length, 6);
  const row = es[0],
    c = first.source.get(row.id)!;
  const p = manual(c.id, 'Claude');
  const review: MembershipReview = { id: c.id, decision: 'active', label: 'Claude', lastEntry: row.id };
  const previous = outlook(movements(es), [], [], 'CNY', day);
  const updated = outlook(movements(es), [p], [], 'CNY', day, [review]);
  assert.equal(previous.total, 7500);
  assert.equal(updated.total, 4825 + 6500);
  assert.equal(updated.actualYear, previous.actualYear);
  assert.equal(updated.owners.get(row.id), p.id);
  assert.equal(updated.series.filter((s) => s.rows.some((r) => r.entry.id === row.id)).length, 1);
  assert.equal(householdReport({ ...book(es), cashPlans: [p], membershipReviews: [review] }, day, 'CNY').forecast.annual, 113.25);
});
test('already managed plans without receipts, native subscriptions and older mirrors are distinguished', () => {
  const pass = manual('manual', 'Fictional Club');
  const s = { id: 'app', name: 'Apple One', currency: 'CNY', status: 'trial' } as Subscription;
  const inbox = membershipInbox([charge('e', 'Apple One')], [pass], [s, { ...s, id: 'qianji-periodic-old', name: 'mirror' }], [], day);
  assert.equal(inbox.items.length, 2);
  assert.equal(inbox.items.filter((x) => x.state === 'active').length, 2);
  assert.equal(inbox.source.get('e')?.native?.id, 'app');
  assert.equal(inbox.items.find((x) => x.id === 'manual')?.rows.length, 0);
});
test('review conflicts, cross-currency links and corrupt backups fail closed, and decisions are private', () => {
  const es = [charge('item', 'Claude'), charge('usd', '', { currency: 'USD' })];
  const st = book(es);
  const id = inspect(es).source.get('item')!.id;
  const r: MembershipReview = { id, decision: 'active', label: 'owner-private-service', lastEntry: 'item' };
  const body = { review: true, expectedRev: 5, membershipReviews: [r] };
  assert.throws(() => prepareFinanceEdit(st, { ...body, expectedRev: 4 }), RevConflictError);
  assert.throws(() => prepareFinanceEdit(st, { ...body, review: false }));
  assert.throws(() => prepareFinanceEdit(st, { ...body, membershipReviews: [{ ...r, decision: 'linked', target: inspect(es).source.get('usd')!.id }] }));
  assert.throws(() => cleanMembershipReview({ ...r, decision: 'wrong' }));
  assert.throws(() => validateReviews([r, r]));
  assert.throws(() =>
    validateReviews([
      { id: 'a', target: 'b', decision: 'linked' },
      { id: 'b', target: 'a', decision: 'linked' },
    ]),
  );
  const state = { ...st, ...prepareFinanceEdit(st, body) };
  assert.deepEqual(parseBackup({ ...state, version: 8 }).membershipReviews, state.membershipReviews);
  assert.deepEqual(parseBackup({ ...st, version: 7 }).membershipReviews, []);
  assert.throws(() => parseBackup({ ...st, version: 8 }));
  assert.throws(() => parseBackup({ ...st, version: 8, membershipReviews: [{}] }));
  assert.equal(maskForPublic(state).membershipReviews, undefined);
  assert.doesNotMatch(JSON.stringify(householdReport(state, day, 'CNY')), /owner-private-service/);
});
