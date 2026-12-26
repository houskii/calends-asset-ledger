import { useState } from 'react';
import type { Asset } from '../../../../shared/asset-ledger.ts';
import { uid } from '../../../../shared/billing.ts';
import { cents } from '../../../../shared/cash-flow.ts';
import { valuation, groupFor, linkedBases, type AssetGroup, type Position } from '../../../../shared/valuation.ts';
import { f } from './words.ts';
import { useBook, Row, Head, Figure, Chip, Activity, percent, groups, kinds, join, issues } from './context.tsx';
import { Editor, Field, translated, numberOrBlank } from './Forms.tsx';

function nameFor(p: Position) {
  return f(p.issue ? issues[p.issue] : p.estimated ? (p.account ? 'Inferred balance' : 'Model') : 'Manual quote');
}
export function Holdings() {
  const { port, fmt, rows, open, day } = useBook();
  const initial = new URLSearchParams(location.search).get('group') ?? '';
  const [filter, choose] = useState(Object.hasOwn(groups, initial) ? initial : '');
  const debt = rows.filter((r) => r.entry.kind.startsWith('debt-'));
  const amount = (kind: string) => debt.filter((r) => r.entry.kind === kind).reduce((n, m) => n + m.cost, 0);
  const tabs = Object.keys(groups) as AssetGroup[];
  const unassigned = rows.filter((m) => m.treatment === 'capital' && m.cost > 0 && !m.entry.assetId);
  return (
    <>
      <section className="fn-panel">
        <Head title={f('Assets & debts')} sub={f('Valued on') + ' ' + day}>
          <Chip tone={port.missing ? 'warn' : 'ok'}>
            {f('Pending')} {port.missing}
          </Chip>
        </Head>
        <div className="fn-stats three">
          <Figure title={f('Estimated net worth')} value={fmt(port.net)} emphasis />
          <Figure title={f('Asset value')} value={port.counted ? fmt(port.gross) : '—'} />
          <Figure title={f('Liabilities')} value={port.positions.some((p) => !p.issue && p.group === 'liability') ? fmt(port.totals.liability) : '—'} />
        </div>
        <p className="fn-help">
          {f('Unpriced holdings and outstanding loans are not in this subtotal.')} {f('Calibration hint')}
        </p>
      </section>
      {!!unassigned.length && (!filter || filter === 'fixed') && (
        <section className="fn-panel">
          <Row
            title={f('Unassigned purchases')}
            sub={f('Assign purchases hint')}
            value={String(unassigned.length)}
            action={() => open({ type: 'activity', rows: unassigned, title: f('Unassigned purchases') })}
          />
        </section>
      )}
      <div className="fn-filters">
        {['', ...tabs].map((k) => (
          <button key={k} type="button" className={filter === k ? 'selected' : ''} onClick={() => choose(k)}>
            {k ? f(groups[k as AssetGroup]) : f('All')}
          </button>
        ))}
      </div>
      <div className="fn-grid fn-cards">
        {(['fixed', 'liability', 'cash', 'investment', 'receivable'] as AssetGroup[])
          .filter((k) => !filter || filter === k)
          .map((k) => {
            const ps = port.positions.filter((p) => p.group === k).sort((a, b) => Number(!!a.issue) - Number(!!b.issue) || (b.value ?? 0) - (a.value ?? 0));
            return (
              <section key={k} className="fn-panel">
                <Head title={f(groups[k])}>
                  <b>{ps.some((p) => !p.issue) ? fmt(port.totals[k]) : '—'}</b>
                </Head>
                {ps.map((p) => (
                  <Row
                    key={p.asset?.id || p.account}
                    title={p.name}
                    sub={join(p.asset?.kind && f(kinds[p.asset.kind]), p.baseline)}
                    value={!p.issue ? fmt(p.value) : p.asset?.costBasis != null ? f('Cost') + ' ' + fmt(cents(p.asset.costBasis)) : '—'}
                    aside={nameFor(p)}
                    action={() => open({ type: 'holding', p })}
                  />
                ))}
                {!ps.length && <small>{f('No confirmed value')}</small>}
                {k === 'fixed' && <p className="fn-help">{f('House note')}</p>}
              </section>
            );
          })}
        {!!debt.length && (!filter || ['liability', 'receivable'].includes(filter)) && (
          <section className="fn-panel">
            <Head title={f('Principal review')} />
            <Row
              title={f('Borrowed less repaid')}
              value={fmt(amount('debt-borrow') - amount('debt-repay'))}
              action={() => open({ type: 'activity', title: f('Liabilities'), rows: debt.filter((r) => ['debt-borrow', 'debt-repay'].includes(r.entry.kind)) })}
            />
            <Row
              title={f('Lent less collected')}
              value={fmt(amount('debt-lend') - amount('debt-collect'))}
              action={() => open({ type: 'activity', title: f('Receivables'), rows: debt.filter((r) => ['debt-lend', 'debt-collect'].includes(r.entry.kind)) })}
            />
            <p className="fn-help">{f('Debt note')}</p>
          </section>
        )}
      </div>
    </>
  );
}

