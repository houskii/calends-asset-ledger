import { go } from '../../router.ts';
import { useState } from 'react';
import type { Asset } from '../../../../shared/asset-ledger.ts';
import { cents } from '../../../../shared/cash-flow.ts';
import { deviceBreakdown, type DevicePurchase } from '../../../../shared/devices.ts';
import { Choice, Field, translated } from './Forms.tsx';
import { useBook, Head, Row, join, Empty, Figure } from './context.tsx';
import { f } from './words.ts';
import { sourceLabel } from './Accounts.tsx';

export const categories: Record<string, string> = {
  phone: 'Phone',
  computer: 'Computer',
  camera: 'Camera',
  gaming: 'Gaming',
  watch: 'Watch',
  storage: 'NAS & storage',
  tablet: 'Tablet',
  printer: '3D printer',
  audio: 'Audio',
  other: 'Other devices',
};
export const categoryName = (key?: string) => (key && Object.hasOwn(categories, key) ? f(categories[key]) : key || f('Other devices'));
export function purchaseName(p: DevicePurchase) {
  const e = p.row.entry;
  return e.note?.trim() || [categoryName(p.category), e.date].join(' / ');
}
export function DeviceIdentity({ a, update }: { a: Asset; update: (patch: Partial<Asset>) => void }) {
  const { state } = useBook();
  const names = [...new Set([f('Myself'), f('Partner'), f('Shared household'), ...(state.assets ?? []).map((x) => x.owner).filter((s): s is string => !!s)])];
  return (
    <>
      <div className="fn-formgrid">
        <Field
          label={f('Device type')}
          options={translated(categories)}
          value={a.deviceCategory || 'other'}
          on={(deviceCategory) => update({ deviceCategory })}
        />
        <Field label={f('Used by')} value={a.owner} on={(owner) => update({ owner: owner.slice(0, 80) })} />
      </div>
      <div className="fn-filters fn-owners">
        {names.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={name === a.owner}
            className={name === a.owner ? 'selected' : ''}
            onClick={() => update({ owner: name === a.owner ? '' : name })}
          >
            {name}
          </button>
        ))}
      </div>
      <small>{f('Owner hint')}</small>
    </>
  );
}

export function DeviceLink() {
  const { inventory, port, fmt } = useBook();
  const total = deviceBreakdown(port.positions, 'owner');
  const active = [...total.values()];
  const held = active.reduce((a, b) => a + b.items.length, 0);
  const quoted = active.some((x) => x.valued);
  return (
    <Row
      title={f('Manage devices')}
      sub={join(held + ' ' + f('Registered items'), inventory.pending.length + ' ' + f('Purchases to sort'))}
      value={quoted ? fmt(active.reduce((a, b) => a + b.value, 0)) : f('By person or item')}
      aside={f('Open device list')}
      action={() => go('asset-ledger?group=devices')}
    />
  );
}

function PurchaseRow({ item, returned = false }: { item: DevicePurchase; returned?: boolean }) {
  const { open, fmt } = useBook();
  const e = item.row.entry;
  return (
    <Row
      title={purchaseName(item)}
      sub={join(e.date, e.accountId, item.refunds.length > 0 && f('After refunds'), item.confirmedGroup && f('Group marked as held'))}
      value={fmt(item.basis)}
      aside={f(returned ? 'Refunded' : 'Assign device')}
      action={() =>
        returned ? open({ type: 'activity', title: purchaseName(item), rows: [item.row, ...item.refunds] }) : open({ type: 'device', purchase: item })
      }
    />
  );
}

