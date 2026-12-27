import type { Asset, LedgerEntry } from './asset-ledger.ts';
import { diffDays } from './billing.ts';
import { byTime, type Movement } from './cash-flow.ts';
import { bindPurchases, type DevicePurchase, type deviceInventory } from './devices.ts';
import { normalModel, partOf, repairModel, unclaimedExpense } from './device-evidence.ts';

export type SaleReason = 'reference' | 'model' | 'replacement' | 'recent';
export interface SaleOption {
  payment: Movement;
  reason: SaleReason;
  days: number;
  near?: number;
  exclusive?: boolean;
  shared?: boolean;
}
export interface Supplement {
  kind: 'part' | 'deposit' | 'repair' | 'batch';
  purchase: DevicePurchase;
}
export interface DeviceCard {
  unidentified?: boolean;
  anchor: DevicePurchase;
  parts: DevicePurchase[];
  extras: Supplement[];
  ownerHint?: 'partner' | 'self' | 'child' | 'family';
  offers: SaleOption[];
}
export type Inventory = ReturnType<typeof deviceInventory>;

const idOf = (x: DevicePurchase) => x.row.entry.id;
const stamp = (x: LedgerEntry) => x.date + (x.time ?? '');
const priceOf = (m: DevicePurchase[]) => m.reduce((sum, p) => sum + p.basis, 0);

function ownerHint(note = ''): DeviceCard['ownerHint'] {
  if (/老婆|媳妇|太太|妻子|女主人|爱人/.test(note)) return 'partner';
  if (/本人自用|自己用|自用/.test(note)) return 'self';
  if (/孩子用|宝宝用|给孩子/.test(note)) return 'child';
  if (/共用|全家/.test(note)) return 'family';
}
function sameBook(a: LedgerEntry, b: LedgerEntry) {
  return a.currency === b.currency && (a.book ?? '') === (b.book ?? '');
}
function seconds(t?: string) {
  if (!t || !/^\d\d:\d\d:\d\d$/.test(t)) return;
  const [h, m, s] = t.split(':').map(Number);
  return h * 3600 + m * 60 + s;
}
function coreGroup(anchor: DevicePurchase, pending: DevicePurchase[]) {
  const a = anchor.row.entry;
  if (anchor.category !== 'computer' || partOf(a) !== 'processor' || !a.accountId) return [anchor];
  const at = seconds(a.time);
  if (at == null) return [anchor];
  const window = pending.filter((p) => {
    const e = p.row.entry;
    const t = seconds(e.time);
    return (
      p.category === 'computer' && e.date === a.date && sameBook(e, a) && e.accountId === a.accountId && t != null && Math.abs(t - at) <= 90 && !!partOf(e)
    );
  });
  const roles = new Set(window.map((p) => partOf(p.row.entry)));
  // Two CPUs, two separate orders or repeated parts are left for individual review.
  if (roles.size < 3 || roles.size !== window.length || !roles.has('ram') || (!roles.has('disk') && !roles.has('supply'))) return [anchor];
  return [anchor, ...window.filter((p) => p !== anchor).sort((a, b) => byTime(a.row.entry, b.row.entry))];
}

function supplements(card: DeviceCard, candidates: DevicePurchase[], devices: DevicePurchase[]) {
  const a = card.anchor.row.entry;
  const component = partOf(a);
  const computer = card.anchor.category === 'computer' && (component === 'case' || component === 'processor' || component === 'board');
  const token = normalModel(a.note);
  const onlyModel = token && devices.filter((d) => normalModel(d.row.entry.note) === token && sameBook(a, d.row.entry)).length === 1;
  const out: Supplement[] = [];
  if (!computer && !onlyModel) return out;
  for (const item of candidates) {
    const e = item.row.entry;
    if (!sameBook(a, e) || !e.note || item.basis <= 0 || card.parts.some((p) => idOf(p) === e.id)) continue;
    const days = diffDays(a.date, e.date);
    const part = partOf(e);
    if (onlyModel && repairModel(e) === token && days >= 0) out.push({ kind: 'repair', purchase: item });
    else if (onlyModel && days <= 0 && days >= -35 && /定金|订金/.test(e.note) && normalModel(e.note.replace(/定金|订金/, '').trim()) === token)
      out.push({ kind: 'deposit', purchase: item });
    else if (
      computer &&
      Math.abs(days) <= 3 &&
      part &&
      !['processor', 'board', 'case'].includes(part) &&
      (!e.subcategory || e.subcategory === '电脑' || e.subcategory === '硬件')
    )
      out.push({ kind: 'part', purchase: item });
  }
  return out.sort((a, b) => byTime(a.purchase.row.entry, b.purchase.row.entry));
}

function comparable(p: DevicePurchase) {
  const t = p.row.entry.note ?? '';
  if (p.category === 'computer' && /键盘|妙控|显示器|鼠标/.test(t)) return t;
  if (p.category === 'gaming') {
    if (/手柄/.test(t)) return 'gamepad';
    if (/pico|vr/i.test(t)) return 'vr';
    if (/ps[345]|xbox|switch/i.test(t)) return 'console';
  }
  if (p.category === 'storage' && /路由|^ax\d/i.test(t)) return 'network';
  if (p.category === 'computer' && partOf(p.row.entry)) return partOf(p.row.entry);
  return p.category;
}

