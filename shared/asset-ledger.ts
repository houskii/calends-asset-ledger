import { movements } from './cash-flow.ts';
import { portfolio, linkedBases } from './valuation.ts';
import { isDeviceBucket, needsDeviceReview } from './devices.ts';
// Asset Ledger domain model shared by the Worker, CLI integrations, and the web app.
// Amounts are stored as positive magnitudes. The kind determines cash-flow direction.
export const LEDGER_ENTRY_KINDS = [
  'expense',
  'income',
  'transfer',
  'refund',
  'reimbursement',
  'debt-lend',
  'debt-borrow',
  'debt-collect',
  'debt-repay',
  'asset-buy',
  'asset-sell',
  'valuation',
] as const;

export type LedgerEntryKind = (typeof LEDGER_ENTRY_KINDS)[number];

export type AssetKind = 'cash' | 'investment' | 'property' | 'vehicle' | 'digital' | 'receivable' | 'other' | 'liability';

export const DEVICE_USES = ['in-use', 'idle', 'damaged'] as const;
export const DEVICE_EXITS = ['gifted', 'discarded', 'lost'] as const;
export type DeviceUse = (typeof DEVICE_USES)[number];
export type DeviceExit = (typeof DEVICE_EXITS)[number];
export type DeviceState = DeviceUse | DeviceExit;

export function isDeviceExit(value: unknown): value is DeviceExit {
  return typeof value === 'string' && DEVICE_EXITS.some((v) => v === value);
}
export function isDeviceUse(value: unknown): value is DeviceUse {
  return typeof value === 'string' && DEVICE_USES.some((v) => v === value);
}

export const TREATMENTS = ['spend', 'income', 'internal', 'adjustment', 'capital', 'sale', 'prepayment', 'review', 'refund'] as const;
export type Treatment = (typeof TREATMENTS)[number];

export interface CashPlan {
  id: string;
  name: string;
  currency: string;
  mode: 'scheduled' | 'allowance' | 'paused';
  amount: number;
  intervalMonths: number;
  /** A known annual budget month without a fictitious charge date. */
  reserveMonth?: number;
  /** First budget month (YYYY-MM), independent of any exact debit date. */
  reserveStart?: string;
  next?: string;
  end?: string;
  group: 'fixed' | 'routine' | 'membership';
  updatedAt?: string;
}

