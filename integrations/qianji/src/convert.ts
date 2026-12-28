export type CsvRow = {
  name: string;
  currency: string;
  price: number;
  category: string;
  cycle: string;
  starts: string;
  ends: string;
  tags: string;
  paymentAccount: string;
  url: string;
  notes: string;
  renewal: string;
  nextDue: string;
};

export type ConversionIssue = { id: string; reason: string; record?: unknown };
import type { Asset, LedgerEntry, LedgerEntryKind } from '../../../shared/asset-ledger.ts';

export type ConversionResult = {
  rows: CsvRow[];
  issues: ConversionIssue[];
  sourcePlans: number;
  ledgerEntries: LedgerEntry[];
  assets: Asset[];
  sourceTransactions: number;
  sourceAssets: number;
};

const text = (value: unknown): string => (value == null ? '' : String(value).trim());
const active = (record: Record<string, unknown>): boolean => {
  const status = text(record.recordStatus || record.status).toLowerCase();
  return !['deleted', 'withdrawn', 'paused', 'inactive', 'cancelled', 'canceled'].includes(status);
};

function date(value: unknown): string {
  const raw = text(value);
  if (!raw) return '';
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? '';
}

function amount(record: Record<string, unknown>): number | undefined {
  for (const key of ['amountFen', 'priceFen', 'costFen']) {
    const value = record[key];
    if (typeof value === 'number' && Number.isInteger(value)) return value / 100;
    if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value) / 100;
  }
  for (const key of ['amount', 'price', 'cost', 'value']) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && /^\d+(?:\.\d{1,2})?$/.test(value)) return Number(value);
  }
  return undefined;
}

function cycle(record: Record<string, unknown>): string {
  const raw = text(record.cycle || record.frequency || record.interval).toLowerCase();
  if (/^daily?$|^day$|^每天$/.test(raw)) return 'Daily';
  if (/^weekly?$|^week$|^每周$/.test(raw)) return 'Weekly';
  if (/bi[- ]?weekly|every\s*2\s*weeks?|每两周/.test(raw)) return 'Every 2 weeks';
  if (/quarter|季度|每季/.test(raw)) return 'Quarterly';
  if (/year|annual|annually|每年|年度/.test(raw)) return 'Yearly';
  if (/month|monthly|每月|月度/.test(raw)) return 'Monthly';
  const every = raw.match(/(?:every|每)\s*(\d+)\s*(day|week|month|year|天|周|月|年)/);
  if (every) {
    const unit = ({ day: 'day', week: 'week', month: 'month', year: 'year', 天: 'day', 周: 'week', 月: 'month', 年: 'year' } as Record<string, string>)[
      every[2]
    ];
    return `Every ${every[1]} ${unit}${every[1] === '1' ? '' : 's'}`;
  }
  const everyCount = Number(record.every ?? record.intervalCount);
  const unit = text(record.unit || record.intervalUnit).toLowerCase();
  if (Number.isInteger(everyCount) && everyCount > 0 && ['day', 'week', 'month', 'year'].includes(unit)) {
    return `Every ${everyCount} ${unit}${everyCount === 1 ? '' : 's'}`;
  }
  return '';
}

function planKind(record: Record<string, unknown>): 'asset-holding-fee' | 'living-expense' {
  const kind = text(record.kind || record.businessType || record.type).toLowerCase();
  return /asset|holding|property|vehicle|maintenance|持有|房产|车辆/.test(kind) ? 'asset-holding-fee' : 'living-expense';
}

function pickPlans(snapshot: Record<string, unknown>): Record<string, unknown>[] {
  for (const key of ['plans', 'scheduledItems', 'recurringPlans', 'recurring']) {
    const value = snapshot[key];
    if (Array.isArray(value)) return value.filter((row: unknown): row is Record<string, unknown> => !!row && typeof row === 'object');
  }
  return [];
}

function pickRecords(snapshot: Record<string, unknown>, keys: string[]): Record<string, unknown>[] {
  for (const key of keys) {
    const value = snapshot[key];
    if (Array.isArray(value)) return value.filter((row: unknown): row is Record<string, unknown> => !!row && typeof row === 'object');
  }
  return [];
}

function ledgerKind(record: Record<string, unknown>): LedgerEntryKind | undefined {
  const raw = text(record.kind || record.type || record.transactionType || record.businessType).toLowerCase();
  if (!raw) return undefined;
  if (/债务.*收款|debt.*collect/.test(raw)) return 'debt-collect';
  if (/债务.*利息支出/.test(raw)) return 'expense';
  if (/债务.*利息收入/.test(raw)) return 'income';
  if (/transfer|转账|^还款$/.test(raw)) return 'transfer';
  if (/refund|退款/.test(raw)) return 'refund';
  if (/reimburse|报销/.test(raw)) return 'reimbursement';
  if (/debt.*lend|借出/.test(raw)) return 'debt-lend';
  if (/debt.*borrow|借入/.test(raw)) return 'debt-borrow';
  if (/debt.*repay|债务.*还款|还款/.test(raw)) return 'debt-repay';
  if (/income|收入|工资|收款/.test(raw)) return 'income';
  if (/expense|支出|利息支出/.test(raw)) return 'expense';
  return undefined;
}

