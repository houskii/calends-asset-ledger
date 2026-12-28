import type { Asset, AssetKind, LedgerEntry } from './asset-ledger.ts';
import { addMonths, diffDays } from './billing.ts';
import { balanceChange, byTime, cents, movements, type Movement } from './cash-flow.ts';
import { isDeviceBucket, needsDeviceReview } from './devices.ts';

export type AssetGroup = 'cash' | 'investment' | 'fixed' | 'receivable' | 'liability';
export function groupFor(kind: AssetKind): AssetGroup {
  return ['cash', 'investment', 'receivable', 'liability'].includes(kind) ? (kind as AssetGroup) : 'fixed';
}

/** Declining balance with an optional salvage floor. A missing quote is not a zero. */
export function valueOn(a: Asset, day: string) {
  if (a.status === 'closed' || a.status === 'sold') return;
  if ((a.acquiredOn && a.acquiredOn > day) || (a.valueAsOf && a.marketValue != null && a.valueAsOf > day)) return;
  const base = a.marketValue ?? a.costBasis;
  const anchor = a.marketValue != null ? a.valueAsOf : a.acquiredOn;
  if (base == null) return;
  if (a.depreciationRate == null || !anchor || groupFor(a.kind) !== 'fixed') return a.marketValue == null ? undefined : cents(a.marketValue);
  const years = Math.max(0, diffDays(anchor, day)) / 365.2425;
  return cents(Math.max(a.residualValue ?? 0, base * Math.pow(1 - a.depreciationRate / 100, years)));
}

export function valuation(a: Asset, day: string, rows: Movement[] = []) {
  let costs = 0;
  let proceeds: number | undefined;
  let earnings = cents(a.netReturns ?? 0);
  for (const m of rows) {
    if (
      (m.entry.assetId ?? m.original?.assetId) !== a.id ||
      m.entry.currency !== a.currency ||
      m.entry.date > day ||
      (a.acquiredOn && m.entry.date < a.acquiredOn)
    )
      continue;
    if (m.treatment === 'spend' || m.treatment === 'refund') costs += m.cost;
    if (m.treatment === 'income') earnings += m.cost;
    if (m.treatment === 'sale' && m.entry.assetId === a.id && !m.entry.excluded && a.status === 'sold') proceeds = (proceeds ?? 0) + m.cost;
  }
  if (a.status === 'sold' && proceeds == null && a.salePrice != null) proceeds = cents(a.salePrice);
  earnings += proceeds ?? 0;
  const basis = a.costBasis == null ? undefined : cents(a.costBasis);
  const value = a.status === 'sold' ? 0 : valueOn(a, day);
  const profit =
    basis != null && value != null && a.kind !== 'liability' && (a.status !== 'sold' || proceeds != null) ? value + earnings - costs - basis : undefined;
  const roi = profit != null && basis ? profit / basis : undefined;
  return { value, basis, profit, costs, earnings, proceeds, roi, oneYear: valueOn(a, addMonths(day, 12)), threeYears: valueOn(a, addMonths(day, 36)) };
}

interface Balance {
  name: string;
  baseline?: string;
  last?: string;
  opening?: number;
  value?: number;
  manual?: Asset;
  ambiguous?: boolean;
  sourceId?: string;
  changes: { id: string; delta: number }[];
}
export interface BalanceEvidence {
  sourceId?: string;
  changes: { id: string; delta: number }[];
  inflow: number;
  outflow: number;
}
export interface Position {
  name: string;
  group: AssetGroup;
  asset?: Asset;
  account?: string;
  value?: number;
  baseline?: string;
  last?: string;
  opening?: number;
  issue?: 'missing' | 'stale' | 'mixed' | 'ambiguous' | 'provisional' | 'excluded' | 'unpriced' | 'purchase-review';
  estimated?: boolean;
  evidence?: BalanceEvidence;
}

function movementsOf(e: LedgerEntry): Array<[string | undefined, number]> {
  const n = cents(e.amount);
  if (e.sourceType?.startsWith('债务-') && !e.toAccountId && !e.sourceType.includes('利息')) return [];
  switch (e.kind) {
    case 'transfer':
      return [
        [e.accountId, -n],
        [e.toAccountId, n],
      ];
    case 'debt-borrow':
    case 'debt-collect':
      return [[e.toAccountId || e.accountId, n]];
    case 'debt-repay':
      return e.sourceType === '债务-还款'
        ? [[e.accountId, -n]]
        : [
            [e.accountId, -n],
            [e.toAccountId, n],
          ];
    case 'debt-lend':
    case 'asset-buy':
    case 'expense':
      return [[e.accountId, -n]];
    case 'valuation':
      return [];
    default:
      return [[e.accountId, n]];
  }
}

