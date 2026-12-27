import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAsset, type Asset, type LedgerEntry } from './asset-ledger.ts';
import { cashTotals, movements } from './cash-flow.ts';
import { deviceInventory, bindPurchases } from './devices.ts';
import { lastEvidence, reviewEntries, reviewDevices, eligibleSales } from './device-review.ts';
import { portfolio, valuation } from './valuation.ts';
import { prepareFinanceEdit } from '../worker/asset-ledger.ts';
import { DEFAULT_SETTINGS, type AppState } from './types.ts';
import { FALLBACK_FX } from './billing.ts';
import { importQianji, previewQianji } from './qianji-import.ts';

const day = '2028-11-30';
function e(id: string, note: string, amount: number, fields: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id: 'qianji-' + id,
    kind: 'expense',
    amount,
    source: 'qianji',
    sourceType: '支出',
    note,
    category: '电器数码',
    subcategory: '电脑',
    date: '2028-01-02',
    currency: 'CNY',
    accountId: 'A',
    book: 'sample',
    ...fields,
  };
}
const sold = (id: string, note: string, amount: number, fields: Partial<LedgerEntry> = {}) =>
  e(id, note, amount, { kind: 'income', category: '二手回血', subcategory: undefined, sourceType: '收入', date: '2028-01-25', ...fields });
