import { useMemo, useState } from 'react';
import type { Asset } from '../../../../shared/asset-ledger.ts';
import { uid } from '../../../../shared/billing.ts';
import { cents } from '../../../../shared/cash-flow.ts';
import type { Position } from '../../../../shared/valuation.ts';
import { Chip, Head, Row, issues, kinds, join, useBook } from './context.tsx';
import { Editor, Field, numberOrBlank, translated } from './Forms.tsx';
import { f } from './words.ts';
import { Metric, MetricCards } from '../../components/ui.tsx';

export function sourceLabel(p: Position) {
  return f(p.issue ? issues[p.issue] : p.estimated ? (p.account ? 'Inferred balance' : 'Model') : 'Manual quote');
}

export function BalanceSource({ p, compact = false }: { p: Position; compact?: boolean }) {
  const { rows, fmt, open, masked } = useBook();
  const [limit, more] = useState(8);
  const index = useMemo(() => new Map(rows.map((m) => [m.entry.id, m])), [rows]);
  const e = p.evidence;
  const baseline = e?.sourceId ? index.get(e.sourceId) : undefined;
  const value = p.value == null ? undefined : p.group === 'liability' ? -p.value : p.value;
  return (
    <div className="fn-source">
      <Head title={f('Where this number comes from')} sub={join(p.account, p.last && f('Last movement') + ' ' + p.last)}>
        <Chip tone={p.issue ? 'warn' : 'ok'}>{f(p.issue ? 'Not included' : 'Included')}</Chip>
      </Head>
      {e && p.opening != null ? (
        <>
          <MetricCards inline={!compact} plain={compact}>
            <Metric label={f(baseline ? 'After reconciliation' : 'Closing balance')} value={fmt(p.opening)} note={p.baseline} />
            <Metric label={'＋ ' + f('Money in')} value={fmt(e.inflow)} />
            <Metric label={'− ' + f('Money out')} value={fmt(e.outflow)} />
            <Metric label={'＝ ' + f(p.estimated ? 'Book estimate' : 'Confirmed balance')} value={fmt(value)} valueStyle={{ color: 'var(--accent)' }} />
          </MetricCards>
          {(baseline || !!e.changes.length) && (
            <details className="fn-detail" open={!compact && e.changes.length > 0 && e.changes.length <= 5}>
              <summary>
                {f('Show calculation')} / {e.changes.length} {f('Later movements')}
              </summary>
              {baseline && (
                <Row
                  title={f('After reconciliation')}
                  sub={join(baseline.entry.date, baseline.entry.time, !masked && baseline.entry.note)}
                  value={fmt(p.opening)}
                  action={() => open({ type: 'entry', row: baseline })}
                />
              )}
              {e.changes.slice(0, limit).map(({ id, delta }, i) => {
                const row = index.get(id);
                if (!row) return null;
                const entry = row.entry;
                const path = entry.toAccountId ? [entry.accountId, entry.toAccountId].filter(Boolean).join(' → ') : '';
                return (
                  <Row
                    key={id + '-' + i}
                    title={path || entry.subcategory || entry.category || entry.sourceType || f('Records')}
                    sub={join(entry.date, entry.time, !masked && entry.note)}
                    value={(delta > 0 ? '＋' : '') + fmt(delta)}
                    tone={delta > 0 ? 'plus' : ''}
                    action={() => open({ type: 'entry', row })}
                  />
                );
              })}
              {limit < e.changes.length && (
                <button type="button" className="fn-link" onClick={() => more(limit + 30)}>
                  {f('Show more')}
                </button>
              )}
            </details>
          )}
        </>
      ) : (
        <small>{f('Missing balance hint')}</small>
      )}
      {p.group === 'investment' && p.estimated && <p className="fn-help">{f('No investment quote')}</p>}
      {p.issue && p.issue !== 'unpriced' && p.issue !== 'missing' && (
        <p className="fn-help">
          {sourceLabel(p)} / {f('Only a reference')}
        </p>
      )}
      {p.group === 'liability' && <p className="fn-help">{f('Signed debt hint')}</p>}
    </div>
  );
}

