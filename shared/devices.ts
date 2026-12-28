import type { Asset, LedgerEntry } from './asset-ledger.ts';
import { byTime, purchaseFamily, type Movement } from './cash-flow.ts';
import type { Position } from './valuation.ts';
import { deviceLabel, deviceType, extraDevice, repairModel, unclaimedExpense } from './device-evidence.ts';
import { modelCategory } from './device-models.ts';

// Legacy imports used one placeholder per product family. Keep its id for reconciliation only.
const legacyGroups: Record<string, string> = {
  'asset-mobile-devices': 'phone',
  'asset-computer-devices': 'computer',
  'asset-camera-devices': 'camera',
  'asset-game-devices': 'gaming',
  'asset-watch-devices': 'watch',
  'asset-nas-storage': 'storage',
  'asset-tablets': 'tablet',
  'asset-3d-printer': 'printer',
  'asset-audio-devices': 'audio',
};

export function isDeviceBucket(a: Asset) {
  return (
    a.kind === 'digital' &&
    !a.excluded &&
    a.status !== 'sold' &&
    a.status !== 'closed' &&
    a.costFromLedger &&
    !a.owner &&
    !a.deviceCategory &&
    a.marketValue == null &&
    a.depreciationRate == null &&
    Object.hasOwn(legacyGroups, a.id)
  );
}

/** A later refund can cancel a linked purchase after the item was registered. Keep
 * user fields for review instead of silently reporting a refunded item's old quote. */
export function needsDeviceReview(a: Asset) {
  return a.kind === 'digital' && a.costFromLedger && (a.costBasis == null || a.costBasis <= 0);
}

export interface DevicePurchase {
  row: Movement;
  category: string;
  refunds: Movement[];
  /** Net purchase price in minor units after matched refunds. */
  basis: number;
  assigned?: string;
  /** An old group-level confirmation cannot identify the owner of an individual item. */
  confirmedGroup?: string;
}

/** Derive an inbox from purchases, never manufacture ownership or a valuation.
 * The caller supplies movements for one currency and one reporting date. */
export function deviceInventory(rows: Movement[], assets: Asset[]) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const refunds = new Map<string, Movement[]>();
  const repairs = new Map<string, LedgerEntry[]>();
  for (const m of rows) {
    const model = unclaimedExpense(m) && repairModel(m.entry);
    if (model) repairs.set(model, [...(repairs.get(model) ?? []), m.entry]);
    if (m.cost >= 0 || !m.original || (m.treatment !== 'capital' && m.treatment !== 'refund')) continue;
    const id = m.original.id;
    const list = refunds.get(id) ?? [];
    list.push(m);
    refunds.set(id, list);
  }
  const pending: DevicePurchase[] = [];
  const returned: DevicePurchase[] = [];
  const assigned = new Map<string, DevicePurchase[]>();
  for (const m of rows) {
    const e = m.entry;
    if (m.cost <= 0) continue;
    // A local description can identify an otherwise unnamed expense. Do not
    // move it to capital spending until the user confirms the device.
    const hint = modelCategory(e.deviceModel) ?? (e.deviceNote || e.deviceModel ? deviceType(deviceLabel(e)) : undefined);
    const annotated =
      hint &&
      e.kind === 'expense' &&
      e.category === '电器数码' &&
      !e.assetId &&
      !e.planId &&
      !e.excluded &&
      (m.treatment === 'review' || unclaimedExpense(m)) &&
      !/定金|维修|换电池|押金|换屏/.test(deviceLabel(e))
        ? hint
        : undefined;
    const extra = annotated ?? extraDevice(m, repairs);
    if (!extra && m.treatment !== 'capital') continue;
    const linked = e.assetId ? byId.get(e.assetId) : undefined;
    if (linked && (linked.kind !== 'digital' || linked.currency !== e.currency)) continue;
    const bucket = linked && isDeviceBucket(linked);
    if (!linked && !extra && purchaseFamily(e) !== 'device') continue;
    const credits = (refunds.get(e.id) ?? []).filter((r) => !r.entry.assetId || r.entry.assetId === e.assetId);
    const item: DevicePurchase = {
      row: m,
      category: bucket
        ? (hint ?? legacyGroups[linked.id])
        : (linked?.deviceCategory ?? hint ?? extra ?? deviceType([e.subcategory, e.note].join(' ')) ?? 'other'),
      basis: m.cost + credits.reduce((v, r) => v + r.cost, 0),
      refunds: credits,
      assigned: linked && !bucket ? linked.id : undefined,
      confirmedGroup: bucket && !linked.provisional ? linked.name : undefined,
    };
    if (item.assigned) {
      const list = assigned.get(item.assigned) ?? [];
      list.push(item);
      assigned.set(item.assigned, list);
    } else if (item.basis <= 0) returned.push(item);
    else pending.push(item);
  }
  pending.sort((a, b) => byTime(b.row.entry, a.row.entry));
  return { pending, returned, assigned };
}

/** Move just the selected purchases and any explicitly linked credits in the same revision as the asset.
 * A refund without its own assignment inherits the purchase, including on the next Excel import. */
export function bindPurchases(purchases: DevicePurchase[], assetId?: string): LedgerEntry[] {
  return purchases.flatMap(({ row, refunds }) => [
    { ...row.entry, assetId, ...(assetId && (row.treatment === 'spend' || row.treatment === 'review') ? { treatment: 'capital' as const } : {}) },
    ...refunds.filter((m) => !!m.entry.assetId).map((m) => ({ ...m.entry, assetId })),
  ]);
}

/** Grouping changes the breakdown only. Items with the same display name retain their own identity. */
export function deviceBreakdown(positions: Position[], by: 'owner' | 'deviceCategory') {
  const groups = new Map<string, { items: Position[]; valued: number; value: number }>();
  for (const p of positions) {
    if (p.asset?.kind !== 'digital' || isDeviceBucket(p.asset) || p.issue === 'excluded' || p.issue === 'purchase-review') continue;
    const key = p.asset[by] || '';
    const g = groups.get(key) ?? { items: [], valued: 0, value: 0 };
    g.items.push(p);
    if (!p.issue && p.value != null) {
      g.valued++;
      g.value += p.value;
    }
    groups.set(key, g);
  }
  return groups;
}
