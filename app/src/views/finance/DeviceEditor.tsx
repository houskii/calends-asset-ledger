import { useState } from 'react';
import type { Asset } from '../../../../shared/asset-ledger.ts';
import { uid } from '../../../../shared/billing.ts';
import { bindPurchases, type DevicePurchase } from '../../../../shared/devices.ts';
import { valuation, type Position } from '../../../../shared/valuation.ts';
import { Activity, Head, Figure, Row, useBook, join, percent } from './context.tsx';
import { Editor, Field, numberOrBlank } from './Forms.tsx';
import { DeviceIdentity, purchaseName, categoryName } from './Devices.tsx';
import { f } from './words.ts';

export function DeviceEditor({ p, purchase, close }: { p?: Position; purchase?: DevicePurchase; close: () => void }) {
  const { day, currency, fmt, inventory, port, rows, open } = useBook();
  const [a, set] = useState<Asset>(
    () =>
      p?.asset ?? {
        id: 'device-' + uid(),
        name: purchase ? purchaseName(purchase) : '',
        currency,
        kind: 'digital',
        status: 'active',
        acquiredOn: purchase?.row.entry.date,
        deviceCategory: purchase?.category ?? 'other',
        costFromLedger: !!purchase,
      },
  );
  const update = (patch: Partial<Asset>) => set((prev) => ({ ...prev, ...patch }));
  const [mode, change] = useState(p?.asset?.status === 'sold' ? 'sold' : p?.issue === 'excluded' ? 'exclude' : 'hold');
  const [target, pick] = useState('');
  const assigned = inventory.assigned.get(a.id) ?? [];
  const [selected, select] = useState(() => [...assigned, ...(purchase ? [purchase] : [])].map((i) => i.row.entry.id));
  const additions = inventory.pending.filter((i) => selected.includes(i.row.entry.id));
  const removals = assigned.filter((i) => !selected.includes(i.row.entry.id));
  const included = [...assigned.filter((i) => selected.includes(i.row.entry.id)), ...additions];
  const basis = included.reduce((n, i) => n + i.basis, 0);
  const value = {
    ...a,
    costBasis: a.costFromLedger ? (included.length && basis >= 0 ? basis / 100 : undefined) : a.costBasis,
    provisional: false,
    excluded: mode === 'exclude',
    status: (mode === 'sold' ? 'sold' : 'active') as Asset['status'],
    valueAsOf: a.marketValue == null ? undefined : a.valueAsOf || day,
  };
  const metrics = valuation(value, day, rows);
  const existing = port.positions.filter((x) => x.asset?.kind === 'digital' && x.issue !== 'excluded' && x.issue !== 'purchase-review' && !x.asset.provisional);
  const canMerge = purchase && existing.length;
  const merging = mode === 'merge';
  const dest = existing.find((x) => x.asset?.id === target)?.asset;
  const [query, search] = useState('');
  const choices = [...assigned, ...inventory.pending].filter(
    (i) =>
      i.row.entry.id !== purchase?.row.entry.id &&
      join(purchaseName(i), categoryName(i.category), i.row.entry.date).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const linked = rows.filter((m) => (m.entry.assetId ?? m.original?.assetId) === a.id);
  return (
    <Editor
      title={p?.name ?? f(purchase ? 'Assign device' : 'New device')}
      close={close}
      submitLabel={merging ? 'Confirm merge' : mode === 'hold' ? 'Save device' : 'Archive item'}
      body={() => {
        if (merging) {
          if (!purchase || !dest) throw new Error(f('Choose a device'));
          return { review: true, entries: bindPurchases([purchase], dest.id) };
        }
        if (!value.name.trim()) throw new Error(f('Give this device a name'));
        if (mode === 'hold' && value.costFromLedger && (!included.length || basis <= 0)) throw new Error(f('Keep one purchase'));
        if (value.depreciationRate != null && value.marketValue == null && (!value.acquiredOn || value.costBasis == null))
          throw new Error(f('Provide cost and date'));
        const entries = [...bindPurchases(additions, a.id), ...bindPurchases(removals)];
        return { assets: [value], ...(entries.length ? { review: true, entries } : {}) };
      }}
    >
      {p?.issue === 'purchase-review' && <div className="fn-inset">{f('Purchase review guidance')}</div>}
      {purchase && (
        <div className="fn-inset">
          <Row
            title={purchaseName(purchase)}
            sub={join(purchase.row.entry.date, purchase.row.entry.accountId, categoryName(purchase.category))}
            value={fmt(purchase.basis)}
            aside={f('View purchase')}
            action={() => open({ type: 'activity', title: purchaseName(purchase), rows: [purchase.row, ...purchase.refunds] })}
          />
          <small>{purchase.confirmedGroup ? join(purchase.confirmedGroup, f('Group confirmation hint')) : f('Purchase hint')}</small>
        </div>
      )}
      <div className="fn-filters fn-owners">
        {Object.entries({ hold: 'In use', ...(canMerge ? { merge: 'Add to device' } : {}), sold: 'Sold', exclude: 'Exclude item' }).map(([id, label]) => (
          <button type="button" key={id} aria-pressed={mode === id} className={mode === id ? 'selected' : ''} onClick={() => change(id)}>
            {f(label)}
          </button>
        ))}
      </div>
      {merging ? (
        <>
          <Field
            label={f('Choose a device')}
            value={target}
            options={{
              '': f('Choose a device'),
              ...Object.fromEntries(existing.map((x) => [x.asset!.id, join(x.name, x.asset?.owner || f('Unassigned'), x.asset?.acquiredOn)])),
            }}
            on={pick}
          />
          <small>{f(dest && !dest.costFromLedger ? 'Manual basis retained' : 'Merge hint')}</small>
        </>
      ) : (
        <>
          <Field label={f('Device name')} value={a.name} required on={(name) => update({ name: name.slice(0, 200) })} />
          <DeviceIdentity a={a} update={update} />
          {mode === 'hold' && (
            <>
              <div className="fn-formgrid">
                <Field
                  label={f('Resale value') + ' / ' + currency}
                  control="amount"
                  min={0}
                  value={a.marketValue}
                  on={(v) => update({ marketValue: numberOrBlank(v), valueAsOf: day })}
                />
                <Field
                  label={f('Rate (%)')}
                  control="amount"
                  min={0}
                  max={100}
                  value={a.depreciationRate}
                  on={(v) => update({ depreciationRate: numberOrBlank(v) })}
                />
              </div>
              <small>{f('Device price hint')}</small>
            </>
          )}
          <div className="fn-formgrid">
            {a.costFromLedger ? (
              <Figure title={f('Cost')} value={fmt(metrics.basis)} sub={included.length + ' ' + f('Occurrences')} />
            ) : (
              <Field label={f('Cost')} control="amount" min={0} value={a.costBasis} on={(v) => update({ costBasis: numberOrBlank(v) })} />
            )}
            <Field label={f('Acquired')} control="day" max={day} value={a.acquiredOn} on={(v) => update({ acquiredOn: v || undefined })} />
          </div>
          {mode === 'hold' && (
            <div className="fn-stats three">
              <Figure title={f('Current estimate')} value={fmt(metrics.value)} />
              <Figure title={f('One year')} value={fmt(a.depreciationRate == null ? undefined : metrics.oneYear)} />
              <Figure title={f('Return')} value={percent(metrics.roi)} />
            </div>
          )}
          <details className="fn-detail">
            <summary>
              {f('Linked purchases')} / {included.length}
            </summary>
            <label>
              <input
                type="checkbox"
                checked={!!a.costFromLedger}
                onChange={(e) => update({ costFromLedger: e.target.checked, costBasis: e.target.checked ? undefined : value.costBasis })}
              />{' '}
              {f('Use linked cost')}
            </label>
            <p className="fn-help">{f('Parts hint')}</p>
            <input
              className="fn-input"
              type="search"
              aria-label={f('Find purchases')}
              value={query}
              placeholder={f('Find purchases')}
              onChange={(e) => search(e.target.value)}
            />
            <div className="fn-source-picks">
              {choices.map((i) => {
                const id = i.row.entry.id;
                return (
                  <label key={id} className="fn-line">
                    <input
                      type="checkbox"
                      checked={selected.includes(id)}
                      onChange={(e) => {
                        const ids = e.target.checked ? [...selected, id] : selected.filter((k) => k !== id);
                        select(ids);
                        if (e.target.checked && !a.costFromLedger && a.costBasis == null) update({ costFromLedger: true });
                      }}
                    />
                    <span className="fn-line-title">
                      {purchaseName(i)}
                      <small>{join(categoryName(i.category), i.row.entry.date)}</small>
                    </span>
                    <span>{fmt(i.basis)}</span>
                  </label>
                );
              })}
            </div>
          </details>
          <details className="fn-detail">
            <summary>{f('More details')}</summary>
            <div className="fn-formgrid">
              <Field
                label={f('Quote date')}
                control="day"
                max={day}
                value={a.valueAsOf ?? (a.marketValue == null ? '' : day)}
                on={(v) => update({ valueAsOf: v || undefined })}
              />
              <Field label={f('Residual floor')} control="amount" min={0} value={a.residualValue} on={(v) => update({ residualValue: numberOrBlank(v) })} />
              <Field label={f('Net payouts not in ledger')} control="amount" value={a.netReturns} on={(v) => update({ netReturns: numberOrBlank(v) })} />
              <Field label={f('Notes')} value={a.note} on={(note) => update({ note })} />
            </div>
            <p className="fn-help">
              {f('Declining balance')} {f('Return formula')}
            </p>
            {linked.length > 0 && (
              <>
                <Head title={f('Cash details')}>
                  <button type="button" className="fn-link" onClick={() => open({ type: 'activity', title: a.name, rows: linked })}>
                    {f('See all')} ({linked.length})
                  </button>
                </Head>
                <Activity rows={linked} limit={3} />
              </>
            )}
          </details>
        </>
      )}
    </Editor>
  );
}