export function AssetEditor({ p, close }: { p?: Position; close: () => void }) {
  const { currency, day, fmt, rows, open } = useBook();
  const [a, set] = useState<Asset>(
    () =>
      p?.asset ?? {
        id: 'holding-' + uid(),
        currency,
        kind: p?.group === 'fixed' ? 'other' : (p?.group ?? 'cash'),
        name: p?.name ?? '',
        accountId: p?.account,
        status: 'active',
      },
  );
  const update = (patch: Partial<Asset>) => set((prev) => ({ ...prev, ...patch }));
  const linkedCost = linkedBases(
    rows.map((m) => m.entry),
    [{ ...a, costFromLedger: true }],
    day,
  )[0].costBasis;
  const metrics = valuation(a.costFromLedger ? { ...a, costBasis: linkedCost } : a, day, rows);
  const fixed = groupFor(a.kind) === 'fixed';
  const linked = rows.filter((m) =>
    p?.account ? m.entry.accountId === p.account || m.entry.toAccountId === p.account : (m.entry.assetId ?? m.original?.assetId) === a.id,
  );
  const choices = translated(kinds);
  if (p?.account) {
    delete choices.property;
    delete choices.vehicle;
    delete choices.digital;
    delete choices.other;
  }
  return (
    <Editor
      title={p ? p.name : f('Add asset or debt')}
      close={close}
      body={() => {
        if (
          a.marketValue == null &&
          ((p?.account && !a.excluded && a.status !== 'closed') || (a.depreciationRate != null && (!a.acquiredOn || a.costBasis == null)))
        )
          throw new Error(f('Check inputs'));
        if (a.status === 'active' && !p && !a.excluded && a.marketValue == null && a.costBasis == null) throw new Error(f('Check inputs'));
        return {
          assets: [
            {
              ...a,
              costBasis: a.costFromLedger ? linkedCost : a.costBasis,
              costFromLedger: fixed && a.costFromLedger,
              valueAsOf: a.marketValue == null ? undefined : a.valueAsOf || day,
              depreciationRate: fixed ? a.depreciationRate : undefined,
              residualValue: fixed ? a.residualValue : undefined,
            },
          ],
        };
      }}
    >
      {p?.account && (
        <div className="fn-inset">
          <Head title={f('Account balances')}>
            <Chip>{nameFor(p)}</Chip>
          </Head>
          <Row title={f('Opening')} sub={p.baseline} value={fmt(p.opening)} />
          <Row
            title={f('Balance')}
            sub={p.last && f('Last movement') + ' ' + p.last}
            value={fmt(p.value == null ? undefined : p.group === 'liability' ? -p.value : p.value)}
          />
          <p className="fn-help">{f('Calibration hint')}</p>
        </div>
      )}
      {!p?.account && (
        <div className="fn-inset">
          <div className="fn-stats">
            <Figure title={f(fixed && a.depreciationRate != null ? 'Current estimate' : 'Current value')} value={fmt(metrics.value)} emphasis />
            <Figure title={f('Return')} value={percent(metrics.roi)} />
          </div>
          {fixed && a.depreciationRate != null && (
            <>
              <div className="fn-stats">
                <Figure title={f('One year')} value={fmt(metrics.oneYear)} />
                <Figure title={f('Three years')} value={fmt(metrics.threeYears)} />
              </div>
              <p className="fn-help">{f('Declining balance')}</p>
            </>
          )}
          {a.kind !== 'liability' && metrics.basis != null && (
            <>
              <Row title={f('Value change')} value={fmt(metrics.value == null ? undefined : metrics.value - metrics.basis)} />
              <Row title={f('Holding cost')} value={fmt(metrics.costs)} />
              <Row title={f('Payouts')} value={fmt(metrics.earnings)} />
              <Row title={f('Net gain')} value={fmt(metrics.profit)} />
              <small>{f('Return formula')}</small>
            </>
          )}
        </div>
      )}
      <div className="fn-formgrid">
        <Field label={f('Name')} required value={a.name} on={(name) => update({ name })} />
        <Field label={f('Kind')} options={choices} value={a.kind} on={(kind) => update({ kind: kind as Asset['kind'] })} />
        <Field
          label={f('Value or balance') + ' / ' + currency}
          control="amount"
          min={0}
          value={a.marketValue}
          on={(v) => update({ marketValue: numberOrBlank(v), valueAsOf: day })}
        />
        <Field
          label={f('Quote date')}
          control="day"
          max={day}
          value={a.valueAsOf ?? (a.marketValue == null ? '' : day)}
          on={(v) => update({ valueAsOf: v || undefined })}
        />
        {a.kind !== 'liability' && (
          <>
            {fixed && (linkedCost != null || a.costFromLedger) && (
              <label>
                <input type="checkbox" checked={!!a.costFromLedger} onChange={(event) => update({ costFromLedger: event.target.checked })} />{' '}
                {f('Use linked cost')}
              </label>
            )}
            {fixed && a.costFromLedger ? (
              <Row title={f('Cost')} value={fmt(metrics.basis)} />
            ) : (
              <Field label={f('Cost')} control="amount" min={0} value={a.costBasis} on={(v) => update({ costBasis: numberOrBlank(v) })} />
            )}
            <Field label={f('Acquired')} control="day" max={day} value={a.acquiredOn} on={(v) => update({ acquiredOn: v || undefined })} />
            {fixed && (
              <>
                <Field
                  label={f('Rate (%)')}
                  control="amount"
                  min={0}
                  max={100}
                  value={a.depreciationRate}
                  on={(v) => update({ depreciationRate: numberOrBlank(v) })}
                />
                <Field label={f('Residual floor')} control="amount" min={0} value={a.residualValue} on={(v) => update({ residualValue: numberOrBlank(v) })} />
              </>
            )}
          </>
        )}
      </div>
      {a.kind !== 'liability' && (
        <Field label={f('Net payouts not in ledger')} control="amount" value={a.netReturns} on={(v) => update({ netReturns: numberOrBlank(v) })} />
      )}
      {(p?.account || a.kind === 'liability') && <small>{f('Liability hint')}</small>}
      <Field label={f('Notes')} value={a.note} on={(v) => update({ note: v })} />
      {p?.asset?.provisional && (
        <label>
          <input type="checkbox" checked={!a.provisional} onChange={(e) => update({ provisional: !e.target.checked })} /> {f('Confirmed ownership')}
        </label>
      )}
      <label>
        <input type="checkbox" checked={!!a.excluded} onChange={(e) => update({ excluded: e.target.checked })} /> {f('Hide from net worth')}
      </label>
      <label>
        <input
          type="checkbox"
          checked={a.status === 'sold' || a.status === 'closed'}
          onChange={(e) => update({ status: e.target.checked ? (fixed ? 'sold' : 'closed') : 'active' })}
        />{' '}
        {f('Sold or closed')}
      </label>
      {!!linked.length && (
        <div>
          <Head title={f('Cash details')}>
            <button type="button" className="fn-link" onClick={() => open({ type: 'activity', title: a.name, rows: linked })}>
              {f('See all')} ({linked.length})
            </button>
          </Head>
          <Activity rows={linked} limit={3} />
        </div>
      )}
    </Editor>
  );
}