function accountPositions(entries: LedgerEntry[], assets: Asset[], currency: string, day: string): Position[] {
  const map = new Map<string, Balance>();
  const account = (name: string) => {
    if (!map.has(name)) map.set(name, { name, changes: [] });
    return map.get(name)!;
  };
  // A manual closing balance takes priority over all imported baselines. Roll forward only subsequent days.
  for (const a of assets) {
    if (!a.accountId || a.currency !== currency || !['cash', 'investment', 'liability', 'receivable'].includes(a.kind)) continue;
    const b = account(a.accountId);
    b.manual = a;
    if (a.marketValue != null && (a.valueAsOf ?? day) <= day) {
      b.opening = b.value = cents(a.marketValue) * (a.kind === 'liability' ? -1 : 1);
      b.baseline = a.valueAsOf ?? day;
    }
  }
  const sorted = entries.filter((e) => e.date <= day).sort(byTime);
  const other = new Map<string, string>();
  for (const e of sorted) {
    for (const [name, delta] of movementsOf(e)) {
      if (!name || name.toLowerCase() === 'none') continue;
      if (e.currency !== currency) {
        other.set(name, e.date);
        continue;
      }
      const b = account(name);
      b.last = e.date;
      const manualQuote = b.manual?.marketValue != null;
      if (manualQuote && e.date <= (b.baseline ?? day)) continue;
      const match = e.accountId === name && balanceChange(e);
      if (match && !manualQuote) {
        b.value = b.opening = cents(Number(match[1]));
        b.baseline = e.date;
        b.sourceId = e.id;
        b.changes = [];
        b.ambiguous = false;
      } else if (b.value != null) {
        if (match || /^(平账|资产余额修改|Change balance)/i.test(e.note ?? '')) {
          b.ambiguous = true;
        } else {
          b.value += delta;
          b.changes.push({ id: e.id, delta });
        }
      }
    }
  }
  return Array.from(map.values(), (b) => {
    const selected = b.manual?.kind;
    const type =
      selected && selected !== 'liability'
        ? groupFor(selected)
        : /基金|股票|公积金|黄金|定期|富途|虚拟币|理财|朝朝盈|证券/.test(b.name)
          ? 'investment'
          : 'cash';
    const credit = /信用卡|白条|花呗|AE白|贷记卡/i.test(b.name) || selected === 'liability';
    const group = (b.value != null ? b.value < 0 || (b.value === 0 && credit) : credit) ? 'liability' : type;
    const estimated = b.manual?.marketValue == null || b.changes.length > 0;
    const issue =
      b.manual?.excluded || b.manual?.status === 'closed' || b.manual?.status === 'sold'
        ? 'excluded'
        : b.value == null || !b.baseline
          ? 'missing'
          : b.ambiguous || (b.value < 0 && !credit)
            ? 'ambiguous'
            : (other.get(b.name) ?? '') > b.baseline
              ? 'mixed'
              : diffDays(b.baseline, day) > 365
                ? 'stale'
                : group === 'investment' && estimated
                  ? 'unpriced'
                  : undefined;
    return {
      name: b.manual?.name ?? b.name,
      account: b.name,
      asset: b.manual,
      group,
      issue,
      value: b.value == null ? undefined : Math.abs(b.value),
      baseline: b.baseline,
      opening: b.opening,
      last: b.last,
      estimated,
      evidence: b.baseline
        ? {
            sourceId: b.sourceId,
            changes: b.changes,
            inflow: b.changes.reduce((n, c) => n + Math.max(0, c.delta), 0),
            outflow: b.changes.reduce((n, c) => n + Math.max(0, -c.delta), 0),
          }
        : undefined,
    };
  });
}

/** Keep purchase cost independent of holding costs, and of any user-entered quote. */
export function linkedBases(entries: LedgerEntry[], assets: Asset[], day: string): Asset[] {
  const tracked = new Map(assets.filter((a) => a.costFromLedger).map((a) => [a.id, a.currency]));
  if (!tracked.size) return assets;
  const basis = new Map<string, number>();
  for (const m of movements(entries.filter((e) => e.date <= day))) {
    const id = m.entry.assetId ?? m.original?.assetId;
    if (!id || tracked.get(id) !== m.entry.currency || m.treatment !== 'capital') continue;
    basis.set(id, (basis.get(id) ?? 0) + m.cost);
  }
  return assets.map((a) => {
    if (!a.costFromLedger) return a;
    const n = basis.get(a.id);
    return { ...a, costBasis: n != null && n >= 0 ? n / 100 : undefined };
  });
}

/** All totals represent covered positions only. Do not add a property cost to the home's market quotation. */
export function portfolio(entries: LedgerEntry[], assets: Asset[], currency: string, day: string) {
  assets = linkedBases(entries, assets, day);
  const positions = accountPositions(entries, assets, currency, day);
  for (const a of assets) {
    if (
      a.currency !== currency ||
      isDeviceBucket(a) ||
      (a.accountId && groupFor(a.kind) !== 'fixed') ||
      (a.acquiredOn && a.acquiredOn > day) ||
      (a.acquiredMonth && a.acquiredMonth > day.slice(0, 7))
    )
      continue;
    const value = valueOn(a, day);
    positions.push({
      asset: a,
      name: a.name,
      group: groupFor(a.kind),
      value,
      baseline: a.valueAsOf ?? a.acquiredOn,
      issue:
        a.excluded || a.status === 'sold' || a.status === 'closed'
          ? 'excluded'
          : a.provisional
            ? 'provisional'
            : needsDeviceReview(a)
              ? 'purchase-review'
              : value == null
                ? 'missing'
                : undefined,
      estimated: a.depreciationRate != null && (a.marketValue == null || a.valueAsOf !== day),
    });
  }
  const totals: Record<AssetGroup, number> = { cash: 0, investment: 0, fixed: 0, receivable: 0, liability: 0 };
  let counted = 0,
    missing = 0;
  for (const p of positions) {
    if (!p.issue && p.value != null) {
      totals[p.group] += p.value;
      counted++;
    } else if (p.issue !== 'excluded') missing++;
  }
  const gross = totals.cash + totals.investment + totals.fixed + totals.receivable;
  return { positions, totals, gross, net: counted ? gross - totals.liability : undefined, counted, missing };
}
