import { useState } from 'react';
import { uid } from '../../../../shared/billing.ts';
import { cashTotals, type Movement } from '../../../../shared/cash-flow.ts';
import type { LedgerEntry, Treatment } from '../../../../shared/asset-ledger.ts';
import { isDeviceBucket } from '../../../../shared/devices.ts';
import { Sheet } from '../../components/overlays.tsx';
import { Activity, Figure, Head, Row, join, treatments, useBook, type Focus } from './context.tsx';
import { Editor, Field, Choice, translated } from './Forms.tsx';
import { f, modelName } from './words.ts';

function MoreRows({ rows }: { rows: Movement[] }) {
  const [limit, set] = useState(40);
  return (
    <>
      <Activity rows={rows} limit={limit} />
      {rows.length > limit && (
        <button type="button" className="btn fn-more" onClick={() => set((n) => n + 80)}>
          {f('Show more')} ({rows.length - limit})
        </button>
      )}
    </>
  );
}
export function ActivitySheet({ item, close }: { item: Extract<Focus, { type: 'activity' }>; close: () => void }) {
  return (
    <Sheet title={item.title + ' / ' + item.rows.length} onClose={close}>
      <div className="fn-form">
        <MoreRows rows={item.rows} />
      </div>
    </Sheet>
  );
}
export function Timeline() {
  const { rows, fmt, budget } = useBook();
  const [term, search] = useState('');
  const [year, pickYear] = useState('');
  const [month, pickMonth] = useState('');
  const [type, choose] = useState('');
  const years = [...new Set(rows.map((m) => m.entry.date.slice(0, 4)))];
  const q = term.toLowerCase().trim();
  const names = new Map(budget.series.map((s) => [s.id, s.name]));
  const shown = rows.filter((m) => {
    const e = m.entry;
    return (
      (!type || m.treatment === type) &&
      e.date.startsWith(year) &&
      (!month || month === e.date.slice(5, 7)) &&
      (!q ||
        [
          e.id,
          e.category,
          e.subcategory,
          e.accountId,
          e.toAccountId,
          e.book,
          e.sourceType,
          e.note,
          e.date,
          e.reviewNote,
          e.deviceNote,
          e.deviceModel,
          e.deviceModel && modelName(e.deviceModel),
          e.amount,
          names.get(budget.owners.get(e.id) ?? ''),
        ]
          .join(' ')
          .toLowerCase()
          .includes(q))
    );
  });
  const totals = cashTotals(shown);
  return (
    <>
      <section className="fn-panel">
        <div className="fn-tools">
          <input
            className="fn-input"
            value={term}
            type="search"
            placeholder={f('Search entries')}
            aria-label={f('Search entries')}
            onChange={(e) => search(e.target.value)}
          />
          <Choice label={f('Year')} value={year} on={pickYear} options={{ '': f('All years'), ...Object.fromEntries(years.map((y) => [y, y])) }} />
          <Choice
            label={f('Month')}
            value={month}
            on={pickMonth}
            options={{ '': f('All months'), ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((m) => [m, m])) }}
          />
          <Choice label={f('Classification')} value={type} on={choose} options={{ '': f('All entries'), ...translated(treatments) }} />
        </div>
        <div className="fn-stats three">
          <Figure title={f('Records')} value={String(shown.length)} />
          <Figure title={f('Spending total')} value={shown.length ? fmt(totals.outflow) : '—'} />
          <Figure title={f('Income')} value={shown.length ? fmt(totals.income) : '—'} />
        </div>
        <small>{f('Report note')}</small>
      </section>
      <section className="fn-panel">
        <Head title={f('Timeline')}>
          <button
            type="button"
            className="fn-link"
            onClick={() => {
              search('');
              pickYear('');
              pickMonth('');
              choose('');
            }}
          >
            {f('Reset')}
          </button>
        </Head>
        <MoreRows key={join(term, year, month, type)} rows={shown} />
      </section>
    </>
  );
}

