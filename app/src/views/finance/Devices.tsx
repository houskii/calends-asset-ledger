import { go } from '../../router.ts';
import { useState } from 'react';
import { cents } from '../../../../shared/cash-flow.ts';
import { deviceBreakdown, type DevicePurchase } from '../../../../shared/devices.ts';
import { Choice } from './Forms.tsx';
import { StateTag, stateName } from './DeviceStates.tsx';
import { DeviceSets } from './DeviceSets.tsx';
import { deviceStatus, groupedDevices } from '../../../../shared/device-life.ts';
import { valuation } from '../../../../shared/valuation.ts';
import { categories, categoryName, purchaseName, cardId } from './DeviceChoices.tsx';
import { DeviceReview, type ReviewTarget } from './DeviceReview.tsx';
import { DeviceSales } from './DeviceSales.tsx';
import { useBook, Head, Row, join, Empty, Figure } from './context.tsx';
import { f } from './words.ts';
import { sourceLabel } from './Accounts.tsx';

export function DeviceLink() {
  const { review, port, fmt } = useBook();
  const total = deviceBreakdown(port.positions, 'owner');
  const active = [...total.values()];
  const held = active.reduce((a, b) => a + b.items.length, 0);
  const quoted = active.some((x) => x.valued);
  return (
    <Row
      title={f('Manage devices')}
      sub={join(held + ' ' + f('Registered items'), review.cards.length + ' ' + f('Purchases to sort'))}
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

export function Devices({ purchaseDate, deviceView = '' }: { purchaseDate?: string; deviceView?: string }) {
  const { port, inventory, fmt, open, review, rows, day } = useBook();
  const all = port.positions.filter((p) => p.asset?.kind === 'digital');
  const held = all.filter((p) => p.issue !== 'excluded' && p.issue !== 'purchase-review');
  const history = all.filter((p) => !held.includes(p));
  const sets = groupedDevices(held, inventory.assigned);
  const [life, statusFilter] = useState(deviceView === 'idle' ? 'idle' : '');
  const [stage, select] = useState(
    deviceView === 'idle'
      ? 'held'
      : ['sets', 'held', 'history', 'pending', 'sales'].includes(deviceView)
        ? deviceView
        : inventory.pending.length
          ? 'pending'
          : held.length
            ? 'held'
            : history.length || inventory.returned.length
              ? 'history'
              : 'pending',
  );
  const [target, move] = useState<ReviewTarget>(() => {
    const found = purchaseDate && [...review.cards, ...review.unidentified].find((c) => c.parts.some((p) => p.row.entry.date === purchaseDate));
    return { id: found ? cardId(found) : '' };
  });
  const [unknown, showUnknown] = useState(false);
  // A new description may promote an unnamed row or make it a component of another card.
  const found = target.id ? [...review.cards, ...review.unidentified].find((c) => c.parts.some((p) => p.row.entry.id === target.id)) : undefined;
  const optional = found ? !!found.unidentified : unknown && review.unidentified.length > 0;
  const queue = optional ? review.unidentified : review.cards;
  const current = found ?? queue[0];
  const [by, group] = useState<'owner' | 'deviceCategory'>('owner');
  const [category, filter] = useState('');
  const [term, search] = useState('');
  const [owner, pickOwner] = useState('');
  const match = (...parts: (string | undefined)[]) => parts.join(' ').toLowerCase().includes(term.trim().toLowerCase());
  const annotation = (id: string) => {
    const purchases = inventory.assigned.get(id);
    const note = purchases?.length === 1 ? purchases[0].row.entry.deviceNote : undefined;
    return note && note !== purchases?.[0].row.entry.deviceModel ? note : undefined;
  };
  const shown = all.filter(
    (p) =>
      (!life || deviceStatus(p.asset!) === life) &&
      (!category || (p.asset?.deviceCategory ?? 'other') === category) &&
      (!owner || (p.asset?.owner || f('Unassigned')) === owner) &&
      match(
        p.name,
        p.asset?.owner,
        p.asset?.note,
        annotation(p.asset!.id),
        stateName(deviceStatus(p.asset!)),
        p.asset?.acquiredOn,
        categoryName(p.asset?.deviceCategory),
      ),
  );
  const items = deviceBreakdown(shown, by);
  const returned = inventory.returned.filter(
    (x) => (!category || x.category === category) && match(purchaseName(x), categoryName(x.category), x.row.entry.date),
  );
  const archived = shown.filter((p) => history.includes(p));
  const categoriesSeen = [
    ...new Set([...inventory.pending, ...inventory.returned].map((p) => p.category).concat(all.map((p) => p.asset?.deviceCategory ?? 'other'))),
  ].sort((a, b) => Object.keys(categories).indexOf(a) - Object.keys(categories).indexOf(b));
  const heldValue = held.filter((p) => !p.issue);
  const stages = [
    ['pending', f('Sort purchases'), review.cards.length],
    ['held', f('My devices'), held.length],
    ['sets', f('Device sets'), sets.length],
    ['history', f('Archived devices'), history.length + inventory.returned.length],
    ['sales', f('Secondhand proceeds'), review.sales.length],
  ] as const;
  return (
    <>
      {stage === 'held' && (
        <section className="fn-panel fn-device-head">
          <Head title={f('Device register')} sub={f('Device intro')} />
          <div className="fn-stats three">
            <Figure
              title={f('Device value')}
              value={heldValue.length ? fmt(heldValue.reduce((v, p) => v + (p.value ?? 0), 0)) : '—'}
              sub={join(heldValue.length + ' ' + f('Valued items'), held.length - heldValue.length + ' ' + f('Need a value'))}
            />
            <Figure title={f('Registered items')} value={String(held.length)} sub={f('One item per device')} />
            <Figure title={f('Purchase inbox')} value={String(review.cards.length)} sub={inventory.returned.length + ' ' + f('Fully refunded separately')} />
          </div>
        </section>
      )}
      <section className="fn-panel fn-device-panel">
        <div className="fn-filters fn-stages">
          {stages.map(([key, name, count]) => (
            <button
              key={key}
              type="button"
              className={stage === key ? 'selected' : ''}
              aria-pressed={stage === key}
              onClick={() => {
                if (key !== stage) move({ id: '' });
                select(key);
                statusFilter('');
                pickOwner('');
                filter('');
                search('');
              }}
            >
              {name} / {count}
            </button>
          ))}
        </div>
        {(stage === 'history' || stage === 'held') && (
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
            <Choice
              label={f('Status filter')}
              value={life}
              search={false}
              options={{
                '': f('All device states'),
                ...Object.fromEntries([...new Set((stage === 'held' ? held : history).map((p) => deviceStatus(p.asset!)))].map((k) => [k, stateName(k)])),
              }}
              on={statusFilter}
            />
            {(term || category || owner || life) && (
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
        )}
        {stage === 'sets' && <DeviceSets />}
        {stage === 'pending' &&
          (current ? (
            <DeviceReview
              card={current}
              key={JSON.stringify([cardId(current), target.payment?.entry.id, current.anchor.row.entry.deviceNote, current.anchor.row.entry.deviceModel])}
              draft={cardId(current) === target.id ? target.draft : undefined}
              receipt={cardId(current) === target.id ? target.payment : undefined}
              move={move}
            />
          ) : (
            <div className="fn-empty">
              {f('No more pending purchases')}{' '}
              <button type="button" className="fn-link" onClick={() => select('held')}>
                {f('Open registered items')}
              </button>
            </div>
          ))}
        {stage === 'pending' && review.unidentified.length > 0 && (
          <div className="fn-other-queue">
            <button
              type="button"
              className="fn-link"
              onClick={() => {
                showUnknown(!optional);
                move({ id: '' });
              }}
            >
              {optional ? f('Back to devices') : join(f('Review unnamed purchases'), String(review.unidentified.length))}
            </button>
            {!optional && <small>{f('Unidentified note')}</small>}
          </div>
        )}
        {stage === 'sales' && (
          <DeviceSales
            assign={(choice) => {
              showUnknown(review.unidentified.some((c) => cardId(c) === choice.id));
              move(choice);
              select('pending');
            }}
          />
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
                    title={join(p.name, annotation(p.asset!.id) !== p.name && annotation(p.asset!.id))}
                    sub={join(
                      p.asset?.deviceHostId && all.find((other) => other.asset?.id === p.asset?.deviceHostId)?.name,
                      p.asset?.owner || f('Unassigned'),
                      categoryName(p.asset?.deviceCategory),
                      p.asset?.acquiredOn ?? p.asset?.acquiredMonth,
                      p.asset?.costBasis != null && f('Cost') + ' ' + fmt(cents(p.asset.costBasis)),
                    )}
                    value={p.issue ? f('Enter a value') : fmt(p.value)}
                    aside={<StateTag asset={p.asset!} />}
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
            {archived.map((p) => {
              const stats = valuation(p.asset!, day, rows);
              const sold = p.asset?.status === 'sold';
              return (
                <Row
                  key={p.asset!.id}
                  title={p.name}
                  sub={join(
                    p.asset?.owner,
                    categoryName(p.asset?.deviceCategory),
                    p.asset?.acquiredOn,
                    stats.basis != null && join(f('Cost'), fmt(stats.basis)),
                  )}
                  value={p.issue === 'purchase-review' ? sourceLabel(p) : sold ? join(f('Sold'), fmt(stats.proceeds)) : stateName(deviceStatus(p.asset!))}
                  aside={sold && stats.profit != null ? join(f('Profit or loss'), fmt(stats.profit)) : f('Update')}
                  action={() => open({ type: 'device', p })}
                />
              );
            })}
            {!life && returned.map((p) => <PurchaseRow key={p.row.entry.id} item={p} returned />)}
            {!archived.length && (life || !returned.length) && <Empty />}
          </>
        )}
      </section>
    </>
  );
}
