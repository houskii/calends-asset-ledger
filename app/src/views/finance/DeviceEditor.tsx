import { useState } from 'react';
import { isDeviceExit, isDeviceUse, type Asset, type DeviceUse } from '../../../../shared/asset-ledger.ts';
import { defaultUse } from '../../../../shared/device-life.ts';
import { stateFromNote } from '../../../../shared/device-evidence.ts';
import { ExitChoices, UseChoices } from './DeviceStates.tsx';
import { uid } from '../../../../shared/billing.ts';
import { bindPurchases, type DevicePurchase } from '../../../../shared/devices.ts';
import { valuation, type Position } from '../../../../shared/valuation.ts';
import { Activity, Head, Figure, Row, useBook, join, percent, kinds } from './context.tsx';
import { Choice, Editor, Field, numberOrBlank, translated } from './Forms.tsx';
import { DeviceModelPicker, type DevicePick } from './DeviceModelPicker.tsx';
import { modelCategory } from '../../../../shared/device-models.ts';
import { DeviceNote } from './DeviceNote.tsx';
import { purchaseName, categoryName, SaleChoices, OwnerChoices, type SaleChoice } from './DeviceChoices.tsx';
import type { Movement } from '../../../../shared/cash-flow.ts';
import { eligibleSales, lastEvidence } from '../../../../shared/device-review.ts';
import { f, modelName } from './words.ts';

