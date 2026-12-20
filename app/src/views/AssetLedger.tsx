import { useMemo, useState } from 'react';
import { money } from '../../../shared/format.ts';
import type { Asset, LedgerEntry } from '../../../shared/asset-ledger.ts';
import type { AppState } from '../../../shared/types.ts';
import { Toolbar } from '../components/ui.tsx';
import { api, boot } from '../store.ts';

const kindLabels: Record<string, string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
  refund: '退款',
  reimbursement: '报销',
  'debt-lend': '借出',
  'debt-borrow': '借入',
  'debt-repay': '还款',
  'asset-buy': '购入资产',
  'asset-sell': '出售资产',
  valuation: '估值',
};

const assetLabels: Record<string, string> = {
  cash: '现金',
  investment: '投资',
  property: '房产',
  vehicle: '车辆',
  digital: '数字资产',
  receivable: '应收',
  other: '其他',
};

function amount(value: number, currency: string) {
  return money(value, currency, { compact: true });
}

export function AssetLedger({ state }: { state: AppState }) {
  const entries = state.ledgerEntries ?? [];
  const assets = state.assets ?? [];
  const [kind, setKind] = useState<'all' | 'expense' | 'income' | 'asset'>('all');
  const [busy, setBusy] = useState(false);
  const byCurrency = useMemo(() => {
    const result = new Map<string, { income: number; expense: number; net: number }>();
    for (const e of entries) {
      const row = result.get(e.currency) ?? { income: 0, expense: 0, net: 0 };
      if (e.kind === 'expense') {
        row.expense += e.amount;
        row.net -= e.amount;
      } else if (e.kind === 'income' || e.kind === 'refund' || e.kind === 'reimbursement') {
        row.income += e.amount;
        row.net += e.amount;
      }
      result.set(e.currency, row);
    }
    return [...result.entries()];
  }, [entries]);
  const visible = useMemo(
    () =>
      entries
        .filter((e) => kind === 'all' || (kind === 'asset' ? e.kind === 'asset-buy' || e.kind === 'asset-sell' : e.kind === kind))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 100),
    [entries, kind],
  );
  const refresh = async () => {
    setBusy(true);
    try {
      await boot();
    } finally {
      setBusy(false);
    }
  };
  const clearEntry = async (entry: LedgerEntry) => {
    if (!confirm('删除这条资产账本记录？')) return;
    setBusy(true);
    try {
      await api('/api/asset-ledger/entries/' + encodeURIComponent(entry.id), { method: 'DELETE' });
      await boot();
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Toolbar title="资产账本">
        <button className="btn" type="button" onClick={() => void refresh()} disabled={busy}>{busy ? '刷新中' : '刷新'}</button>
      </Toolbar>
      <div className="page fade-in stack" style={{ gap: 20 }}>
        <div className="grid g-3">
          {byCurrency.map(([currency, row]) => (
            <div className="card" key={currency}>
              <div className="stat-label">{currency} 净流量</div>
              <div className="hero-num">{amount(row.net, currency)}</div>
              <div className="sec-sub">收入 {amount(row.income, currency)} · 支出 {amount(row.expense, currency)}</div>
            </div>
          ))}
          <div className="card">
            <div className="stat-label">资产快照</div>
            <div className="hero-num">{assets.length}</div>
            <div className="sec-sub">条资产记录</div>
          </div>
        </div>
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 className="sec-title">普通流水</h2>
            <div className="row">
              {(['all', 'expense', 'income', 'asset'] as const).map((v) => (
                <button key={v} type="button" className={'btn sm ' + (kind === v ? 'primary' : '')} onClick={() => setKind(v)}>
                  {v === 'all' ? '全部' : v === 'asset' ? '资产' : kindLabels[v]}
                </button>
              ))}
            </div>
          </div>
          {visible.length === 0 ? (
            <div className="sec-sub">还没有资产账本记录。可以使用 CLI 导入钱迹流水。</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>日期</th><th>类型</th><th>分类</th><th>账户</th><th>金额</th><th></th></tr></thead>
                <tbody>
                  {visible.map((e) => (
                    <tr key={e.id}>
                      <td>{e.date}</td>
                      <td>{kindLabels[e.kind] ?? e.kind}</td>
                      <td>{[e.category, e.subcategory].filter(Boolean).join(' / ') || '未分类'}</td>
                      <td>{e.accountId || ''}</td>
                      <td>{amount(e.amount, e.currency)}</td>
                      <td><button className="btn sm" type="button" onClick={() => void clearEntry(e)} disabled={busy}>删除</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card">
          <h2 className="sec-title">资产持仓</h2>
          {assets.length === 0 ? (
            <div className="sec-sub">还没有资产快照。钱迹没有持仓估值时不会自动猜测。</div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>名称</th><th>类型</th><th>账户</th><th>成本</th><th>市值</th><th>估值日</th></tr></thead>
                <tbody>
                  {assets.map((a: Asset) => (
                    <tr key={a.id}>
                      <td>{a.name}</td>
                      <td>{assetLabels[a.kind] ?? a.kind}</td>
                      <td>{a.accountId || ''}</td>
                      <td>{a.costBasis == null ? '—' : amount(a.costBasis, a.currency)}</td>
                      <td>{a.marketValue == null ? '—' : amount(a.marketValue, a.currency)}</td>
                      <td>{a.valueAsOf || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