export function Devices() {
  const { port, inventory, fmt, open } = useBook();
  const all = port.positions.filter((p) => p.asset?.kind === 'digital');
  const held = all.filter((p) => p.issue !== 'excluded' && p.issue !== 'purchase-review');
  const history = all.filter((p) => !held.includes(p));
  const [stage, select] = useState(
    inventory.pending.length ? 'pending' : held.length ? 'held' : history.length || inventory.returned.length ? 'history' : 'pending',
  );
  const [by, group] = useState<'owner' | 'deviceCategory'>('owner');
  const [category, filter] = useState('');
  const [term, search] = useState('');
  const [owner, pickOwner] = useState('');
  const match = (...parts: (string | undefined)[]) => parts.join(' ').toLowerCase().includes(term.trim().toLowerCase());
  const shown = all.filter(
    (p) =>
      (!category || (p.asset?.deviceCategory ?? 'other') === category) &&
      (!owner || (p.asset?.owner || f('Unassigned')) === owner) &&
      match(p.name, p.asset?.owner, p.asset?.note, p.asset?.acquiredOn, categoryName(p.asset?.deviceCategory)),
  );
  const items = deviceBreakdown(shown, by);
  const pending = inventory.pending.filter(
    (x) => (!category || x.category === category) && match(purchaseName(x), categoryName(x.category), x.row.entry.date, x.row.entry.accountId),
  );
  const returned = inventory.returned.filter(
    (x) => (!category || x.category === category) && match(purchaseName(x), categoryName(x.category), x.row.entry.date),
  );
  const archived = shown.filter((p) => history.includes(p));
  const categoriesSeen = [
    ...new Set([...inventory.pending, ...inventory.returned].map((p) => p.category).concat(all.map((p) => p.asset?.deviceCategory ?? 'other'))),
  ].sort((a, b) => Object.keys(categories).indexOf(a) - Object.keys(categories).indexOf(b));
  const heldValue = held.filter((p) => !p.issue);
  const stages = [
    ['pending', f('Sort purchases'), inventory.pending.length],
    ['held', f('My devices'), held.length],
    ['history', f('Archived devices'), history.length + inventory.returned.length],
  ] as const;
  return (
    <>
      <section className="fn-panel fn-device-head">
        <Head title={f('Device register')} sub={f('Device intro')} />
        <div className="fn-stats three">
          <Figure
            title={f('Device value')}
            value={heldValue.length ? fmt(heldValue.reduce((v, p) => v + (p.value ?? 0), 0)) : '—'}
            sub={join(heldValue.length + ' ' + f('Valued items'), held.length - heldValue.length + ' ' + f('Need a value'))}
          />
          <Figure title={f('Registered items')} value={String(held.length)} sub={f('One item per device')} />
          <Figure title={f('Purchase inbox')} value={String(inventory.pending.length)} sub={inventory.returned.length + ' ' + f('Fully refunded separately')} />
        </div>
      </section>
      <section className="fn-panel">
        <div className="fn-filters fn-stages">
          {stages.map(([key, name, count]) => (
            <button
              key={key}
              type="button"
              className={stage === key ? 'selected' : ''}
              aria-pressed={stage === key}
              onClick={() => {
                select(key);
                pickOwner('');
                filter('');
                search('');
              }}
            >
              {name} / {count}
            </button>
          ))}
        </div>
        <div className="fn-tools fn-device-search">
          <input
            className="fn-input"
            type="search"
            value={term}
            aria-label={f('Find a device')}
            placeholder={f('Find a device')}
            onChange={(e) => search(e.target.value)}
          />
          <Choice
            label={f('Device type')}
            value={category}
            on={filter}
            options={{ '': f('All device types'), ...Object.fromEntries(categoriesSeen.map((c) => [c, categoryName(c)])) }}
          />
          {stage === 'held' && (
            <Choice
              label={f('Used by')}
              value={owner}
              on={pickOwner}
              options={{
                '': f('Everyone'),
                ...Object.fromEntries(
                  held.map((p) => {
                    const name = p.asset?.owner || f('Unassigned');
                    return [name, name];
                  }),
                ),
              }}
            />
          )}
          {(term || category || owner) && (
            <button
              className="fn-link"
              type="button"
              onClick={() => {
                search('');
                filter('');
                pickOwner('');
              }}
            >
              {f('Reset')}
            </button>
          )}
        </div>
        {stage === 'pending' && (
          <>
            <small>{f('Choose a purchase')}</small>
            {categoriesSeen.map((c) => {
              const purchases = pending.filter((x) => x.category === c);
              return (
                purchases.length > 0 && (
                  <div key={c} className="fn-device-group">
                    <div className="fn-caption">
                      <b>{categoryName(c)}</b>
                      <span>
                        {purchases.length} {f('Occurrences')}
                      </span>
                    </div>
                    {purchases.map((p) => (
                      <PurchaseRow item={p} key={p.row.entry.id} />
                    ))}
                  </div>
                )
              );
            })}
            {!pending.length &&
              (inventory.pending.length ? (
                <Empty />
              ) : (
                <div className="fn-empty">
                  {f('No more pending purchases')}{' '}
                  {held.length > 0 && (
                    <button
                      type="button"
                      className="fn-link"
                      onClick={() => {
                        select('held');
                        filter('');
                        search('');
                      }}
                    >
                      {f('Open registered items')}
                    </button>
                  )}
                </div>
              ))}
          </>
        )}
        {stage === 'held' && (
          <>
            <div className="fn-filters">
              {(['owner', 'deviceCategory'] as const).map((k) => (
                <button type="button" key={k} aria-pressed={by === k} className={by === k ? 'selected' : ''} onClick={() => group(k)}>
                  {f(k === 'owner' ? 'Group by person' : 'Group by type')}
                </button>
              ))}
            </div>
            {[...items.entries()].map(([name, g]) => (
              <div className="fn-device-group" key={name}>
                <div className="fn-caption">
                  <b>
                    {by === 'owner' ? name || f('Unassigned') : categoryName(name)} / {g.items.length}
                  </b>
                  <span>
                    {g.valued} {f('Valued items')}　{g.valued ? fmt(g.value) : '—'}
                  </span>
                </div>
                {g.items.map((p) => (
                  <Row
                    key={p.asset!.id}
                    title={p.name}
                    sub={join(
                      p.asset?.owner || f('Unassigned'),
                      categoryName(p.asset?.deviceCategory),
                      p.asset?.acquiredOn,
                      p.asset?.costBasis != null && f('Cost') + ' ' + fmt(cents(p.asset.costBasis)),
                    )}
                    value={p.issue ? f('Enter a value') : fmt(p.value)}
                    aside={sourceLabel(p)}
                    action={() => open({ type: 'device', p })}
                  />
                ))}
              </div>
            ))}
            {!items.size && <Empty />}
          </>
        )}
        {stage === 'history' && (
          <>
            <small>{f('Archive hint')}</small>
            {archived.map((p) => (
              <Row
                key={p.asset!.id}
                title={p.name}
                sub={join(p.asset?.owner, categoryName(p.asset?.deviceCategory), p.asset?.acquiredOn)}
                value={p.issue === 'purchase-review' ? sourceLabel(p) : f(p.asset?.status === 'sold' ? 'Sold' : 'Excluded')}
                aside={f('Update')}
                action={() => open({ type: 'device', p })}
              />
            ))}
            {returned.map((p) => (
              <PurchaseRow key={p.row.entry.id} item={p} returned />
            ))}
            {!archived.length && !returned.length && <Empty />}
          </>
        )}
      </section>
    </>
  );
}