export function EntryEditor({ row, close }: { row?: Movement; close: () => void }) {
  const { currency, day, state, budget, fmt, rows, open } = useBook();
  const [e, set] = useState<LedgerEntry>(() => row?.entry ?? { id: 'entry-' + uid(), date: day, amount: 0, kind: 'expense', currency, source: 'manual' });
  const update = (patch: Partial<LedgerEntry>) => set((prev) => ({ ...prev, ...patch }));
  const imported = e.source === 'qianji';
  const source = rows.find((m) => m.entry.id === e.relatedEntryId);
  const series = budget.series.find((s) => s.id === budget.owners.get(e.id));
  const assets = (state.assets ?? []).filter((a) => a.currency === currency && !isDeviceBucket(a));
  const plans = (state.cashPlans ?? []).filter((p) => p.currency === currency);
  return (
    <Editor title={row ? f('Entry details') : f('New entry')} close={close} body={() => ({ review: imported, entries: [e] })}>
      {row && (
        <div className="fn-inset">
          <Head title={f(treatments[row.treatment])} sub={join(e.date, e.time, e.book)}>
            <b>{fmt(Math.abs(row.cost))}</b>
          </Head>
          <Row title={join(e.category, e.subcategory) || f('Original')} sub={join(e.sourceType, e.accountId, e.toAccountId)} />
          {e.note && <p className="fn-comment">{e.note}</p>}
          {e.deviceModel && <p className="fn-comment">{join(f('Device model'), modelName(e.deviceModel))}</p>}
          {e.deviceNote && <p className="fn-comment">{join(f('Device description'), e.deviceNote)}</p>}
          <small>{row.reason}</small>
          {source && (
            <Row
              title={f('Linked refund')}
              sub={join(source.entry.date, source.entry.category, source.entry.subcategory)}
              value={fmt(source.cost)}
              action={() => open({ type: 'entry', row: source })}
            />
          )}
          {series && <Row title={series.name} sub={series.evidence} action={() => open({ type: 'series', s: series })} />}
        </div>
      )}
      {e.source === 'withdrawal' && <small>{f('Transfer detail')}</small>}
      {!imported && e.source !== 'withdrawal' && (
        <>
          <div className="fn-formgrid">
            <Field label={f('Date')} control="day" required max={day} value={e.date} on={(date) => update({ date })} />
            <Field
              label={f('Amount') + ' / ' + currency}
              control="amount"
              min={0.01}
              required
              value={e.amount || ''}
              on={(v) => update({ amount: Number(v) })}
            />
            <Field
              label={f('Kind')}
              options={translated({
                expense: 'Spending',
                income: 'Income',
                transfer: 'Transfer',
                refund: 'Refunds',
                'asset-buy': 'Purchases',
                'asset-sell': 'Disposals',
                'debt-borrow': 'Liabilities',
                'debt-lend': 'Receivables',
              })}
              value={e.kind}
              on={(kind) => update({ kind: kind as LedgerEntry['kind'] })}
            />
            <Field label={f('Category')} value={e.category} required on={(category) => update({ category })} />
            <Field label={f('Subcategory')} value={e.subcategory} on={(subcategory) => update({ subcategory })} />
            <Field label={f('Account')} value={e.accountId} on={(accountId) => update({ accountId })} />
            {e.kind === 'transfer' && <Field label={f('To account')} required value={e.toAccountId} on={(toAccountId) => update({ toAccountId })} />}
          </div>
          <Field label={f('Notes')} value={e.note} on={(note) => update({ note })} />
        </>
      )}
      {e.source !== 'withdrawal' && (
        <>
          <Field
            label={f('Classification')}
            options={{ '': f('Automatic'), ...translated(treatments) }}
            value={e.treatment ?? ''}
            on={(kind) => update({ treatment: (kind || undefined) as Treatment | undefined })}
          />
          <Field
            label={f('Linked asset')}
            value={assets.some((a) => a.id === e.assetId) ? (e.assetId ?? '') : ''}
            options={{ '': '—', ...Object.fromEntries(assets.map((a) => [a.id, join(a.name, a.owner, a.kind === 'digital' && a.acquiredOn)])) }}
            on={(v) => update({ assetId: v || undefined })}
          />
          {!!plans.length && (
            <Field
              label={f('Linked plan')}
              value={e.planId ?? ''}
              options={{ '': f('Automatic'), ...Object.fromEntries(plans.map((p) => [p.id, p.name])) }}
              on={(v) => update({ planId: v || undefined })}
            />
          )}
        </>
      )}
      <Field label={f('Reason')} value={e.reviewNote} on={(reviewNote) => update({ reviewNote })} />
      {imported && (
        <small className="fn-reference">
          {f('Imported')} / {e.id}
        </small>
      )}
    </Editor>
  );
}