export function AccountEditor({ p, close }: { p: Position; close: () => void }) {
  const { currency, day, fmt, rows, open } = useBook();
  const [a, set] = useState<Asset>(
    () => p.asset ?? { id: 'holding-' + uid(), name: p.name, accountId: p.account, currency, kind: p.group === 'fixed' ? 'cash' : p.group, status: 'active' },
  );
  const update = (patch: Partial<Asset>) => set((prev) => ({ ...prev, ...patch }));
  const [dateChosen, setDateChosen] = useState(false);
  const disabled = a.excluded || a.status === 'closed' || a.status === 'sold';
  const linked = rows.filter((m) => m.entry.accountId === p.account || m.entry.toAccountId === p.account);
  const label = a.kind === 'investment' ? 'Current market value' : a.kind === 'liability' ? 'Outstanding balance' : 'Current balance';
  return (
    <Editor
      title={join(p.name, f(a.kind === 'investment' ? 'Enter market value' : 'Calibrate'))}
      close={close}
      submitLabel="Update balance"
      body={() => {
        if (!disabled && (a.marketValue == null || a.marketValue < 0 || !Number.isFinite(a.marketValue) || (a.valueAsOf ?? day) > day))
          throw new Error(f('Enter a value and date'));
        return { assets: [{ ...a, valueAsOf: a.marketValue == null ? undefined : a.valueAsOf || day }] };
      }}
    >
      <div className="fn-formgrid">
        <Field
          label={f(label) + ' / ' + currency}
          control="amount"
          min={0}
          value={a.marketValue}
          on={(v) => update({ marketValue: numberOrBlank(v), valueAsOf: dateChosen ? a.valueAsOf : day })}
        />
        <Field
          label={f('Quote date')}
          control="day"
          required
          max={day}
          value={a.valueAsOf ?? day}
          on={(v) => {
            setDateChosen(true);
            update({ valueAsOf: v || day });
          }}
        />
      </div>
      {!disabled && <small>{f(a.kind === 'investment' ? 'Use platform value' : 'Enter closing balance')}</small>}
      {!disabled &&
        p.value != null &&
        !['ambiguous', 'mixed', 'stale'].includes(p.issue ?? '') &&
        (a.marketValue == null || cents(a.marketValue) !== p.value || a.valueAsOf !== day) && (
          <button type="button" className="fn-link fn-wrap" onClick={() => update({ marketValue: p.value! / 100, valueAsOf: day })}>
            {f('Matches my statement')} / {fmt(p.value)}
          </button>
        )}
      <details className="fn-detail">
        <summary>{f('Where this number comes from')}</summary>
        <BalanceSource p={p} compact />
      </details>
      <label>
        <input type="checkbox" checked={!!disabled} onChange={(e) => update({ excluded: e.target.checked, status: 'active' })} /> {f('Exclude this account')}
      </label>
      <details className="fn-detail">
        <summary>{f('Edit account details')}</summary>
        <div className="fn-formgrid">
          <Field label={f('Name')} required value={a.name} on={(name) => update({ name })} />
          <Field
            label={f('Kind')}
            options={translated({ cash: kinds.cash, investment: kinds.investment, liability: kinds.liability, receivable: kinds.receivable })}
            value={a.kind}
            on={(kind) => update({ kind: kind as Asset['kind'] })}
          />
        </div>
        <Field label={f('Notes')} value={a.note} on={(note) => update({ note })} />
      </details>
      {!!linked.length && (
        <button type="button" className="fn-link" onClick={() => open({ type: 'activity', title: p.name, rows: linked })}>
          {f('Full account history')} ({linked.length})
        </button>
      )}
    </Editor>
  );
}
