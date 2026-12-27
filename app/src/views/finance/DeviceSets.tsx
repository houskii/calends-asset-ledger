import { useState } from 'react';
import type { Asset } from '../../../../shared/asset-ledger.ts';
import { cents } from '../../../../shared/cash-flow.ts';
import { compatiblePart, groupedDevices, liveDevice, setComponents, setSummary } from '../../../../shared/device-life.ts';
import type { Position } from '../../../../shared/valuation.ts';
import { Choice, Editor } from './Forms.tsx';
import { useBook, join, Head, Row, Figure, Empty } from './context.tsx';
import { categoryName, purchaseName } from './DeviceChoices.tsx';
import { StateTag } from './DeviceStates.tsx';
import { f } from './words.ts';

export function deviceLine(a: Asset, source?: string) {
  return join(a.name, source && source !== a.name && source, a.acquiredOn ?? a.acquiredMonth, a.owner);
}
function Summary({ items }: { items: Position[] }) {
  const { fmt } = useBook();
  const s = setSummary(items);
  return (
    <div className="fn-stats">
      <Figure title={f(s.withCost === s.count ? 'Set cost' : 'Known set cost')} value={fmt(s.cost)} sub={s.withCost + ' / ' + s.count + ' ' + f('With cost')} />
      <Figure title={f('Priced components')} value={fmt(s.value)} sub={s.priced + ' / ' + s.count + ' ' + f('Valued items')} />
      {!!s.drives && <Figure title={f('Raw capacity')} value={s.capacity + ' TB'} sub={s.drives + ' ' + f('Drive units')} />}
    </div>
  );
}
export function DeviceSets() {
  const { fmt, open, port, inventory } = useBook();
  const sets = groupedDevices(port.positions, inventory.assigned);
  return (
    <div className="fn-sets">
      <Head title={f('Device sets')} sub={f('Set guide')}>
        <button type="button" className="btn primary" onClick={() => open({ type: 'set' })}>
          {f('New set')}
        </button>
      </Head>
      {sets.map(({ host, parts, originals }) => {
        const a = host.asset!;
        const list = [host, ...parts];
        return (
          <section key={a.id} className="fn-inset fn-set">
            <Head title={join(categoryName(a.deviceCategory), a.name)} sub={join(a.owner, a.acquiredOn || a.acquiredMonth)}>
              <button className="fn-link" type="button" onClick={() => open({ type: 'set', host: a.id })}>
                {f('Edit components')}
              </button>
            </Head>
            <Summary items={list} />
            {list.map((p) => {
              const item = p.asset!;
              const linked = inventory.assigned.get(item.id) ?? [];
              const detail = linked.length === 1 ? linked[0].row.entry.deviceNote : undefined;
              return (
                <Row
                  key={item.id}
                  title={join(item.name, detail && detail !== item.name && detail)}
                  sub={join(
                    p === host ? f('Host') : f('Component'),
                    item.owner,
                    item.acquiredOn || item.acquiredMonth,
                    item.driveTB && item.driveTB + ' TB × ' + (item.quantity || 1),
                  )}
                  value={item.costBasis != null ? fmt(cents(item.costBasis)) : f('Unknown cost')}
                  aside={<StateTag asset={item} />}
                  action={() => open({ type: 'device', p })}
                />
              );
            })}
            {originals.length > 1 && (
              <details className="fn-detail">
                <summary>{join(f('Already in host cost'), String(originals.length))}</summary>
                {originals.map((x) => (
                  <Row
                    key={x.row.entry.id}
                    title={purchaseName(x)}
                    sub={x.row.entry.date}
                    value={fmt(x.basis)}
                    action={() => open({ type: 'entry', row: x.row })}
                  />
                ))}
              </details>
            )}
          </section>
        );
      })}
      {!sets.length && <Empty />}
    </div>
  );
}
export function SetEditor({ host, close }: { host?: string; close: () => void }) {
  const { port, state, inventory, fmt } = useBook();
  const list = port.positions.filter((p) => liveDevice(p.asset) && p.issue !== 'excluded' && p.issue !== 'purchase-review');
  const [id, setId] = useState(host ?? '');
  const hosts = new Set((state.assets ?? []).flatMap((a) => (a.deviceHostId ? [a.deviceHostId] : [])));
  const primary = list.find((p) => p.asset!.id === id);
  const [picked, pick] = useState<string[]>(() => (state.assets ?? []).filter((a) => !!host && a.deviceHostId === host).map((a) => a.id));
  const available = list.filter((p) => {
    const a = p.asset!;
    return a.id !== id && (!a.deviceHostId || a.deviceHostId === id) && !hosts.has(a.id);
  });
  const selected = available.filter((p) => picked.includes(p.asset!.id));
  const offer = primary ? available.filter((p) => p.asset!.deviceHostId === id || compatiblePart(primary.asset!, p.asset!)) : [];
  const details = (a: Asset) => {
    const src = inventory.assigned.get(a.id);
    return deviceLine(a, src?.length === 1 ? src[0].row.entry.deviceNote : undefined);
  };
  const option = (p: Position) => {
    const a = p.asset!;
    return (
      <label className="fn-component-line" key={a.id}>
        <input
          type="checkbox"
          checked={picked.includes(a.id)}
          onChange={(e) => pick(e.target.checked ? [...picked, a.id] : picked.filter((k) => k !== a.id))}
        />
        <span>{details(a)}</span>
        <b>{a.costBasis == null ? '—' : fmt(cents(a.costBasis))}</b>
      </label>
    );
  };
  return (
    <Editor
      title={f(host ? 'Edit components' : 'New set')}
      close={close}
      submitLabel={host && !picked.length && hosts.has(host) ? 'Split set' : 'Save set'}
      body={() => {
        if (!primary || (!host && !picked.length)) throw new Error(f('Pick components'));
        const assets = setComponents(state.assets ?? [], id, picked);
        if (!assets.length) throw new Error(f('Nothing changed'));
        return { review: true, assets };
      }}
    >
      <small>{f('Set guide')}</small>
      {host && primary ? (
        <b>{details(primary.asset!)}</b>
      ) : (
        <Choice
          label={f('Pick host')}
          search={false}
          value={id}
          options={{
            '': f('Pick host'),
            ...Object.fromEntries(list.filter((p) => !p.asset!.deviceHostId && !hosts.has(p.asset!.id)).map((p) => [p.asset!.id, details(p.asset!)])),
          }}
          on={(v) => {
            setId(v);
            pick([]);
          }}
        />
      )}
      {primary && (
        <>
          <Summary items={[primary, ...selected]} />
          <b>{f('Select components')}</b>
          {offer.map(option)}
          {available.length > offer.length && (
            <details className="fn-detail" open={!offer.length}>
              <summary>{f('Other individual devices')}</summary>
              {available.filter((p) => !offer.includes(p)).map(option)}
            </details>
          )}
          {host && hosts.has(host) && (
            <button type="button" className="fn-link" onClick={() => pick([])}>
              {f('Detach all')}
            </button>
          )}
          <small>{f('Set split help')}</small>
        </>
      )}
    </Editor>
  );
}
