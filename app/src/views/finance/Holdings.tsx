import { useState } from 'react';
import type { Asset, AssetKind } from '../../../../shared/asset-ledger.ts';
import { uid } from '../../../../shared/billing.ts';
import { cents } from '../../../../shared/cash-flow.ts';
import { valuation, groupFor, linkedBases, type AssetGroup, type Position } from '../../../../shared/valuation.ts';
import { href, go } from '../../router.ts';
import { Icon } from '../../components/icons.tsx';
import { f } from './words.ts';
import { useBook, Row, Head, Figure, Chip, Activity, percent, groups, kinds, join } from './context.tsx';
import { Editor, Field, translated, numberOrBlank } from './Forms.tsx';
import { Devices, DeviceLink } from './Devices.tsx';
import { DeviceEditor } from './DeviceEditor.tsx';
import { Investment, Inclusion } from './Investments.tsx';
import { sourceLabel } from './Accounts.tsx';

function PositionRow({ p }: { p: Position }) {
  const { open, fmt } = useBook();
  const amount =
    p.issue === 'excluded' && p.asset?.kind === 'property'
      ? f('Register only')
      : p.issue && p.issue !== 'unpriced' && !p.account
        ? p.asset?.costBasis != null
          ? f('Cost') + ' ' + fmt(cents(p.asset.costBasis))
          : '—'
        : p.issue && p.value != null
          ? f('Reference only') + ' ' + fmt(p.value)
          : fmt(p.value);
  return (
    <Row
      title={p.name}
      sub={join(p.asset?.kind && f(kinds[p.asset.kind]), p.baseline, sourceLabel(p))}
      value={amount}
      aside={<span className="fn-cta">{f(p.account ? (p.group === 'investment' ? 'Enter market value' : 'Source and balance') : 'Edit valuation')}</span>}
      action={() => open({ type: 'holding', p })}
    />
  );
}

function Positions({ group, focused }: { group: AssetGroup; focused: boolean }) {
  const { open, fmt, port } = useBook();
  const ps = port.positions.filter((p) => p.group === group).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  const active = ps.filter((p) => !p.issue);
  const visible = ps.filter((p) => p.asset?.kind !== 'digital');
  const primary = visible.filter((p) => group === 'investment' || !p.issue || p.issue === 'unpriced' || !p.account);
  const rest = visible.filter((p) => !primary.includes(p));
  return (
    <section className="fn-panel">
      <Head title={f(groups[group])} sub={active.length ? active.length + ' ' + f('Counted positions') : f('No confirmed value')}>
        <b>{active.length ? fmt(port.totals[group]) : '—'}</b>
      </Head>
      {group === 'investment' && (
        <div className="fn-invest-actions">
          <button className="btn" type="button" onClick={() => open({ type: 'option' })}>
            ＋ {f('Stock options')}
          </button>
          <small>{f('Currency reminder')}</small>
        </div>
      )}
      {group === 'fixed' && <DeviceLink />}
      {primary.map((p) =>
        group === 'investment' ? <Investment key={p.asset?.id ?? p.account} p={p} /> : <PositionRow key={p.asset?.id ?? p.account} p={p} />,
      )}
      {!!rest.length && (
        <details className="fn-detail" open={focused && !primary.length}>
          <summary>
            {f('Accounts not included')} / {rest.length}
          </summary>
          {rest.map((p) => (
            <PositionRow key={p.asset?.id ?? p.account} p={p} />
          ))}
        </details>
      )}
      {group === 'fixed' && <p className="fn-help">{f('House note')}</p>}
      {!ps.length && group !== 'fixed' && (
        <button type="button" className="fn-link" onClick={() => open({ type: 'holding', kind: group })}>
          ＋ {f('Add')} {f(groups[group])}
        </button>
      )}
    </section>
  );
}

