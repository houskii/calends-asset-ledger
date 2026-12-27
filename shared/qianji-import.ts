import { cleanLedgerEntry, type LedgerEntry, type LedgerEntryKind } from './asset-ledger.ts';

import { sameTransfer } from './investments.ts';

const kinds: Record<string, LedgerEntryKind> = {
  支出: 'expense',
  收入: 'income',
  转账: 'transfer',
  还款: 'transfer',
  报销: 'reimbursement',
  退款: 'refund',
  '债务-借出': 'debt-lend',
  '债务-借入': 'debt-borrow',
  '债务-收款': 'debt-collect',
  '债务-还款': 'debt-repay',
  '债务-利息支出': 'expense',
  '债务-利息收入': 'income',
};
const required = ['ID', '时间', '金额', '类型', '币种', '分类', '备注', '账单标记', '关联账单', '账本', '账户1', '账户2', '二级分类'];
export function qianjiRows(table: string[][]) {
  const [headers, ...rows] = table;
  if (!headers || new Set(headers.filter(Boolean)).size !== headers.filter(Boolean).length || required.some((h) => !headers.includes(h)) || !rows.length)
    throw new Error('Expected a QianJi 账单 sheet with ID, date, category, amount, currency and account columns');
  return rows.map((row, index) => {
    const x = Object.fromEntries(headers.map((k, i) => [k, (row[i] ?? '').trim()]));
    const stamp = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)$/.exec(x['时间']);
    const type = x['类型'];
    if (
      !x.ID ||
      !stamp ||
      !Object.hasOwn(kinds, type) ||
      !/^\d+(\.\d{1,2}0*)?$/.test(x['金额']) ||
      !['', '不计收支'].includes(x['账单标记']) ||
      ['手续费', '优惠券'].some((k) => Number(x[k] || 0) !== 0)
    )
      throw new Error('Unsupported QianJi row ' + (index + 2));
    return cleanLedgerEntry({
      id: 'qianji-' + x.ID,
      date: stamp[1],
      time: stamp[2],
      book: x['账本'],
      source: 'qianji',
      sourceType: type,
      kind: kinds[type],
      amount: Number(x['金额']),
      currency: x['币种'],
      category: x['分类'],
      subcategory: x['二级分类'],
      accountId: x['账户1'],
      toAccountId: x['账户2'],
      note: x['备注'],
      excluded: !!x['账单标记'],
      relatedEntryId: x['关联账单'] ? 'qianji-' + x['关联账单'] : undefined,
      reimbursed: x['已报销'] === '是',
      tags: x['标签'] ? [x['标签']] : undefined,
    });
  });
}

const sourceFields = [
  'date',
  'time',
  'book',
  'sourceType',
  'kind',
  'amount',
  'currency',
  'category',
  'subcategory',
  'accountId',
  'toAccountId',
  'note',
  'excluded',
  'reimbursed',
  'relatedEntryId',
  'tags',
] as const;
const differences = (a: LedgerEntry, b: LedgerEntry) => sourceFields.filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
export interface ImportConflict {
  prior: LedgerEntry;
  incoming: LedgerEntry;
  fields: string[];
}
export interface ImportPreview {
  read: number;
  identical: number;
  repeated: number;
  additions: LedgerEntry[];
  conflicts: ImportConflict[];
  unmatched: string[];
}
export function previewQianji(current: LedgerEntry[], incoming: unknown[]): ImportPreview {
  if (!Array.isArray(incoming) || !incoming.length) throw new Error('Empty QianJi input');
  const original = new Map(current.map((e) => [e.id, e]));
  if (original.size !== current.length) throw new Error('Duplicate IDs in the destination');
  const pending = current.filter((e) => e.source === 'withdrawal' && e.kind === 'transfer');
  const seen = new Map<string, LedgerEntry>();
  const result: ImportPreview = { read: incoming.length, identical: 0, repeated: 0, additions: [], conflicts: [], unmatched: [] };
  const now = new Date().toISOString();
  for (const raw of incoming) {
    const e = cleanLedgerEntry(raw, now);
    if (!/^qianji-[A-Za-z0-9_-]+$/.test(e.id) || e.source !== 'qianji' || !e.sourceType || kinds[e.sourceType] !== e.kind)
      throw new Error('Missing or invalid source ID or type');
    // Source imports never write owner-maintained classifications, asset links or plan IDs.
    delete e.treatment;
    delete e.reviewNote;
    delete e.deviceNote;
    delete e.deviceModel;
    delete e.assetId;
    delete e.planId;
    e.createdAt = now;
    const other = seen.get(e.id);
    if (other) {
      if (differences(other, e).length) throw new Error('Conflicting rows for ' + e.id);
      result.repeated++;
      continue;
    }
    seen.set(e.id, e);
    const prior = original.get(e.id);
    if (!prior) {
      const i = e.kind === 'transfer' ? pending.findIndex((p) => sameTransfer(p, e)) : -1;
      if (i >= 0) result.conflicts.push({ prior: pending.splice(i, 1)[0], incoming: e, fields: ['withdrawal'] });
      else result.additions.push(e);
    } else {
      const fields = differences(prior, e);
      if (prior.source !== 'qianji') fields.push('sourceType');
      if (fields.length) result.conflicts.push({ prior, incoming: e, fields });
      else result.identical++;
    }
  }
  for (const e of seen.values()) if (e.relatedEntryId && !original.has(e.relatedEntryId) && !seen.has(e.relatedEntryId)) result.unmatched.push(e.id);
  return result;
}

/** Merge additions and only the source edits that were individually selected in the preview. Omitted IDs are never deleted. */
export function importQianji(current: LedgerEntry[], preview: ImportPreview, accepted: string[] = []) {
  const map = new Map(current.map((e) => [e.id, e]));
  const allow = new Set(accepted);
  for (const e of preview.additions) {
    if (map.has(e.id)) throw new Error('Duplicate import');
    map.set(e.id, e);
  }
  for (const { prior, incoming } of preview.conflicts) {
    if (!allow.delete(incoming.id)) continue;
    if (prior.source === 'withdrawal' && sameTransfer(prior, incoming) && !map.has(incoming.id)) {
      if (!map.delete(prior.id)) throw new Error('Transfer conflict');
      map.set(incoming.id, { ...incoming, reviewNote: prior.reviewNote, treatment: 'internal', createdAt: prior.createdAt });
      continue;
    }
    if (prior.source !== 'qianji') throw new Error('Source collision');
    map.set(incoming.id, {
      ...incoming,
      createdAt: prior.createdAt,
      treatment: prior.treatment,
      reviewNote: prior.reviewNote,
      deviceNote: prior.deviceNote,
      deviceModel: prior.deviceModel,
      assetId: prior.assetId,
      planId: prior.planId,
    });
  }
  if (allow.size) throw new Error('Unknown source edit');
  return [...map.values()];
}