export function eligibleSales(sales: Movement[], first: string, currency: string, assetId?: string) {
  return sales
    .filter(
      (m) =>
        m.treatment === 'sale' &&
        !m.entry.excluded &&
        m.entry.currency === currency &&
        m.cost > 0 &&
        (!m.entry.assetId || m.entry.assetId === assetId) &&
        (m.entry.date > first.slice(0, 10) || (m.entry.date === first.slice(0, 10) && (!m.entry.time || stamp(m.entry) >= first))),
    )
    .sort((a, b) => byTime(b.entry, a.entry));
}
function modelEvidence(note: string, model: string) {
  const label = normalModel(model);
  if (label.length < 3 || !/\d/.test(label) || !/[a-z\u4e00-\u9fff]/i.test(label)) return false;
  const haystack = normalModel(note);
  const pos = haystack.indexOf(label);
  if (pos < 0 || /[a-z0-9]$/.test(haystack.slice(0, pos))) return false;
  const suffix = haystack.slice(pos + label.length);
  return !/^(?:[a-z0-9+]|配件|保护壳|手机壳|壳|膜|充电器)/i.test(suffix);
}
function saleHints(card: DeviceCard, sales: Movement[], all: DevicePurchase[]) {
  const a = card.anchor.row.entry;
  const after = lastEvidence(
    card.parts,
    card.extras.filter((x) => x.kind === 'repair'),
  );
  const basis = priceOf(card.parts);
  // A newer, similarly priced item can provide context, never proof of sale.
  // Use only the next plausible replacement, not every future purchase in a family.
  const next = all
    .filter(
      (x) =>
        comparable(x) === comparable(card.anchor) && sameBook(a, x.row.entry) && x.row.entry.date > a.date && x.basis >= basis * 0.5 && x.basis <= basis * 2.5,
    )
    .sort((x, y) => byTime(x.row.entry, y.row.entry))[0];
  const offers: SaleOption[] = [];
  for (const payment of eligibleSales(sales, after, a.currency)) {
    const e = payment.entry;
    const days = diffDays(a.date, e.date);
    const ratio = payment.cost / basis;
    const ref = card.parts.some((x) => e.relatedEntryId === idOf(x) || x.row.entry.relatedEntryId === e.id);
    const words = [e.note, ...(e.tags ?? [])].filter(Boolean).join(' ');
    if (ref) offers.push({ payment, reason: 'reference', days });
    else if (e.relatedEntryId) continue;
    else if (words && sameBook(a, e) && modelEvidence(words, a.note ?? '')) offers.push({ payment, reason: 'model', days });
    else if (!words && sameBook(a, e) && ratio >= 0.2 && ratio <= 1 && days <= 365 * 3) {
      const gap = next ? diffDays(next.row.entry.date, e.date) : Infinity;
      if (gap >= -21 && gap <= 35 && days >= 60 && ratio <= (days > 730 ? 0.6 : 0.9))
        offers.push({ payment, reason: 'replacement', days, near: Math.abs(gap) });
      else if (days <= 60 && ratio >= 0.55) offers.push({ payment, reason: 'recent', days });
    }
  }
  return offers;
}
export function lastEvidence(parts: DevicePurchase[], extras: Supplement[]) {
  return [...parts.map((x) => x.row.entry), ...extras.map((x) => x.purchase.row.entry)].reduce((d, e) => (stamp(e) > d ? stamp(e) : d), '');
}

// Blank lines are not evidence for a device, even when recorded together.
// Surface them in an optional queue and let the user select any related lines.
function unidentifiedPurchases(rows: Movement[], skip: Set<string>) {
  const blank = rows
    .filter(
      ({ entry: e, cost, treatment }) =>
        !skip.has(e.id) &&
        !e.excluded &&
        !e.assetId &&
        !e.planId &&
        e.kind === 'expense' &&
        e.category === '电器数码' &&
        !e.subcategory &&
        !e.note?.trim() &&
        cost > 0 &&
        (treatment === 'review' || (treatment === 'spend' && !e.treatment)),
    )
    .map((row): DevicePurchase => ({ row, category: 'other', basis: row.cost, refunds: [] }));
  return blank
    .filter((p) => p.row.treatment === 'review' && p.basis >= 100000)
    .map((anchor): DeviceCard => {
      const a = anchor.row.entry;
      const at = seconds(a.time);
      const sameBatch =
        at == null || !a.accountId
          ? []
          : blank.filter((p) => {
              const b = p.row.entry;
              const bt = seconds(b.time);
              return a !== b && sameBook(a, b) && a.date === b.date && a.accountId === b.accountId && bt != null && Math.abs(at - bt) <= 90;
            });
      return { anchor, parts: [anchor], extras: sameBatch.map((purchase) => ({ kind: 'batch', purchase })), offers: [], unidentified: true };
    })
    .sort((a, b) => Number(!!b.extras.length) - Number(!!a.extras.length) || byTime(b.anchor.row.entry, a.anchor.row.entry));
}