const item = (id: string, fields: Partial<Asset> = {}): Asset => ({
  id,
  name: 'Sample',
  kind: 'digital',
  currency: 'CNY',
  status: 'active',
  costFromLedger: true,
  acquiredOn: '2028-01-02',
  ...fields,
});
const book = (ledgerEntries: LedgerEntry[], assets: Asset[] = []): AppState => ({
  rev: 1,
  ledgerEntries,
  assets,
  subscriptions: [],
  methods: [],
  fx: FALLBACK_FX,
  settings: { ...DEFAULT_SETTINGS, baseCurrency: 'CNY' },
});
function review(es: LedgerEntry[], assets: Asset[] = []) {
  const rows = movements(es);
  return reviewDevices(rows, deviceInventory(rows, assets));
}
const components = [
  e('cpu', '7800x', 1600, { time: '12:30:00' }),
  e('ram', 'DDR5 内存', 610, { time: '12:30:04' }),
  e('ssd', 'NVMe SSD', 800, { time: '12:30:12' }),
  e('psu', '静音电源', 180, { time: '12:30:21' }),
];
test('one clear component batch forms a reversible card and cheap parts are not lost', () => {
  const es = [
    ...components,
    e('fan', '散热风扇', 65, { date: '2028-01-03' }),
    e('deposit', '7800x定金', 99, { date: '2028-01-01' }),
    e('fridge', '冰箱', 3100, { subcategory: '家电' }),
  ];
  const copy = structuredClone(es);
  const { cards } = review(es);
  assert.equal(cards.length, 1);
  const card = cards[0];
  assert.deepEqual(
    card.parts.map((x) => x.row.entry.id),
    components.map((x) => x.id),
  );
  assert.deepEqual(
    card.extras.map((x) => x.kind),
    ['deposit', 'part'],
  );
  assert.deepEqual(copy, es);
  const a = item('desktop', { owner: 'Member A', deviceCategory: 'computer' });
  const entries = reviewEntries(
    a,
    card.parts.filter((p) => p.row.entry.id !== components[2].id),
    card.extras.filter((x) => x.kind === 'part'),
  );
  const saved = prepareFinanceEdit(book(es), { review: true, assets: [a], entries });
  assert.equal(saved.ledgerEntries!.length, es.length);
  assert.equal(saved.ledgerEntries!.find((x) => x.id === components[3].id)?.treatment, 'capital');
  assert.equal(portfolio(saved.ledgerEntries!, [a], 'CNY', day).positions.find((x) => x.asset?.id === a.id)?.asset?.costBasis, 2455);
  assert.deepEqual(
    review(saved.ledgerEntries!, [a]).cards.map((x) => x.anchor.row.entry.id),
    [components[2].id],
  );
  assert.throws(() => reviewEntries(a, [card.parts[0], card.parts[0]], []));
});
test('simultaneous CPUs, duplicate roles, different accounts and missing timestamps are not merged', () => {
  for (const extra of [e('two', '7600x', 1300, { time: '12:30:09' }), e('two', '电源', 225, { time: '12:30:11' })]) {
    assert.ok(review([...components, extra]).cards.every((c) => c.parts.length === 1));
  }
  for (const patch of [{ accountId: 'B' }, { book: 'elsewhere' }, { time: undefined }, { time: '16:32:00' }]) {
    assert.ok(review(components.map((c, i) => (i === 0 ? { ...c, ...patch } : c))).cards.every((c) => c.parts.length === 1));
  }
});
test('blank purchases and coincident entries stay separate and optional until explicitly selected', () => {
  const batch = [1251, 1745, 800].map((amount, i) => e('line' + i, '', amount, { time: '02:14:25', subcategory: undefined }));
  const rows = [...batch, e('elsewhere', '', 701, { time: '02:14:25', subcategory: undefined, accountId: 'B' })];
  const d = review(rows);
  assert.equal(d.cards.length, 0);
  assert.equal(d.unidentified.length, 2);
  const c = d.unidentified[0];
  assert.equal(c.extras.length, 2);
  assert.equal(c.parts.length, 1);
  const a = item('identified');
  const saved = prepareFinanceEdit(book(rows), { review: true, assets: [a], entries: reviewEntries(a, c.parts, c.extras) });
  assert.equal(review(saved.ledgerEntries!, [a]).unidentified.length, 0);
  assert.equal(portfolio(saved.ledgerEntries!, [a], 'CNY', day).positions.find((x) => x.asset?.id === a.id)?.asset?.costBasis, 3796);
});
test('short model and subsequent repair identify a phone, rule out earlier sales and keep maintenance outside cost', () => {
  const phone = e('ph', '15U', 3500, { subcategory: undefined });
  const repair = e('repair', '15u换电池', 220, { date: '2028-02-01', subcategory: '维护' });
  const payment = sold('proceeds', '转卖 15U', 2100, { date: '2028-04-12' });
  for (const change of [{ date: '2027-11-01' }, { book: 'elsewhere' }, { currency: 'HKD' }])
    assert.equal(review([phone, { ...repair, ...change }]).cards.length, 0);
  const all = [
    phone,
    repair,
    sold('past', '', 2300),
    payment,
    sold('other', '', 1300, { currency: 'HKD' }),
    sold('assigned', '', 1000, { assetId: 'claimed' }),
  ];
  const d = review(all);
  const card = d.cards[0];
  assert.equal(card.anchor.category, 'phone');
  assert.equal(card.extras[0].kind, 'repair');
  const options = eligibleSales(d.sales, lastEvidence(card.parts, card.extras), 'CNY');
  assert.deepEqual(
    options.map((x) => x.entry.id),
    [payment.id],
  );
  assert.equal(card.offers[0].exclusive, true);
  const a = item('owned', { status: 'sold' });
  const patch = prepareFinanceEdit(book(all), { review: true, assets: [a], entries: reviewEntries(a, card.parts, card.extras, options[0]) });
  const updated = patch.ledgerEntries!;
  const priced = portfolio(updated, patch.assets!, 'CNY', day).positions.find((x) => x.asset?.id === a.id)!.asset!;
  const v = valuation(priced, day, movements(updated));
  assert.deepEqual([v.basis, v.costs, v.proceeds, v.profit], [350000, 22000, 210000, -162000]);
  assert.equal(cashTotals(movements(all)).balance, cashTotals(movements(updated)).balance);
  const correction = { ...payment, amount: 2200 };
  const reimport = importQianji(updated, previewQianji(updated, [correction]), [correction.id]);
  assert.equal(reimport.find((x) => x.id === payment.id)?.assetId, a.id);
  assert.equal(valuation(priced, day, movements(reimport)).proceeds, 220000);
  assert.equal(review(reimport, [priced]).cards.length, 0);
});
test('anonymous income offers are never preselected. Identical models, explicit references and ownership remain distinct', () => {
  const first = e('a', 'Phone X57', 3100, { subcategory: '手机' });
  const second = { ...first, id: 'qianji-b' };
  const sale = sold('money', '', 2400);
  const cards = review([first, second, sale]).cards;
  assert.equal(cards.length, 2);
  assert.ok(cards.every((c) => c.offers[0].shared && !c.offers[0].exclusive));
  const named = { ...sale, note: '转卖 Phone X57' };
  assert.ok(review([first, second, named]).cards.every((c) => !c.offers[0].exclusive));
  for (const suffix of [' Pro', '+', '手机壳', '0']) assert.equal(review([first, { ...named, note: named.note + suffix }]).cards[0].offers.length, 0);
  const linked = review([first, second, { ...sale, relatedEntryId: second.id }]);
  assert.equal(linked.cards[0].anchor.row.entry.id, second.id);
  assert.equal(linked.cards[0].offers[0].exclusive, true);
  assert.equal(linked.cards[1].offers.length, 0);
  assert.equal(review([e('gift', '给妻子的键盘', 680)]).cards[0].ownerHint, 'partner');
  assert.equal(review([first, e('refund', '', 3100, { kind: 'refund', relatedEntryId: first.id }), sale]).cards.length, 0);
  const entries = bindPurchases([cards[0].anchor], 'saved');
  assert.ok(review([...entries, cards[1].anchor.row.entry, named], [item('saved')]).cards.every((c) => !c.offers[0].exclusive));
});
test('replacement clues survive registration of a newer device', () => {
  const earlier = e('first', 'Tablet X20', 3000, { subcategory: '平板' });
  const later = e('next', 'Tablet X30', 3200, { date: '2028-09-01', subcategory: '平板' });
  const payment = sold('anon', '', 1500, { date: '2028-09-11' });
  for (const x of [undefined, 'recorded']) {
    const d = review([earlier, { ...later, assetId: x }, payment], x ? [item(x)] : []);
    const hint = d.cards.find((c) => c.anchor.row.entry.id === earlier.id)?.offers[0];
    assert.deepEqual([hint?.reason, hint?.near, hint?.exclusive], ['replacement', 10, undefined]);
  }
});
test('a remembered price is not income. An actual receipt supersedes it exactly once and a missing price is unknown', () => {
  const a = cleanAsset(item('sold', { costBasis: 1000, status: 'sold', salePrice: 555.55 }));
  assert.equal(valuation(a, day).profit, -44445);
  assert.equal(cashTotals([]).sale, 0);
  assert.equal(valuation({ ...a, salePrice: undefined }, day).profit, undefined);
  assert.equal(valuation({ ...a, salePrice: 0 }, day).profit, -100000);
  assert.equal(cleanAsset({ ...a, status: 'active' }).salePrice, undefined);
  assert.throws(() => cleanAsset({ ...a, salePrice: -1 }));
  const sale = sold('price', '', 675, { assetId: a.id });
  assert.equal(valuation(a, day, movements([sale])).profit, -32500);
  assert.equal(cashTotals(movements([sale])).sale, 67500);
});
test('a receipt cannot be stolen, double assigned, used before acquisition, or kept on a restored device', () => {
  const a = item('sold', { status: 'sold' }),
    b = item('other', { status: 'sold' });
  const receipt = sold('paid', '', 700, { assetId: a.id });
  const other = sold('another', '', 850);
  const state = book([receipt, other], [a, b]);
  assert.throws(() => prepareFinanceEdit(state, { review: true, entries: [{ ...receipt, assetId: b.id }] }));
  assert.throws(() => prepareFinanceEdit(state, { review: true, entries: [{ ...other, assetId: a.id }] }));
  assert.throws(() => prepareFinanceEdit(state, { review: true, assets: [{ ...a, status: 'active' }] }));
  for (const patch of [{ currency: 'USD' }, { date: '2027-01-01' }]) {
    const wrong = { ...other, ...patch };
    assert.throws(() => prepareFinanceEdit(book([wrong], [b]), { review: true, entries: [{ ...wrong, assetId: b.id }] }));
  }
  const released = prepareFinanceEdit(state, { review: true, assets: [{ ...a, status: 'active' }], entries: [{ ...receipt, assetId: undefined }] });
  assert.equal(released.ledgerEntries?.[0].assetId, undefined);
  assert.equal(released.ledgerEntries?.[0].amount, receipt.amount);
});