export function DeviceEditor({
  p,
  purchase,
  payment,
  close,
  fromHolding,
}: {
  p?: Position;
  purchase?: DevicePurchase;
  payment?: Movement;
  close: () => void;
  fromHolding?: { value: Asset; retype: (value: Asset) => void };
}) {
  const { day, currency, fmt, inventory, port, rows, open, review } = useBook();
  const [a, set] = useState<Asset>(
    () =>
      fromHolding?.value ??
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
  const [mode, change] = useState(
    payment || p?.asset?.status === 'sold' ? 'sold' : isDeviceExit(a.deviceState) ? a.deviceState : p?.issue === 'excluded' ? 'exclude' : 'hold',
  );
  const [usage, setUsage] = useState<DeviceUse>(defaultUse(a));
  const host = port.positions.find((x) => x.asset?.id === a.deviceHostId && a.deviceHostId);
  const hasParts = port.positions.some((x) => x.asset?.deviceHostId === a.id);
  const [target, pick] = useState('');
  const assigned = inventory.assigned.get(a.id) ?? [];
  const source = assigned.length === 1 ? assigned[0].row.entry : purchase?.row.entry;
  const [initial] = useState(a);
  const initialModel = source ? source.deviceModel : modelCategory(initial.name) ? initial.name : undefined;
  const [selectedModel, setModel] = useState(initialModel);
  const changeModel = ({ category, model }: DevicePick) => {
    setModel(model);
    update({ deviceCategory: category, name: model ? modelName(model) : join(categoryName(category), a.acquiredOn) });
  };
  const [description, setDescription] = useState(source?.deviceNote);
  const [editingNote, setEditingNote] = useState(false);
  const [selected, select] = useState(() => [...assigned, ...(purchase ? [purchase] : [])].map((i) => i.row.entry.id));
  const additions = inventory.pending.filter((i) => selected.includes(i.row.entry.id));
  const removals = assigned.filter((i) => !selected.includes(i.row.entry.id));
  const included = [...assigned.filter((i) => selected.includes(i.row.entry.id)), ...additions];
  const basis = included.reduce((n, i) => n + i.basis, 0);
  const linked = rows.filter((m) => (m.entry.assetId ?? m.original?.assetId) === a.id);
  const sales = review.sales.filter((m) => m.entry.assetId === a.id);
  const [sale, setSale] = useState<SaleChoice>(() => ({ id: payment?.entry.id ?? sales[0]?.entry.id, price: a.salePrice }));
  const last =
    [
      a.acquiredOn ?? '',
      lastEvidence(included, []),
      ...linked.filter((m) => m.treatment === 'spend' && m.cost > 0).map((m) => m.entry.date + (m.entry.time ?? '')),
    ]
      .sort()
      .at(-1) ?? '';
  const available = eligibleSales(review.sales, last, currency, a.id);
  const selectedSale = mode === 'sold' ? available.find((m) => m.entry.id === sale.id) : undefined;
  const value = {
    ...a,
    costBasis: a.costFromLedger ? (included.length && basis >= 0 ? basis / 100 : undefined) : a.costBasis,
    provisional: false,
    salePrice: mode === 'sold' && !selectedSale ? sale.price : undefined,
    excluded: mode === 'exclude',
    status: (mode === 'sold' ? 'sold' : isDeviceExit(mode) ? 'closed' : 'active') as Asset['status'],
    deviceState: isDeviceExit(mode) ? mode : mode === 'hold' ? usage : undefined,
    deviceHostId: mode === 'hold' ? a.deviceHostId : '',
    acquiredMonth: a.acquiredOn ? undefined : a.acquiredMonth,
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
  return (
    <Editor
      title={p?.name ?? f(purchase ? 'Assign device' : 'New device')}
      close={close}
      submitLabel={merging ? 'Confirm merge' : mode === 'hold' ? 'Save device' : 'Archive item'}
      body={() => {
        if (editingNote) throw new Error(f('Finish description'));
        if (merging) {
          if (!purchase || !dest) throw new Error(f('Choose a device'));
          return { review: true, entries: bindPurchases([purchase], dest.id) };
        }
        if (!value.name.trim()) throw new Error(f('Choose type hint'));
        if (!p && mode === 'hold' && !value.owner) throw new Error(f('Choose an owner'));
        if (mode === 'hold' && value.costFromLedger && (!included.length || basis <= 0)) throw new Error(f('Keep one purchase'));
        if (value.depreciationRate != null && value.marketValue == null && (!value.acquiredOn || value.costBasis == null))
          throw new Error(f('Provide cost and date'));
        const entries = [...bindPurchases(additions, a.id), ...bindPurchases(removals)];
        if (source && selected.includes(source.id) && (description !== source.deviceNote || (selectedModel || '') !== (source.deviceModel || ''))) {
          const patch = { deviceNote: description, deviceModel: selectedModel ?? '' };
          const attached = entries.find((x) => x.id === source.id);
          if (attached) Object.assign(attached, patch);
          else entries.push({ ...source, ...patch });
        }
        if (mode === 'sold' && !selectedSale && (sale.id || sale.price == null || sale.price < 0)) throw new Error(f('Provide sale price'));
        for (const m of sales) if (m.entry.id !== selectedSale?.entry.id) entries.push({ ...m.entry, assetId: undefined });
        if (selectedSale && selectedSale.entry.assetId !== a.id) entries.push({ ...selectedSale.entry, assetId: a.id });
        return { review: true, assets: [value], ...(entries.length ? { entries } : {}) };
      }}
    >
      {fromHolding && (
        <Field label={f('Kind')} options={translated(kinds)} value={a.kind} on={(kind) => fromHolding.retype({ ...a, kind: kind as Asset['kind'] })} />
      )}
      {p?.issue === 'purchase-review' && <div className="fn-inset">{f('Purchase review guidance')}</div>}
      {!merging && (
        <>
          <div aria-live="polite">
            <b>{a.name || f('Choose type hint')}</b>
            {a.name && (
              <small>{join(categoryName(a.deviceCategory), a.acquiredOn || a.acquiredMonth, a.driveTB && a.driveTB + ' TB × ' + (a.quantity || 1))}</small>
            )}
          </div>
          <DeviceModelPicker
            value={{ category: a.deviceCategory ?? 'other', model: selectedModel }}
            named={!!p && !!a.name}
            on={changeModel}
            reset={
              initial.name !== a.name || initial.deviceCategory !== a.deviceCategory
                ? () => {
                    setModel(initialModel);
                    update({ name: initial.name, deviceCategory: initial.deviceCategory });
                  }
                : undefined
            }
          />
        </>
      )}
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
        {Object.entries({ hold: 'Keep device', ...(canMerge ? { merge: 'Add to device' } : {}), sold: 'Sell device', exclude: 'Exclude item' }).map(
          ([id, label]) => (
            <button type="button" key={id} aria-pressed={mode === id} className={mode === id ? 'selected' : ''} onClick={() => change(id)}>
              {f(label)}
            </button>
          ),
        )}
      </div>
      {!merging && <ExitChoices value={mode} on={change} />}
      {(host || hasParts) && <small>{mode === 'hold' ? join(f('Device set'), host?.name || a.name) : f('Unlink on retirement')}</small>}
      {merging ? (
        <>
          <Choice
            search={false}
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
          {mode === 'sold' && <SaleChoices payments={available} value={sale} on={setSale} />}
          {mode === 'hold' && (
            <>
              <OwnerChoices value={a.owner} on={(owner) => update({ owner })} />
              <UseChoices value={usage} on={setUsage} />
            </>
          )}
          {sales.length > 0 && !selectedSale && <small>{f('Release payment hint')}</small>}
          {mode === 'hold' && (
            <>
              <Field
                label={f('Resale value') + ' / ' + currency}
                control="amount"
                min={0}
                value={a.marketValue}
                on={(v) => update({ marketValue: numberOrBlank(v), valueAsOf: day })}
              />
              <small>{f('Device price hint')}</small>
            </>
          )}
          {source && selected.includes(source.id) && (
            <DeviceNote
              entry={{ ...source, deviceNote: description }}
              selectedModel={selectedModel}
              onEditing={setEditingNote}
              stage={(note, name, category) => {
                setDescription(note);
                const hint = stateFromNote(note);
                if (isDeviceExit(hint) && !sales.length && !a.salePrice) change(hint);
                else if (isDeviceUse(hint) && mode === 'hold') setUsage(hint);
                else if (name && !hint) update({ name, ...(category ? { deviceCategory: category } : {}) });
              }}
            />
          )}
          <details className="fn-detail">
            <summary>{f('Edit device details')}</summary>
            {(a.deviceCategory === 'storage' || a.driveTB != null) && (
              <div className="fn-formgrid">
                <Field
                  label={f('Capacity per drive')}
                  options={{
                    '': f('Not a drive'),
                    ...Object.fromEntries(
                      [...new Set([1, 2, 3, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, ...(a.driveTB ? [a.driveTB] : [])])].map((v) => [
                        String(v),
                        v + ' TB',
                      ]),
                    ),
                  }}
                  value={String(a.driveTB ?? '')}
                  on={(v) => update({ driveTB: v ? Number(v) : undefined, quantity: v ? a.quantity || 1 : undefined })}
                />
                {a.driveTB && (
                  <Field
                    label={f('Drive count')}
                    value={String(a.quantity || 1)}
                    options={Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 24, a.quantity || 1].map((v) => [String(v), String(v)]))}
                    on={(v) => update({ quantity: Number(v) })}
                  />
                )}
              </div>
            )}
            <details className="fn-detail">
              <summary>{f('Custom name or member')}</summary>
              <Field label={f('Device name')} value={a.name} on={(name) => update({ name: name.slice(0, 200) })} />
              <Field label={f('Used by')} value={a.owner} on={(owner) => update({ owner: owner.slice(0, 80) })} />
            </details>
            {mode === 'hold' && (
              <Field
                label={f('Rate (%)')}
                control="amount"
                min={0}
                max={100}
                value={a.depreciationRate}
                on={(v) => update({ depreciationRate: numberOrBlank(v) })}
              />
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
          </details>
        </>
      )}
    </Editor>
  );
}