export interface LedgerEntry {
  id: string;
  date: string;
  kind: LedgerEntryKind;
  amount: number;
  currency: string;
  category?: string;
  subcategory?: string;
  accountId?: string;
  toAccountId?: string;
  assetId?: string;
  quantity?: number;
  unitPrice?: number;
  source?: string;
  sourceType?: string;
  book?: string;
  time?: string;
  relatedEntryId?: string;
  excluded?: boolean;
  reimbursed?: boolean;
  treatment?: Treatment;
  reviewNote?: string;
  /** Local device description for purchases or receipts. Never replaces the source note. */
  deviceNote?: string;
  /** Explicit model choice, independent of the optional free-form note and asset owner. */
  deviceModel?: string;
  /** Explicit series assignment, independent of imported category and account. */
  planId?: string;
  tags?: string[];
  note?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Asset {
  id: string;
  name: string;
  /** A device is an individual holding. A display name may be shared by different people. */
  owner?: string;
  deviceCategory?: string;
  /** How a retained device is used, or the reason for a non-sale retirement. */
  deviceState?: DeviceState;
  /** An individual component points at its host. Sets have no additional financial position. */
  deviceHostId?: string;
  /** Nominal TB per drive. Quantity is a count, never a multiplier for line cost. */
  driveTB?: number;
  /** Estimated per-share value. Quantity is the expected share count. */
  optionPrice?: number;
  /** User supplied precision when only the month of a purchase is known. */
  acquiredMonth?: string;
  kind: AssetKind;
  currency: string;
  quantity?: number;
  unit?: string;
  costBasis?: number;
  /** Recompute the basis from linked purchases less their refunds on every report. */
  costFromLedger?: boolean;
  marketValue?: number;
  acquiredOn?: string;
  depreciationRate?: number;
  residualValue?: number;
  /** Net payouts not already linked to cash ledger entries. */
  netReturns?: number;
  /** Manually recalled sale price. Does not post cash and is superseded by linked proceeds. */
  salePrice?: number;
  excluded?: boolean;
  provisional?: boolean;
  valueAsOf?: string;
  accountId?: string;
  status?: 'active' | 'sold' | 'closed';
  note?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LedgerCurrencySummary {
  income: number;
  expense: number;
  refunds: number;
  reimbursements: number;
  net: number;
  transfers: number;
  /** Includes acquisitions, repayments, unresolved outgoings and disposals. net retains the legacy living-only scope. */
  totalOutflow: number;
  netCashFlow: number;
  entries: number;
}

export interface LedgerCategorySummary {
  category: string;
  currency: string;
  expense: number;
  income: number;
  count: number;
}

export interface AssetLedgerSummary {
  byCurrency: Record<string, LedgerCurrencySummary>;
  byCategory: LedgerCategorySummary[];
  assetMarketValue: Record<string, number>;
  assetCostBasis: Record<string, number>;
  coveredNet: Record<string, number>;
  liabilities: Record<string, number>;
  entryCount: number;
  assetCount: number;
  asOf: string;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validDay(v: unknown): v is string {
  return typeof v === 'string' && DATE_RE.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
}

const amountOk = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(Math.round(v * 100));
export function cleanPlan(raw: unknown, now = new Date().toISOString()): CashPlan {
  const p = raw as Partial<CashPlan> | null;
  if (
    !p ||
    typeof p.id !== 'string' ||
    !ID_RE.test(p.id) ||
    typeof p.name !== 'string' ||
    !p.name.trim() ||
    typeof p.currency !== 'string' ||
    !/^[A-Z0-9_-]{3,12}$/.test(p.currency) ||
    !amountOk(p.amount) ||
    p.amount < 0 ||
    (p.mode !== 'paused' && p.amount < 0.01) ||
    !Number.isInteger(p.intervalMonths) ||
    p.intervalMonths! < 1 ||
    p.intervalMonths! > 120 ||
    (p.reserveMonth != null && (p.mode !== 'allowance' || !Number.isInteger(p.reserveMonth) || p.reserveMonth < 1 || p.reserveMonth > 12)) ||
    (p.reserveStart != null &&
      (p.mode === 'scheduled' ||
        typeof p.reserveStart !== 'string' ||
        !validDay(p.reserveStart + '-01') ||
        (p.reserveMonth != null && Number(p.reserveStart.slice(5)) !== p.reserveMonth) ||
        !!p.next)) ||
    !p.mode ||
    !['scheduled', 'allowance', 'paused'].includes(p.mode) ||
    !p.group ||
    !['fixed', 'routine', 'membership'].includes(p.group) ||
    (p.mode === 'scheduled' && !validDay(p.next)) ||
    (p.next != null && !validDay(p.next)) ||
    (p.end != null && (!validDay(p.end) || (p.next && p.end < p.next) || (p.reserveStart && p.end.slice(0, 7) < p.reserveStart)))
  )
    throw new Error('invalid cash plan');
  return {
    id: p.id,
    name: p.name.trim().slice(0, 120),
    currency: p.currency,
    group: p.group,
    mode: p.mode,
    amount: Math.round(p.amount * 100) / 100,
    intervalMonths: p.intervalMonths!,
    ...(p.reserveMonth ? { reserveMonth: p.reserveMonth } : {}),
    ...(p.reserveStart ? { reserveStart: p.reserveStart } : {}),
    next: p.next,
    end: p.end,
    updatedAt: now,
  };
}

export function isLedgerEntryKind(value: unknown): value is LedgerEntryKind {
  return typeof value === 'string' && (LEDGER_ENTRY_KINDS as readonly string[]).includes(value);
}

export function isAssetKind(value: unknown): value is AssetKind {
  return typeof value === 'string' && ['cash', 'investment', 'property', 'vehicle', 'digital', 'receivable', 'other', 'liability'].includes(value);
}

export function cleanLedgerEntry(raw: unknown, now = new Date().toISOString()): LedgerEntry {
  const x = raw as Partial<LedgerEntry> | null;
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ID_RE.test(x.id)) throw new Error('invalid ledger entry id');
  if (!validDay(x.date)) throw new Error('invalid ledger entry date');
  if (!isLedgerEntryKind(x.kind)) throw new Error('invalid ledger entry kind');
  if (!amountOk(x.amount) || x.amount < 0) throw new Error('invalid ledger entry amount');
  if (typeof x.currency !== 'string' || !/^[A-Za-z0-9_-]{3,12}$/.test(x.currency)) throw new Error('invalid ledger entry currency');
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const tags = Array.isArray(x.tags)
    ? x.tags
        .filter((v): v is string => typeof v === 'string' && !!v.trim())
        .map((v) => v.trim().slice(0, 80))
        .slice(0, 30)
    : undefined;
  if (x.treatment !== undefined && !TREATMENTS.includes(x.treatment)) throw new Error('invalid treatment');
  if (x.time !== undefined && (typeof x.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(x.time))) throw new Error('invalid time');
  for (const link of [x.relatedEntryId, x.planId]) if (link != null && (typeof link !== 'string' || !ID_RE.test(link))) throw new Error('invalid link');
  const out: LedgerEntry = {
    ...(x.time ? { time: x.time } : {}),
    ...(text(x.book, 120) ? { book: text(x.book, 120) } : {}),
    ...(text(x.sourceType, 80) ? { sourceType: text(x.sourceType, 80) } : {}),
    ...(x.relatedEntryId ? { relatedEntryId: x.relatedEntryId } : {}),
    ...(x.excluded === true ? { excluded: true } : {}),
    ...(x.reimbursed === true ? { reimbursed: true } : {}),
    ...(x.treatment ? { treatment: x.treatment } : {}),
    ...(text(x.reviewNote, 400) ? { reviewNote: text(x.reviewNote, 400) } : {}),
    ...(text(x.deviceNote, 200) ? { deviceNote: text(x.deviceNote, 200) } : {}),
    ...(text(x.deviceModel, 80) ? { deviceModel: text(x.deviceModel, 80) } : {}),
    ...(x.planId ? { planId: x.planId } : {}),
    id: x.id,
    date: x.date,
    kind: x.kind,
    amount: Math.round(x.amount * 100) / 100,
    currency: x.currency.toUpperCase(),
    ...(text(x.category, 120) ? { category: text(x.category, 120) } : {}),
    ...(text(x.subcategory, 120) ? { subcategory: text(x.subcategory, 120) } : {}),
    ...(text(x.accountId, 120) ? { accountId: text(x.accountId, 120) } : {}),
    ...(text(x.toAccountId, 120) ? { toAccountId: text(x.toAccountId, 120) } : {}),
    ...(text(x.assetId, 120) ? { assetId: text(x.assetId, 120) } : {}),
    ...(typeof x.quantity === 'number' && Number.isFinite(x.quantity) ? { quantity: x.quantity } : {}),
    ...(typeof x.unitPrice === 'number' && Number.isFinite(x.unitPrice) ? { unitPrice: x.unitPrice } : {}),
    ...(text(x.source, 120) ? { source: text(x.source, 120) } : {}),
    ...(tags?.length ? { tags } : {}),
    ...(text(x.note, 1000) ? { note: text(x.note, 1000) } : {}),
    createdAt: typeof x.createdAt === 'string' ? x.createdAt : now,
    updatedAt: now,
  };
  return out;
}

export function optionValue(shares: number, price: number) {
  // Keep up to six decimal places per share and round only the final amount.
  const [whole, fraction = ''] = String(price).split('.');
  if (
    !Number.isSafeInteger(shares) ||
    shares <= 0 ||
    !/^\d+$/.test(whole) ||
    !/^\d{0,6}$/.test(fraction) ||
    !Number.isSafeInteger(Math.round(shares * price * 100))
  )
    return NaN;
  return Number((BigInt(shares) * BigInt(whole + fraction.padEnd(6, '0')) + 5000n) / 10000n) / 100;
}
export function cleanAsset(raw: unknown, now = new Date().toISOString()): Asset {
  const x = raw as Partial<Asset> | null;
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ID_RE.test(x.id)) throw new Error('invalid asset id');
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  if (!text(x.name, 200) || !isAssetKind(x.kind)) throw new Error('invalid asset');
  if (typeof x.currency !== 'string' || !/^[A-Za-z0-9_-]{3,12}$/.test(x.currency)) throw new Error('invalid asset currency');
  if (
    (x.valueAsOf !== undefined && !validDay(x.valueAsOf)) ||
    (x.acquiredOn !== undefined && !validDay(x.acquiredOn)) ||
    (x.acquiredOn && x.valueAsOf && x.acquiredOn > x.valueAsOf)
  )
    throw new Error('invalid asset valuation date');
  for (const n of [x.costBasis, x.marketValue, x.residualValue, x.depreciationRate, x.salePrice]) {
    if (n !== undefined && (!amountOk(n) || n < 0)) throw new Error('invalid asset amount');
  }
  if ((x.depreciationRate ?? 0) > 100 || (x.netReturns != null && !amountOk(x.netReturns)) || (x.residualValue ?? 0) > (x.marketValue ?? x.costBasis ?? 0))
    throw new Error('invalid valuation parameters');
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  if (x.deviceState != null && (x.kind !== 'digital' || (!isDeviceUse(x.deviceState) && !isDeviceExit(x.deviceState)))) throw new Error('Invalid device state');
  if (x.deviceState && (x.excluded || (isDeviceExit(x.deviceState) ? x.status !== 'closed' || x.salePrice != null : x.status && x.status !== 'active')))
    throw new Error('Conflicting device state');
  if (
    x.deviceHostId != null &&
    x.deviceHostId !== '' &&
    (x.kind !== 'digital' || typeof x.deviceHostId !== 'string' || !ID_RE.test(x.deviceHostId) || x.deviceHostId === x.id)
  )
    throw new Error('Invalid device host');
  if (
    x.driveTB != null &&
    (x.kind !== 'digital' ||
      !Number.isFinite(x.driveTB) ||
      x.driveTB <= 0 ||
      x.driveTB > 10000 ||
      (x.quantity != null && (!Number.isSafeInteger(x.quantity) || x.quantity < 1 || x.quantity > 10000)))
  )
    throw new Error('Invalid drive capacity');
  if (
    x.acquiredMonth != null &&
    (typeof x.acquiredMonth !== 'string' || !validDay(x.acquiredMonth + '-01') || (x.acquiredOn && !x.acquiredOn.startsWith(x.acquiredMonth)))
  )
    throw new Error('Invalid acquisition month');
  if (
    x.optionPrice != null &&
    (x.kind !== 'investment' ||
      x.accountId ||
      !Number.isSafeInteger(x.quantity) ||
      !x.quantity ||
      x.quantity < 1 ||
      !amountOk(x.optionPrice) ||
      x.optionPrice < 0 ||
      !amountOk(optionValue(x.quantity, x.optionPrice)))
  )
    throw new Error('Invalid share estimate');
  return {
    id: x.id,
    name: text(x.name, 200)!,
    ...(text(x.owner, 80) ? { owner: text(x.owner, 80) } : {}),
    ...(x.kind === 'digital' && text(x.deviceCategory, 60) ? { deviceCategory: text(x.deviceCategory, 60) } : {}),
    ...(x.deviceState ? { deviceState: x.deviceState } : {}),
    ...(x.deviceHostId ? { deviceHostId: x.deviceHostId } : {}),
    ...(x.driveTB != null ? { driveTB: x.driveTB } : {}),
    ...(x.acquiredMonth && !x.acquiredOn ? { acquiredMonth: x.acquiredMonth } : {}),
    ...(x.excluded === true ? { excluded: true } : {}),
    ...(x.provisional === true ? { provisional: true } : {}),
    ...(x.costFromLedger === true ? { costFromLedger: true } : {}),
    ...(x.acquiredOn ? { acquiredOn: x.acquiredOn } : {}),
    ...(x.depreciationRate != null ? { depreciationRate: x.depreciationRate } : {}),
    ...(x.residualValue != null ? { residualValue: x.residualValue } : {}),
    ...(x.netReturns != null ? { netReturns: x.netReturns } : {}),
    ...(x.status === 'sold' && x.salePrice != null ? { salePrice: x.salePrice } : {}),
    kind: x.kind,
    currency: x.currency.toUpperCase(),
    ...(number(x.quantity) !== undefined ? { quantity: number(x.quantity) } : {}),
    ...(text(x.unit, 30) ? { unit: text(x.unit, 30) } : {}),
    ...(number(x.costBasis) !== undefined ? { costBasis: number(x.costBasis) } : {}),
    ...(number(x.marketValue) !== undefined ? { marketValue: number(x.marketValue) } : {}),
    ...(x.optionPrice != null ? { optionPrice: x.optionPrice, marketValue: optionValue(x.quantity!, x.optionPrice) } : {}),
    ...(x.valueAsOf ? { valueAsOf: x.valueAsOf } : {}),
    ...(text(x.accountId, 120) ? { accountId: text(x.accountId, 120) } : {}),
    status: x.status === 'sold' || x.status === 'closed' ? x.status : 'active',
    ...(text(x.note, 1000) ? { note: text(x.note, 1000) } : {}),
    createdAt: typeof x.createdAt === 'string' ? x.createdAt : now,
    updatedAt: now,
  };
}

function currencyRow(map: Record<string, LedgerCurrencySummary>, currency: string): LedgerCurrencySummary {
  return (map[currency] ??= { income: 0, expense: 0, refunds: 0, reimbursements: 0, net: 0, transfers: 0, totalOutflow: 0, netCashFlow: 0, entries: 0 });
}

export function summarizeAssetLedger(entries: LedgerEntry[], assets: Asset[], asOf = new Date().toISOString().slice(0, 10)): AssetLedgerSummary {
  const byCurrency: Record<string, LedgerCurrencySummary> = Object.create(null);
  const categories = new Map<string, LedgerCategorySummary>();
  for (const m of movements(entries)) {
    const e = m.entry;
    if (e.date > asOf) continue;
    const row = currencyRow(byCurrency, e.currency);
    row.entries++;
    if (['spend', 'capital', 'prepayment', 'review', 'refund'].includes(m.treatment)) row.totalOutflow += m.cost;
    else if (['income', 'sale'].includes(m.treatment)) row.netCashFlow += m.cost;
    const category = m.original?.category || e.category || '未分类';
    const key = e.currency + '\u0000' + category;
    const cat = categories.get(key) ?? { category, currency: e.currency, expense: 0, income: 0, count: 0 };
    cat.count++;
    if (m.treatment === 'spend') {
      row.expense += m.cost;
      cat.expense += m.cost;
    } else if (m.treatment === 'income') {
      row.income += m.cost;
      cat.income += m.cost;
    } else if (m.treatment === 'refund') {
      if (e.kind === 'reimbursement') row.reimbursements -= m.cost;
      else row.refunds -= m.cost;
      cat.expense += m.cost;
    } else if (m.treatment === 'internal') row.transfers += m.cost;
    categories.set(key, cat);
  }
  for (const row of Object.values(byCurrency)) {
    row.net = row.income - row.expense + row.refunds + row.reimbursements;
    row.netCashFlow = (row.netCashFlow - row.totalOutflow) / 100;
    row.totalOutflow /= 100;
    for (const k of ['net', 'income', 'expense', 'refunds', 'reimbursements', 'transfers'] as const) row[k] /= 100;
  }
  const assetMarketValue: Record<string, number> = Object.create(null);
  const assetCostBasis: Record<string, number> = Object.create(null);
  const coveredNet: Record<string, number> = Object.create(null);
  const liabilities: Record<string, number> = Object.create(null);
  const active = linkedBases(entries, assets, asOf).filter(
    (a) =>
      a.status !== 'closed' &&
      a.status !== 'sold' &&
      !a.excluded &&
      !a.provisional &&
      !isDeviceBucket(a) &&
      !needsDeviceReview(a) &&
      (!a.acquiredOn || a.acquiredOn <= asOf),
  );
  for (const a of active) {
    if (a.kind !== 'liability' && a.costBasis != null)
      assetCostBasis[a.currency] = ((assetCostBasis[a.currency] ?? 0) * 100 + Math.round(a.costBasis * 100)) / 100;
  }
  const codes = new Set([...Object.keys(byCurrency), ...assets.map((a) => a.currency)]);
  for (const code of codes) {
    const p = portfolio(entries, assets, code, asOf);
    if (p.net != null) {
      assetMarketValue[code] = p.gross / 100;
      coveredNet[code] = p.net / 100;
      liabilities[code] = p.totals.liability / 100;
    }
  }
  return {
    byCurrency,
    byCategory: [...categories.values()].map((x) => ({ ...x, expense: x.expense / 100, income: x.income / 100 })).sort((a, b) => b.expense - a.expense),
    assetMarketValue,
    assetCostBasis,
    coveredNet,
    liabilities,
    entryCount: entries.length,
    assetCount: active.length,
    asOf,
  };
}
