import type { Asset, LedgerEntry } from './asset-ledger.ts';
import { byTime, purchaseFamily, type Movement } from './cash-flow.ts';
import type { Position } from './valuation.ts';
import { extraDevice, repairModel, unclaimedExpense } from './device-evidence.ts';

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

function categoryFor(e: LedgerEntry) {
  const text = [e.subcategory, e.note].join(' ');
  if (/平板|ipad|mipad/i.test(text)) return 'tablet';
  if (/耳机|音响|airpods/i.test(text)) return 'audio';
  if (/相机|照相|无人机|镜头|go ultra/i.test(text)) return 'camera';
  if (/手表|手环|watch/i.test(text)) return 'watch';
  if (/手机|iphone|ip\d{2}/i.test(text)) return 'phone';
  if (/游戏|手柄|xbox|ps5|pico/i.test(text)) return 'gaming';
  if (/nas|硬盘|存储/i.test(text)) return 'storage';
  if (/打印/i.test(text)) return 'printer';
  if (/电脑|笔记本|主板|内存|外设|显示器|显卡|键盘|妙控板|机箱/i.test(text)) return 'computer';
  return 'other';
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
    const extra = extraDevice(m, repairs);
    if ((!extra && m.treatment !== 'capital') || m.cost <= 0) continue;
    const e = m.entry;
    const linked = e.assetId ? byId.get(e.assetId) : undefined;
    if (linked && (linked.kind !== 'digital' || linked.currency !== e.currency)) continue;
    const bucket = linked && isDeviceBucket(linked);
    if (!linked && !extra && purchaseFamily(e) !== 'device') continue;
    const credits = (refunds.get(e.id) ?? []).filter((r) => !r.entry.assetId || r.entry.assetId === e.assetId);
    const item: DevicePurchase = {
      row: m,
      category: bucket ? legacyGroups[linked.id] : (linked?.deviceCategory ?? extra ?? categoryFor(e)),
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
