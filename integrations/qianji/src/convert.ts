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
export type ConversionResult = { rows: CsvRow[]; issues: ConversionIssue[]; sourcePlans: number };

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
    const unit = ({ day: 'day', week: 'week', month: 'month', year: 'year', 天: 'day', 周: 'week', 月: 'month', 年: 'year' } as Record<string, string>)[every[2]];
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

function accountName(record: Record<string, unknown>, accounts: Map<string, string>): string {
  const direct = text(record.accountName || record.paymentAccount || record.paymentMethod);
  if (direct) return direct;
  const id = text(record.accountId || record.paymentAccountId);
  return id ? accounts.get(id) ?? '' : '';
}

export function convertQianjiSnapshot(input: unknown): ConversionResult {
  const raw = input && typeof input === 'object' ? input as Record<string, unknown> : {};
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
  return { rows, issues, sourcePlans: plans.length };
}

function csvCell(value: unknown): string {
  const stringValue = value == null ? '' : String(value);
  return /[",\n]/.test(stringValue) ? `"${stringValue.replace(/"/g, '""')}"` : stringValue;
}

export function toCalendsCsv(rows: CsvRow[]): string {
  const header = ['Name', 'Currency', 'Price', 'Category', 'Cycle', 'Starts', 'Ends', 'Tags', 'Payment Account', 'URL', 'Notes', 'Renewal', 'Next Due'];
  return '\ufeff' + [header, ...rows.map((row) => [row.name, row.currency, row.price, row.category, row.cycle, row.starts, row.ends, row.tags, row.paymentAccount, row.url, row.notes, row.renewal, row.nextDue])]
    .map((row) => row.map(csvCell).join(','))
    .join('\n');
}

