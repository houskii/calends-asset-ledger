import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanAsset, type Asset, type LedgerEntry } from './asset-ledger.ts';
import { deviceLabel, deviceType } from './device-evidence.ts';
import { deviceModels, modelCategory } from './device-models.ts';
import { cashTotals, movements } from './cash-flow.ts';
import { deviceInventory, bindPurchases } from './devices.ts';
import { lastEvidence, previewDeviceModel, reviewEntries, reviewDevices, eligibleSales } from './device-review.ts';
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
test('anonymous income is never suggested. Identical models, explicit references and ownership remain distinct', () => {
  const first = e('a', 'Phone X57', 3100, { subcategory: '手机' });
  const second = { ...first, id: 'qianji-b' };
  const sale = sold('money', '', 2400);
  const cards = review([first, second, sale]).cards;
  assert.equal(cards.length, 2);
  assert.ok(cards.every((c) => c.offers.length === 0));
  const named = { ...sale, note: '转卖 Phone X57' };
  assert.ok(review([first, second, named]).cards.every((c) => c.offers[0].shared && !c.offers[0].exclusive));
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
test('buying a replacement is never evidence for an anonymous receipt', () => {
  const earlier = e('first', 'Tablet X20', 3000, { subcategory: '平板' });
  const later = e('next', 'Tablet X30', 3200, { date: '2028-09-01', subcategory: '平板' });
  const payment = sold('anon', '', 1500, { date: '2028-09-11' });
  for (const x of [undefined, 'recorded']) {
    const d = review([earlier, { ...later, assetId: x }, payment], x ? [item(x)] : []);
    const hint = d.cards.find((c) => c.anchor.row.entry.id === earlier.id)?.offers[0];
    assert.equal(hint, undefined);
    assert.equal(d.unlinked.length, 1);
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
test('a local description identifies a console in an old bucket, without editing the source or accepting ownership', () => {
  const bucket = item('asset-computer-devices', { provisional: true });
  const original = e('new', '原始商户', 2345, { assetId: bucket.id, reviewNote: 'existing check' });
  const note = '给老婆的 任天堂 Switch 2';
  const edited = prepareFinanceEdit(book([original], [bucket]), { review: true, entries: [{ ...original, note: 'ignored', deviceNote: note }] }).ledgerEntries!;
  assert.equal(edited[0].note, '原始商户');
  assert.equal(edited[0].reviewNote, original.reviewNote);
  assert.equal(edited[0].assetId, bucket.id);
  assert.equal(deviceLabel(edited[0]), '任天堂 Switch 2');
  const d = review([...edited, sold('receipt', '', 1910)], [bucket]);
  assert.equal(d.cards[0].anchor.category, 'gaming');
  assert.equal(d.cards[0].ownerHint, 'partner');
  assert.equal(d.cards[0].offers.length, 0);
  const named = sold('receipt', '', 1910, { deviceNote: '转卖 Switch 2' });
  assert.equal(review([...edited, named], [bucket]).cards[0].offers[0].reason, 'model');
  for (const deviceNote of ['Switch 2没卖', 'Switch 2手柄', 'Switch 2卡带', 'Switch 2保护套']) {
    assert.equal(review([...edited, { ...named, deviceNote }], [bucket]).cards[0].offers.length, 0);
  }
  const prior = book(edited, [bucket]);
  const oldClient = prepareFinanceEdit(prior, { review: true, entries: [original] }).ledgerEntries!;
  assert.equal(oldClient[0].deviceNote, note);
  const cleared = prepareFinanceEdit(prior, { review: true, entries: [{ ...original, deviceNote: '' }] }).ledgerEntries!;
  assert.equal(cleared[0].deviceNote, undefined);
  assert.equal(review(cleared, [bucket]).cards[0].anchor.category, 'computer');
});
test('unidentified notes promote only recognized purchases and update component and repair evidence', () => {
  const plain = e('mystery', '', 2731, { subcategory: undefined });
  const initial = review([{ ...plain, deviceNote: '待核实' }]);
  assert.equal(initial.cards.length, 0);
  assert.equal(initial.unidentified.length, 1);
  const phone = { ...plain, deviceNote: 'iPhone 17 Pro，家庭共用' };
  const repair = e('service', 'iPhone17Pro换电池', 200, { date: '2028-02-01', subcategory: '维护' });
  const d = review([phone, repair]);
  assert.equal(d.unidentified.length, 0);
  assert.equal(d.cards[0].anchor.category, 'phone');
  assert.equal(d.cards[0].ownerHint, 'family');
  assert.equal(d.cards[0].extras[0].kind, 'repair');
  assert.equal(movements([phone])[0].treatment, 'review');
  const cpu = { ...components[0], note: '', deviceNote: '7800X' };
  assert.equal(review([cpu, ...components.slice(1)]).cards[0].parts.length, 4);
  assert.equal(review([{ ...phone, excluded: true }]).cards.length, 0);
  assert.equal(review([{ ...phone, kind: 'income' }]).cards.length, 0);
  assert.equal(review([{ ...phone, subcategory: '家电', note: '电视机' }]).cards.length, 0);
  assert.equal(deviceType('PlayStation 5 Pro'), 'gaming');
  assert.equal(deviceType('Steam Deck OLED'), 'gaming');
  assert.equal(deviceType('iPad mini'), 'tablet');
  assert.equal(deviceType('MacBook Air'), 'computer');
  assert.equal(deviceType('AirPods 4'), 'audio');
});
test('local descriptions survive corrections, repeated Excel and backup, without changing cash flow', () => {
  const source = e('pc', '原平台', 2012, { sourceType: '支出' });
  const local = { ...source, deviceNote: '手持游戏机' };
  assert.equal(previewQianji([local], [source]).identical, 1);
  const updated = { ...source, note: '原平台修正', amount: 2050, deviceNote: '外来文字' };
  const preview = previewQianji([local], [updated]);
  assert.equal(preview.additions.length, 0);
  assert.equal(preview.conflicts[0].incoming.deviceNote, undefined);
  const [corrected] = importQianji([local], preview, [source.id]);
  assert.equal(corrected.note, updated.note);
  assert.equal(corrected.deviceNote, local.deviceNote);
  assert.equal(corrected.amount, updated.amount);
  assert.equal(prepareFinanceEdit(book([local]), { entries: [updated] }).ledgerEntries![0].deviceNote, local.deviceNote);
  const backup = prepareFinanceEdit(book([]), { mode: 'replace', entries: [corrected] }).ledgerEntries!;
  assert.equal(backup[0].deviceNote, local.deviceNote);
  assert.deepEqual(cashTotals(movements([source])), cashTotals(movements([local])));
});

test('quick picks belong to a single category and preview without assigning an owner or changing the source', () => {
  const list = Object.values(deviceModels).flat();
  assert.equal(new Set(list).size, list.length);
  for (const [key, items] of Object.entries(deviceModels)) {
    assert.ok(items.length >= 1);
    for (const label of items) assert.equal(modelCategory(label), key);
  }
  const bucket = item('asset-game-devices', { provisional: true });
  const source = e('game', '', 2620, { subcategory: '游戏设备', assetId: bucket.id });
  const entries = [source, sold('unnamed', '', 2010), sold('named', '转卖 PS5', 1930), sold('accessory', 'PS5 手柄', 250)];
  const snapshot = structuredClone(entries);
  const card = review(entries, [bucket]).cards[0];
  const rows = movements(entries);
  assert.equal(card.offers.length, 0);
  assert.equal(previewDeviceModel(card, undefined, rows, [bucket]), card);
  const picked = previewDeviceModel(card, 'PS5', rows, [bucket]);
  assert.equal(picked.anchor.category, 'gaming');
  assert.equal(picked.ownerHint, undefined);
  assert.deepEqual(
    picked.offers.map((o) => o.payment.entry.id),
    ['qianji-named'],
  );
  assert.equal(picked.offers[0].reason, 'model');
  const forgotten = previewDeviceModel(picked, '', rows, [bucket]);
  assert.equal(forgotten.offers.length, 0);
  assert.equal(forgotten.anchor.row.entry.deviceModel, '');
  const changed = previewDeviceModel(card, 'Steam Deck', rows, [bucket]);
  assert.equal(changed.offers.length, 0);
  assert.equal(changed.anchor.row.entry.assetId, bucket.id);
  assert.equal(changed.anchor.row.entry.deviceNote, undefined);
  assert.equal(deviceLabel(changed.anchor.row.entry), 'Steam Deck');
  assert.deepEqual(entries, snapshot);
  assert.throws(() => previewDeviceModel(card, 'invalid', rows, [bucket]));
  const bundle = review(components).cards.find((c) => c.parts.length > 1)!;
  assert.equal(previewDeviceModel(bundle, 'PS5', movements(components), []), bundle);
});

test('unidentified selection rechecks matching repairs, preserves optional batch rows, and commits just the selected item', () => {
  const first = e('any', '', 2121, { subcategory: undefined, time: '09:00:00' });
  const extra = e('batch', '', 307, { subcategory: undefined, time: '09:00:05' });
  const repair = e('repair', 'iPhone16Pro换电池', 182, { subcategory: '维护', date: '2028-02-01' });
  const es = [first, extra, repair];
  const card = review(es).unidentified[0];
  const preview = previewDeviceModel(card, 'iPhone 16 Pro', movements(es), []);
  assert.equal(preview.anchor.category, 'phone');
  assert.deepEqual(preview.extras.map((x) => x.kind).sort(), ['batch', 'repair']);
  const asset = item('one', { name: 'iPhone 16 Pro', owner: 'A', deviceCategory: 'phone' });
  const patch = prepareFinanceEdit(book(es), { review: true, assets: [asset], entries: reviewEntries(asset, preview.parts, []) });
  const updated = patch.ledgerEntries!;
  assert.equal(updated.length, es.length);
  const bound = updated.find((x) => x.id === first.id)!;
  assert.equal(bound.deviceModel, 'iPhone 16 Pro');
  assert.equal(bound.assetId, asset.id);
  assert.equal(updated.filter((x) => x.assetId).length, 1);
  assert.ok(!bound.note && !bound.deviceNote);
  assert.equal(patch.assets?.[0].owner, 'A');
  assert.equal(patch.assets?.[0].marketValue, undefined);
  assert.equal(review(updated, patch.assets).unidentified.length, 0);
});

test('explicit model, source, and local note survive independently across old clients, corrections, backups and clearing', () => {
  const original = e('local', '原单信息', 1799);
  const local = { ...original, deviceModel: 'Switch OLED', deviceNote: '保留原配件', reviewNote: 'manual' };
  const state = book([local]);
  assert.equal(previewQianji([local], [original]).identical, 1);
  const incoming = { ...original, amount: 1819, deviceModel: 'PS5', note: '更正后的原单' };
  const preview = previewQianji([local], [incoming]);
  assert.equal(preview.conflicts[0].incoming.deviceModel, undefined);
  const [corrected] = importQianji([local], preview, [original.id]);
  assert.equal(corrected.deviceModel, local.deviceModel);
  assert.equal(corrected.note, incoming.note);
  assert.equal(corrected.deviceNote, local.deviceNote);
  assert.equal(prepareFinanceEdit(state, { review: true, entries: [original] }).ledgerEntries![0].deviceModel, local.deviceModel);
  assert.equal(prepareFinanceEdit(state, { entries: [incoming] }).ledgerEntries![0].deviceModel, local.deviceModel);
  assert.equal(prepareFinanceEdit(book([]), { mode: 'replace', entries: [local] }).ledgerEntries![0].deviceModel, local.deviceModel);
  const cleared = prepareFinanceEdit(state, { review: true, entries: [{ ...original, deviceModel: '' }] }).ledgerEntries![0];
  assert.equal(cleared.deviceModel, undefined);
  assert.equal(cleared.deviceNote, local.deviceNote);
  assert.equal(deviceLabel(cleared), local.deviceNote);
  assert.equal(cleared.note, original.note);
  assert.deepEqual(cashTotals(movements([local])), cashTotals(movements([original])));
});

test('picked models cannot override a note ruling out a sale or force a false match from price', () => {
  const game = e('game', '', 1788, { subcategory: '游戏设备', deviceModel: 'Switch 2', deviceNote: '没卖' });
  const rows = [game, sold('one', '出 Switch 2', 1380), sold('two', '', 1380)];
  assert.equal(review(rows).cards[0].offers.length, 0);
  assert.equal(review([{ ...game, deviceNote: undefined }, ...rows.slice(1)]).cards[0].offers.length, 1);
});