export function Holdings({ filter, purchaseDate, deviceView }: { filter: string; purchaseDate?: string; deviceView?: string }) {
  const { port, fmt, rows, open, day, inventory } = useBook();
  const debt = rows.filter((r) => r.entry.kind.startsWith('debt-'));
  const amount = (kind: string) => debt.filter((r) => r.entry.kind === kind).reduce((n, m) => n + m.cost, 0);
  const tabs = Object.keys(groups) as AssetGroup[];
  const known = new Set([...inventory.pending, ...inventory.returned].map((x) => x.row.entry.id));
  const unassigned = rows.filter((m) => m.treatment === 'capital' && m.cost > 0 && !m.entry.assetId && !known.has(m.entry.id));
  return (
    <>
      <div className="fn-filters fn-holding-filters">
        <a className="fn-link" href={href('overview')}>
          <Icon name="left" />
          {f('Back to overview')}
        </a>
        {['', ...tabs, 'devices'].map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={filter === k}
            className={filter === k ? 'selected' : ''}
            onClick={() => go('asset-ledger' + (k ? '?group=' + k : ''))}
          >
            {k === 'devices' ? f('Devices') : k ? f(groups[k as AssetGroup]) : f('All')}
          </button>
        ))}
      </div>
      {filter === 'devices' ? (
        <Devices key={purchaseDate + ':' + deviceView} purchaseDate={purchaseDate} deviceView={deviceView} />
      ) : (
        <>
          {!filter && (
            <section className="fn-panel">
              <Head title={f('Assets & debts')} sub={f('Valued on') + ' ' + day}>
                <Chip tone={port.missing ? 'warn' : 'ok'}>
                  {f('Pending')} {port.missing}
                </Chip>
              </Head>
              <div className="fn-stats three">
                <Figure title={f('Estimated net worth')} value={fmt(port.net)} emphasis />
                <Figure title={f('Asset value')} value={port.positions.some((p) => !p.issue && p.group !== 'liability') ? fmt(port.gross) : '—'} />
                <Figure title={f('Liabilities')} value={port.positions.some((p) => !p.issue && p.group === 'liability') ? fmt(port.totals.liability) : '—'} />
              </div>
              <p className="fn-help">{f('Select a holding')}</p>
            </section>
          )}
          <div className={filter ? 'fn-stack' : 'fn-grid fn-cards'}>
            {(['fixed', 'investment', 'cash', 'liability', 'receivable'] as AssetGroup[])
              .filter((k) => !filter || filter === k)
              .map((k) => (
                <Positions key={k} group={k} focused={!!filter} />
              ))}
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
            {!!debt.length && (!filter || ['liability', 'receivable'].includes(filter)) && (
              <section className="fn-panel">
                <Head title={f('Principal review')} />
                <Row
                  title={f('Borrowed less repaid')}
                  value={fmt(amount('debt-borrow') - amount('debt-repay'))}
                  action={() =>
                    open({ type: 'activity', title: f('Liabilities'), rows: debt.filter((r) => ['debt-borrow', 'debt-repay'].includes(r.entry.kind)) })
                  }
                />
                <Row
                  title={f('Lent less collected')}
                  value={fmt(amount('debt-lend') - amount('debt-collect'))}
                  action={() =>
                    open({ type: 'activity', title: f('Receivables'), rows: debt.filter((r) => ['debt-lend', 'debt-collect'].includes(r.entry.kind)) })
                  }
                />
                <p className="fn-help">{f('Debt note')}</p>
              </section>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function AssetEditor({ p, kind, close }: { p?: Position; kind?: AssetKind; close: () => void }) {
  const { currency, day, fmt, rows, open } = useBook();
  const [a, set] = useState<Asset>(
    () =>
      p?.asset ?? {
        id: 'holding-' + uid(),
        currency,
        kind: p?.group === 'fixed' ? 'other' : (p?.group ?? kind ?? 'cash'),
        name: p?.name ?? '',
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
  const linked = rows.filter((m) => (m.entry.assetId ?? m.original?.assetId) === a.id);
  const choices = translated(kinds);
  if (a.kind === 'digital') return <DeviceEditor p={p} close={close} fromHolding={{ value: a, retype: set }} />;
  return (
    <Editor
      title={p ? p.name : f('Add asset or debt')}
      close={close}
      body={() => {
        if (a.marketValue == null && a.depreciationRate != null && (!a.acquiredOn || metrics.basis == null)) throw new Error(f('Check inputs'));
        if (a.status === 'active' && !p && !a.excluded && a.kind !== 'property' && a.marketValue == null && a.costBasis == null)
          throw new Error(f('Check inputs'));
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
      {p?.issue === 'missing' && (a.kind === 'liability' || a.kind === 'property') && (
        <small>{f(a.kind === 'liability' ? 'Loan review hint' : 'Property review hint')}</small>
      )}
      {a.kind === 'property' && (
        <>
          <Inclusion excluded={a.excluded} on={(excluded) => update({ excluded })} />
          <small>{f('Property inclusion hint')}</small>
        </>
      )}
      {metrics.value != null && (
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
          label={f(a.kind === 'liability' ? 'Outstanding balance' : a.kind === 'property' ? 'Home value' : 'Value or balance') + ' / ' + currency}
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
      {a.kind === 'liability' && <small>{f('Liability hint')}</small>}
      <Field label={f('Notes')} value={a.note} on={(v) => update({ note: v })} />
      {p?.asset?.provisional && (
        <label>
          <input type="checkbox" checked={!a.provisional} onChange={(e) => update({ provisional: !e.target.checked })} /> {f('Confirmed ownership')}
        </label>
      )}
      {a.kind !== 'property' && (
        <label>
          <input type="checkbox" checked={!!a.excluded} onChange={(e) => update({ excluded: e.target.checked })} /> {f('Hide from net worth')}
        </label>
      )}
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