/** A view over the source records. Suggestions never generate income, ownership or a disposal. */
export function reviewDevices(rows: Movement[], inventory: Inventory) {
  const { pending } = inventory;
  // Registering a replacement must not erase the evidence for its predecessor.
  const history = [...pending, ...[...inventory.assigned.values()].flat().filter((p) => p.basis > 0)];
  const used = new Set<string>();
  const groups = new Map<string, DevicePurchase[]>();
  for (const p of pending) {
    const group = coreGroup(p, pending);
    if (group.length < 2 || group.some((x) => used.has(idOf(x)))) continue;
    groups.set(idOf(p), group);
    for (const item of group) used.add(idOf(item));
  }
  const sales = rows.filter((m) => m.treatment === 'sale' && !m.entry.excluded && m.cost > 0).sort((a, b) => byTime(b.entry, a.entry));
  const unlinked = sales.filter((m) => !m.entry.assetId);
  const skip = new Set([
    ...used,
    ...pending.map(idOf),
    ...inventory.returned.map(idOf),
    ...rows.flatMap((m) => (m.original && m.cost < 0 ? [m.original.id] : [])),
  ]);
  const candidates: DevicePurchase[] = [
    ...pending.filter((p) => !used.has(idOf(p))),
    ...rows
      .filter((m) => unclaimedExpense(m) && !skip.has(m.entry.id) && !!m.entry.note)
      .map((row) => ({ row, category: 'computer', basis: row.cost, refunds: [] })),
  ];
  const cards: DeviceCard[] = [];
  for (const anchor of pending) {
    const parts = groups.get(idOf(anchor));
    if (!parts && used.has(idOf(anchor))) continue;
    const card: DeviceCard = { anchor, parts: parts ?? [anchor], ownerHint: ownerHint(anchor.row.entry.note), extras: [], offers: [] };
    card.extras = supplements(card, candidates, history);
    card.offers = saleHints(card, unlinked, history);
    cards.push(card);
  }
  const strong = (o: SaleOption) => o.reason === 'reference' || o.reason === 'model';
  const matches = new Map<string, number>();
  for (const card of cards) for (const o of card.offers.filter(strong)) matches.set(o.payment.entry.id, 1 + (matches.get(o.payment.entry.id) ?? 0));
  const reserved = new Set(matches.keys());
  for (const card of cards) {
    card.offers = card.offers.filter((o) => strong(o) || !reserved.has(o.payment.entry.id));
    const direct = card.offers.filter(strong);
    if (direct.length === 1 && matches.get(direct[0].payment.entry.id) === 1) {
      const model = normalModel(card.anchor.row.entry.note);
      if (
        direct[0].reason === 'reference' ||
        !history.some((x) => x.assigned && normalModel(x.row.entry.note) === model && sameBook(x.row.entry, card.anchor.row.entry))
      )
        direct[0].exclusive = true;
    }
    card.offers.sort(
      (a, b) => Number(!!b.exclusive) - Number(!!a.exclusive) || Number(strong(b)) - Number(strong(a)) || (a.near ?? 999) - (b.near ?? 999) || a.days - b.days,
    );
  }
  const order = (c: DeviceCard) =>
    c.offers.some((o) => o.exclusive) ? 0 : c.parts.length > 1 ? 1 : c.ownerHint ? 2 : c.extras.length ? 3 : c.offers.length ? 4 : 5;
  const offerCounts = new Map<string, number>();
  for (const card of cards) for (const { payment } of card.offers) offerCounts.set(payment.entry.id, (offerCounts.get(payment.entry.id) ?? 0) + 1);
  for (const card of cards) for (const o of card.offers) if ((offerCounts.get(o.payment.entry.id) ?? 0) > 1) o.shared = true;
  cards.sort((a, b) => order(a) - order(b) || byTime(b.anchor.row.entry, a.anchor.row.entry));
  return { cards, sales, unlinked, unidentified: unidentifiedPurchases(rows, skip) };
}

export function reviewEntries(asset: Asset, parts: DevicePurchase[], extras: Supplement[], payment?: Movement) {
  const bought = [...parts, ...extras.filter((x) => x.kind !== 'repair').map((e) => e.purchase)];
  const repairs = extras.filter((x) => x.kind === 'repair');
  if (!bought.length || bought.some((p) => (p.assigned && p.assigned !== asset.id) || p.row.entry.currency !== asset.currency || p.basis <= 0))
    throw new Error('Invalid device purchases');
  if (payment && (asset.status !== 'sold' || !eligibleSales([payment], lastEvidence(parts, extras), asset.currency, asset.id).length))
    throw new Error('Invalid sale');
  const entries = [
    ...bindPurchases(bought, asset.id),
    ...repairs.map((x) => ({ ...x.purchase.row.entry, assetId: asset.id })),
    ...(payment ? [{ ...payment.entry, assetId: asset.id }] : []),
  ];
  if (new Set(entries.map((x) => x.id)).size !== entries.length) throw new Error('Duplicate device entry');
  return entries;
}
