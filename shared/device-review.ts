import type { Asset, LedgerEntry } from './asset-ledger.ts';
import { diffDays } from './billing.ts';
import { byTime, type Movement } from './cash-flow.ts';
import { bindPurchases, type DevicePurchase, deviceInventory } from './devices.ts';
import { modelCategory } from './device-models.ts';
import { deviceLabel, normalModel, ownerFromNote, type OwnerHint, partOf, repairModel, unclaimedExpense } from './device-evidence.ts';

export type SaleReason = 'reference' | 'model';
export interface SaleOption {
  payment: Movement;
  reason: SaleReason;
  days: number;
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
  ownerHint?: OwnerHint;
  offers: SaleOption[];
}
export type Inventory = ReturnType<typeof deviceInventory>;

const idOf = (x: DevicePurchase) => x.row.entry.id;
const stamp = (x: LedgerEntry) => x.date + (x.time ?? '');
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
  const token = normalModel(deviceLabel(a));
  const onlyModel = token && devices.filter((d) => normalModel(deviceLabel(d.row.entry)) === token && sameBook(a, d.row.entry)).length === 1;
  const out: Supplement[] = [];
  if (!computer && !onlyModel) return out;
  for (const item of candidates) {
    const e = item.row.entry;
    if (!sameBook(a, e) || !deviceLabel(e) || item.basis <= 0 || card.parts.some((p) => idOf(p) === e.id)) continue;
    const days = diffDays(a.date, e.date);
    const part = partOf(e);
    if (onlyModel && repairModel(e) === token && days >= 0) out.push({ kind: 'repair', purchase: item });
    else if (
      onlyModel &&
      days <= 0 &&
      days >= -35 &&
      /定金|订金/.test(deviceLabel(e)) &&
      normalModel(
        deviceLabel(e)
          .replace(/定金|订金/, '')
          .trim(),
      ) === token
    )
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
function modelEvidence(note: string, model: string, purchase: LedgerEntry, receipt: LedgerEntry) {
  const label = normalModel(model);
  if (
    /没卖|未卖|未售|不出售|不卖|还在用|仍持有|未出手|未出掉/.test([note, model, purchase.deviceNote, purchase.note, receipt.deviceNote, receipt.note].join(' '))
  )
    return false;
  const namedEdition = /^(?:steamdeck(?:oled)?|switch(?:oled|lite)|xboxseries[xs]|rogallyx?)$/.test(label);
  if (label.length < 3 || (!namedEdition && !/\d/.test(label)) || !/[a-z\u4e00-\u9fff]/i.test(label)) return false;
  const haystack = normalModel(note);
  const pos = haystack.indexOf(label);
  if (pos < 0 || /[a-z0-9]$/.test(haystack.slice(0, pos))) return false;
  const suffix = haystack.slice(pos + label.length);
  return !/^(?:[a-z0-9+]|配件|保护壳|保护套|手机壳|壳|膜|充电器|手柄|游戏卡|卡带|支架|底座|收纳包)/i.test(suffix);
}
function saleHints(card: DeviceCard, sales: Movement[]) {
  const a = card.anchor.row.entry;
  const after = lastEvidence(
    card.parts,
    card.extras.filter((x) => x.kind === 'repair'),
  );
  // Receipts without identifiers or a model stay available for manual pairing only.
  const offers: SaleOption[] = [];
  for (const payment of eligibleSales(sales, after, a.currency)) {
    const e = payment.entry;
    const days = diffDays(a.date, e.date);
    const ref = card.parts.some((x) => e.relatedEntryId === idOf(x) || x.row.entry.relatedEntryId === e.id);
    const words = [deviceLabel(e), ...(e.tags ?? [])].filter(Boolean).join(' ');
    if (ref) offers.push({ payment, reason: 'reference', days });
    else if (e.relatedEntryId) continue;
    else if (words && sameBook(a, e) && modelEvidence(words, deviceLabel(a), a, e)) offers.push({ payment, reason: 'model', days });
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
  // A second item with the same model remains ambiguous after the first is registered.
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
      .filter((m) => unclaimedExpense(m) && !skip.has(m.entry.id) && !!deviceLabel(m.entry))
      .map((row) => ({ row, category: 'computer', basis: row.cost, refunds: [] })),
  ];
  const cards: DeviceCard[] = [];
  for (const anchor of pending) {
    const parts = groups.get(idOf(anchor));
    if (!parts && used.has(idOf(anchor))) continue;
    const card: DeviceCard = {
      anchor,
      parts: parts ?? [anchor],
      ownerHint: ownerFromNote(anchor.row.entry.deviceNote ?? anchor.row.entry.note),
      extras: [],
      offers: [],
    };
    card.extras = supplements(card, candidates, history);
    card.offers = saleHints(card, unlinked);
    cards.push(card);
  }
  const matches = new Map<string, number>();
  for (const c of cards) for (const o of c.offers) matches.set(o.payment.entry.id, (matches.get(o.payment.entry.id) ?? 0) + 1);
  for (const card of cards) {
    for (const o of card.offers) if ((matches.get(o.payment.entry.id) ?? 0) > 1) o.shared = true;
    const direct = card.offers;
    if (direct.length === 1 && !direct[0].shared) {
      const model = normalModel(deviceLabel(card.anchor.row.entry));
      if (
        direct[0].reason === 'reference' ||
        !history.some((x) => x.assigned && normalModel(deviceLabel(x.row.entry)) === model && sameBook(x.row.entry, card.anchor.row.entry))
      )
        direct[0].exclusive = true;
    }
    card.offers.sort((a, b) => Number(b.reason === 'reference') - Number(a.reason === 'reference') || a.days - b.days);
  }
  const order = (c: DeviceCard) =>
    c.offers.some((o) => o.exclusive) ? 0 : c.parts.length > 1 ? 1 : c.ownerHint ? 2 : c.extras.length ? 3 : c.offers.length ? 4 : 5;
  cards.sort((a, b) => order(a) - order(b) || byTime(b.anchor.row.entry, a.anchor.row.entry));
  return { cards, sales, unlinked, unidentified: unidentifiedPurchases(rows, skip) };
}

/** Preview a pick without moving the queue, binding the purchase or changing any
 * account. Preserve the original batch and require new components to be opted in. */
export function previewDeviceModel(card: DeviceCard, model: string | undefined, rows: Movement[], assets: Asset[]): DeviceCard {
  const current = card.anchor.row.entry;
  if (model === current.deviceModel || card.parts.length !== 1) return card;
  if (model && !modelCategory(model)) throw new Error('Unknown device model');
  const anchor = {
    ...card.anchor,
    category: modelCategory(model) ?? card.anchor.category,
    row: { ...card.anchor.row, entry: { ...current, deviceModel: model ?? '' } },
  };
  // Choosing only a category explicitly dismisses any old model-based matches.
  if (model === '')
    return {
      ...card,
      anchor,
      parts: [anchor],
      extras: card.extras.filter((x) => x.kind === 'batch'),
      offers: card.offers.filter((x) => x.reason === 'reference'),
    };
  const updated = rows.map((m) => (m.entry.id === current.id ? anchor.row : m));
  const next = reviewDevices(updated, deviceInventory(updated, assets)).cards.find((c) => idOf(c.anchor) === current.id);
  const extras = [...(next?.extras ?? [])];
  for (const p of next?.parts.slice(1) ?? []) extras.push({ kind: 'part', purchase: p });
  for (const x of card.extras) {
    if (x.kind === 'batch' && !extras.some((other) => idOf(other.purchase) === idOf(x.purchase))) extras.push(x);
  }
  return { ...card, anchor, parts: [anchor], extras, offers: next?.offers ?? [] };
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