function convertLedgerEntries(snapshot: Record<string, unknown>, accounts: Map<string, string>, issues: ConversionIssue[]): LedgerEntry[] {
  const records = pickRecords(snapshot, ['transactions', 'entries', 'records', 'bills', 'rows']);
  const out: LedgerEntry[] = [];
  const seen = new Set<string>();
  records.forEach((record, index) => {
    const sourceId = text(record.id || record.transactionId || record.billId || record.key);
    const id = sourceId ? 'qianji-' + sourceId : 'qianji-row-' + String(index + 1);
    if (seen.has(id)) {
      issues.push({ id, reason: '同一快照中流水 ID 重复', record });
      return;
    }
    seen.add(id);
    const kind = ledgerKind(record);
    const entryDate = date(record.date || record.time || record.datetime || record.createdAt);
    const value = amount(record);
    if (!kind || !entryDate || value == null || value < 0) {
      issues.push({ id, reason: !kind ? '流水类型无法识别，未猜测' : !entryDate ? '流水日期缺失' : '流水金额缺失或无效', record });
      return;
    }
    const account = accountName(record, accounts);
    const toAccount = text(record.toAccountName || record.account2 || record.targetAccount);
    const category = text(record.category || record.categoryName);
    const subcategory = text(record.subcategory || record.subCategory || record.secondCategory);
    const currency = text(record.currency || record.currencyCode).toUpperCase() || 'CNY';
    const rawTags = record.tags;
    const tags = Array.isArray(rawTags) ? rawTags.filter((x): x is string => typeof x === 'string').slice(0, 30) : undefined;
    out.push({
      id,
      date: entryDate,
      kind,
      amount: Math.abs(value),
      currency,
      ...(category ? { category } : {}),
      ...(subcategory ? { subcategory } : {}),
      ...(account ? { accountId: account } : {}),
      ...(toAccount ? { toAccountId: toAccount } : {}),
      ...(text(record.source) ? { source: text(record.source) } : {}),
      ...(tags?.length ? { tags } : {}),
      ...(text(record.note || record.remark || record.memo) ? { note: text(record.note || record.remark || record.memo) } : {}),
    });
  });
  return out;
}

function convertAssets(snapshot: Record<string, unknown>, accounts: Map<string, string>, issues: ConversionIssue[]): Asset[] {
  const records = pickRecords(snapshot, ['assets', 'holdings', 'positions']);
  const out: Asset[] = [];
  const seen = new Set<string>();
  records.forEach((record, index) => {
    const sourceId = text(record.id || record.assetId || record.positionId || record.key);
    const id = sourceId ? 'qianji-asset-' + sourceId : 'qianji-asset-row-' + String(index + 1);
    if (seen.has(id)) {
      issues.push({ id, reason: '同一快照中资产 ID 重复', record });
      return;
    }
    seen.add(id);
    const name = text(record.name || record.title || record.label);
    if (!name) {
      issues.push({ id, reason: '资产缺少名称', record });
      return;
    }
    const kindRaw = text(record.kind || record.type || record.assetType).toLowerCase();
    const kind = /property|房|不动产/.test(kindRaw)
      ? 'property'
      : /vehicle|car|车/.test(kindRaw)
        ? 'vehicle'
        : /invest|stock|fund|bond|股票|基金|证券/.test(kindRaw)
          ? 'investment'
          : /digital|crypto|币/.test(kindRaw)
            ? 'digital'
            : /receivable|应收|借出/.test(kindRaw)
              ? 'receivable'
              : /cash|现金|银行|余额/.test(kindRaw)
                ? 'cash'
                : 'other';
    const currency = text(record.currency || record.currencyCode).toUpperCase() || 'CNY';
    const number = (keys: string[]) => {
      for (const key of keys) {
        const value = record[key];
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
      }
      return undefined;
    };
    const account = accountName(record, accounts);
    out.push({
      id,
      name,
      kind,
      currency,
      ...(number(['quantity', 'shares', 'units']) !== undefined ? { quantity: number(['quantity', 'shares', 'units']) } : {}),
      ...(text(record.unit) ? { unit: text(record.unit) } : {}),
      ...(number(['costBasis', 'cost', 'totalCost']) !== undefined ? { costBasis: number(['costBasis', 'cost', 'totalCost']) } : {}),
      ...(number(['marketValue', 'value', 'valuation']) !== undefined ? { marketValue: number(['marketValue', 'value', 'valuation']) } : {}),
      ...(date(record.valueAsOf || record.asOf || record.date) ? { valueAsOf: date(record.valueAsOf || record.asOf || record.date) } : {}),
      ...(account ? { accountId: account } : {}),
      status:
        text(record.status).toLowerCase() === 'closed' || text(record.status).toLowerCase() === 'sold'
          ? (text(record.status).toLowerCase() as 'closed' | 'sold')
          : 'active',
      ...(text(record.note || record.remark) ? { note: text(record.note || record.remark) } : {}),
    });
  });
  return out;
}

