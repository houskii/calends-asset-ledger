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
  'debt-repay',
  'asset-buy',
  'asset-sell',
  'valuation',
] as const;

export type LedgerEntryKind = (typeof LEDGER_ENTRY_KINDS)[number];

export type AssetKind = 'cash' | 'investment' | 'property' | 'vehicle' | 'digital' | 'receivable' | 'other';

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
  tags?: string[];
  note?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Asset {
  id: string;
  name: string;
  kind: AssetKind;
  currency: string;
  quantity?: number;
  unit?: string;
  costBasis?: number;
  marketValue?: number;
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
  entries: number;
}

export interface LedgerCategorySummary {
  category: string;
  expense: number;
  income: number;
  count: number;
}

export interface AssetLedgerSummary {
  byCurrency: Record<string, LedgerCurrencySummary>;
  byCategory: LedgerCategorySummary[];
  assetMarketValue: Record<string, number>;
  assetCostBasis: Record<string, number>;
  entryCount: number;
  assetCount: number;
  asOf: string;
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;
const DATE_RE = /^\\d{4}-\\d{2}-\\d{2}$/;

export function isLedgerEntryKind(value: unknown): value is LedgerEntryKind {
  return typeof value === 'string' && (LEDGER_ENTRY_KINDS as readonly string[]).includes(value);
}

export function isAssetKind(value: unknown): value is AssetKind {
  return typeof value === 'string' && ['cash', 'investment', 'property', 'vehicle', 'digital', 'receivable', 'other'].includes(value);
}

export function cleanLedgerEntry(raw: unknown, now = new Date().toISOString()): LedgerEntry {
  const x = raw as Partial<LedgerEntry> | null;
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ID_RE.test(x.id)) throw new Error('invalid ledger entry id');
  if (typeof x.date !== 'string' || !DATE_RE.test(x.date)) throw new Error('invalid ledger entry date');
  if (!isLedgerEntryKind(x.kind)) throw new Error('invalid ledger entry kind');
  if (typeof x.amount !== 'number' || !Number.isFinite(x.amount) || x.amount < 0) throw new Error('invalid ledger entry amount');
  if (typeof x.currency !== 'string' || !/^[A-Za-z0-9_-]{3,12}$/.test(x.currency)) throw new Error('invalid ledger entry currency');
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  const tags = Array.isArray(x.tags) ? x.tags.filter((v): v is string => typeof v === 'string' && v.trim()).map((v) => v.trim().slice(0, 80)).slice(0, 30) : undefined;
  const out: LedgerEntry = {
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

export function cleanAsset(raw: unknown, now = new Date().toISOString()): Asset {
  const x = raw as Partial<Asset> | null;
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ID_RE.test(x.id)) throw new Error('invalid asset id');
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
  if (!text(x.name, 200) || !isAssetKind(x.kind)) throw new Error('invalid asset');
  if (typeof x.currency !== 'string' || !/^[A-Za-z0-9_-]{3,12}$/.test(x.currency)) throw new Error('invalid asset currency');
  if (x.valueAsOf !== undefined && (typeof x.valueAsOf !== 'string' || !DATE_RE.test(x.valueAsOf))) throw new Error('invalid asset valuation date');
  const number = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  return {
    id: x.id,
    name: text(x.name, 200)!,
    kind: x.kind,
    currency: x.currency.toUpperCase(),
    ...(number(x.quantity) !== undefined ? { quantity: number(x.quantity) } : {}),
    ...(text(x.unit, 30) ? { unit: text(x.unit, 30) } : {}),
    ...(number(x.costBasis) !== undefined ? { costBasis: number(x.costBasis) } : {}),
    ...(number(x.marketValue) !== undefined ? { marketValue: number(x.marketValue) } : {}),
    ...(x.valueAsOf ? { valueAsOf: x.valueAsOf } : {}),
    ...(text(x.accountId, 120) ? { accountId: text(x.accountId, 120) } : {}),
    status: x.status === 'sold' || x.status === 'closed' ? x.status : 'active',
    ...(text(x.note, 1000) ? { note: text(x.note, 1000) } : {}),
    createdAt: typeof x.createdAt === 'string' ? x.createdAt : now,
    updatedAt: now,
  };
}

function currencyRow(map: Record<string, LedgerCurrencySummary>, currency: string): LedgerCurrencySummary {
  return (map[currency] ??= { income: 0, expense: 0, refunds: 0, reimbursements: 0, net: 0, transfers: 0, entries: 0 });
}

export function summarizeAssetLedger(entries: LedgerEntry[], assets: Asset[], asOf = new Date().toISOString().slice(0, 10)): AssetLedgerSummary {
  const byCurrency: Record<string, LedgerCurrencySummary> = {};
  const categories = new Map<string, LedgerCategorySummary>();
  for (const e of entries) {
    const row = currencyRow(byCurrency, e.currency);
    row.entries += 1;
    const category = e.category || '未分类';
    const cat = categories.get(e.currency + '\\u0000' + category) ?? { category: category, expense: 0, income: 0, count: 0 };
    cat.count += 1;
    if (e.kind === 'expense') {
      row.expense += e.amount;
      row.net -= e.amount;
      cat.expense += e.amount;
    } else if (e.kind === 'income') {
      row.income += e.amount;
      row.net += e.amount;
      cat.income += e.amount;
    } else if (e.kind === 'refund') {
      row.refunds += e.amount;
      row.net += e.amount;
      cat.income += e.amount;
    } else if (e.kind === 'reimbursement') {
      row.reimbursements += e.amount;
      row.net += e.amount;
      cat.income += e.amount;
    } else if (e.kind === 'transfer') {
      row.transfers += e.amount;
    }
    categories.set(e.currency + '\\u0000' + category, cat);
  }
  const assetMarketValue: Record<string, number> = {};
  const assetCostBasis: Record<string, number> = {};
  for (const a of assets) {
    if (a.status === 'closed') continue;
    assetMarketValue[a.currency] = (assetMarketValue[a.currency] ?? 0) + (a.marketValue ?? 0);
    assetCostBasis[a.currency] = (assetCostBasis[a.currency] ?? 0) + (a.costBasis ?? 0);
  }
  return {
    byCurrency,
    byCategory: [...categories.values()].sort((a, b) => b.expense - a.expense),
    assetMarketValue,
    assetCostBasis,
    entryCount: entries.length,
    assetCount: assets.length,
    asOf,
  };
}