function accountName(record: Record<string, unknown>, accounts: Map<string, string>): string {
  const direct = text(record.accountName || record.paymentAccount || record.paymentMethod);
  if (direct) return direct;
  const id = text(record.accountId || record.paymentAccountId);
  return id ? (accounts.get(id) ?? '') : '';
}

export function convertQianjiSnapshot(input: unknown): ConversionResult {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const snapshot = (raw.state || raw.snapshot || raw.book || raw) as Record<string, unknown>;
  const accounts = new Map<string, string>();
  for (const row of Array.isArray(snapshot.accounts) ? snapshot.accounts : []) {
    if (row && typeof row === 'object') {
      const record = row as Record<string, unknown>;
      const id = text(record.id);
      const name = text(record.name || record.title);
      if (id && name) accounts.set(id, name);
    }
  }
  const plans = pickPlans(snapshot);
  const rows: CsvRow[] = [];
  const issues: ConversionIssue[] = [];
  const seen = new Set<string>();
  for (const record of plans) {
    const id = text(record.id || record.planId || record.key);
    if (!id) {
      issues.push({ id: '(missing-id)', reason: '缺少稳定计划 ID', record });
      continue;
    }
    if (seen.has(id)) {
      issues.push({ id, reason: '同一快照中计划 ID 重复', record });
      continue;
    }
    seen.add(id);
    if (!active(record)) continue;
    const name = text(record.name || record.title || record.label);
    const price = amount(record);
    const starts = date(record.startDate || record.starts || record.start || record.effectiveFrom || record.date);
    const cycleName = cycle(record);
    if (!name) issues.push({ id, reason: '缺少计划名称', record });
    if (price == null || price < 0) issues.push({ id, reason: '金额缺失或不是非负金额', record });
    if (!starts) issues.push({ id, reason: '缺少可确认的开始日期', record });
    if (!cycleName) issues.push({ id, reason: '周期无法识别，未猜测周期', record });
    if (!name || price == null || price < 0 || !starts || !cycleName) continue;
    const kind = planKind(record);
    const category = text(record.category || record.categoryName) || (kind === 'asset-holding-fee' ? '资产持有费用' : '日常周期费用');
    const tags = ['asset-ledger', 'source:qianji', `kind:${kind}`, `source-id:${id}`];
    rows.push({
      name,
      currency: text(record.currency || record.currencyCode).toUpperCase() || 'CNY',
      price,
      category,
      cycle: cycleName,
      starts,
      ends: date(record.endDate || record.ends || record.end),
      tags: tags.join(' '),
      paymentAccount: accountName(record, accounts),
      url: text(record.url),
      notes: `由资产簿/钱迹计划导入；稳定计划 ID：${id}`,
      renewal: text(record.renewal).toLowerCase() === 'manual' ? 'Manual' : '',
      nextDue: date(record.nextDue || record.nextPayment || record.dueDate),
    });
  }
  const ledgerEntries = convertLedgerEntries(snapshot, accounts, issues);
  const assets = convertAssets(snapshot, accounts, issues);
  return { rows, issues, sourcePlans: plans.length, ledgerEntries, assets, sourceTransactions: ledgerEntries.length, sourceAssets: assets.length };
}

function csvCell(value: unknown): string {
  const stringValue = value == null ? '' : String(value);
  return /[",\n]/.test(stringValue) ? `"${stringValue.replace(/"/g, '""')}"` : stringValue;
}

export function toCalendsCsv(rows: CsvRow[]): string {
  const header = ['Name', 'Currency', 'Price', 'Category', 'Cycle', 'Starts', 'Ends', 'Tags', 'Payment Account', 'URL', 'Notes', 'Renewal', 'Next Due'];
  return (
    '\ufeff' +
    [
      header,
      ...rows.map((row) => [
        row.name,
        row.currency,
        row.price,
        row.category,
        row.cycle,
        row.starts,
        row.ends,
        row.tags,
        row.paymentAccount,
        row.url,
        row.notes,
        row.renewal,
        row.nextDue,
      ]),
    ]
      .map((row) => row.map(csvCell).join(','))
      .join('\n')
  );
}
