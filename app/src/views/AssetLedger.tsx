import { Import } from './finance/Import.tsx';
import { Choice } from './finance/Forms.tsx';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { onRoute } from '../router.ts';
import type { AppState, LedgerEntry, Asset, CashPlan } from '../../../shared/types.ts';
import { money } from '../../../shared/format.ts';
import { movements, byTime } from '../../../shared/cash-flow.ts';
import { portfolio } from '../../../shared/valuation.ts';
import { deviceInventory } from '../../../shared/devices.ts';
import { reviewDevices } from '../../../shared/device-review.ts';
import { outlook } from '../../../shared/outlook.ts';
import { Toolbar } from '../components/ui.tsx';
import { api, write, toast } from '../store.ts';
import { Finance, type FinanceBook, type Focus, groups, join } from './finance/context.tsx';
import { f, navTitle } from './finance/words.ts';
import { Dashboard, Report } from './finance/Dashboard.tsx';
import { Holdings, AssetEditor } from './finance/Holdings.tsx';
import { DeviceEditor } from './finance/DeviceEditor.tsx';
import { AccountEditor } from './finance/Accounts.tsx';
import { StartHere } from './finance/StartHere.tsx';
import { Plans, ForecastCalendar, PlanEditor } from './finance/Plans.tsx';
import { Timeline, EntryEditor, ActivitySheet } from './finance/Timeline.tsx';
import './finance/finance.css';
import './finance/review.css';

export function AssetLedger({ state, today: day, route }: { state: AppState; today: string; route: string }) {
  const search = useSyncExternalStore(onRoute, () => location.search);
  const rawGroup = new URLSearchParams(search).get('group') ?? '';
  const group = route === 'asset-ledger' && (rawGroup === 'devices' || Object.hasOwn(groups, rawGroup)) ? rawGroup : '';
  const [importing, setImport] = useState(false);
  const [currency, setCurrency] = useState(state.settings.baseCurrency);
  const [stack, setStack] = useState<Focus[]>([]);
  const entries = state.ledgerEntries ?? [];
  const assets = state.assets ?? [];
  const currencies = useMemo(
    () =>
      Array.from(
        new Set([
          state.settings.baseCurrency,
          ...entries.map((x) => x.currency),
          ...assets.map((x) => x.currency),
          ...(state.cashPlans ?? []).map((p) => p.currency),
          ...state.subscriptions.map((s) => s.currency),
        ]),
      ),
    [state.settings.baseCurrency, entries, assets, state.subscriptions, state.cashPlans],
  );
  const rows = useMemo(
    () => movements(entries.filter((x) => x.currency === currency && x.date <= day)).sort((a, b) => byTime(b.entry, a.entry)),
    [entries, currency, day],
  );
  const port = useMemo(() => portfolio(entries, assets, currency, day), [entries, assets, currency, day]);
  const inventory = useMemo(() => deviceInventory(rows, assets), [rows, assets]);
  const review = useMemo(() => reviewDevices(rows, inventory), [rows, inventory]);
  const budget = useMemo(
    () => outlook(rows, state.cashPlans ?? [], state.subscriptions, currency, day),
    [rows, state.cashPlans, state.subscriptions, currency, day],
  );
  const open = (item: Focus) => setStack((prev) => [...prev, item]);
  const close = () => setStack((prev) => prev.slice(0, -1));
  const save: FinanceBook['save'] = async (body, expectedRev) => {
    type Snapshot = { assets: Asset[]; entries: LedgerEntry[]; plans: CashPlan[]; rev: number };
    await write(
      (s) => s,
      () => api<Snapshot>('/api/asset-ledger', { method: 'POST', body: JSON.stringify({ ...body, expectedRev }) }),
      (s, v) => ({ ...s, assets: v.assets, ledgerEntries: v.entries, cashPlans: v.plans, rev: v.rev }),
    );
    const device = body.assets?.find((a) => a.kind === 'digital');
    const target = body.entries?.[0]?.assetId;
    const added = target && body.entries?.some((e) => e.assetId === target && entries.find((x) => x.id === e.id)?.assetId !== target);
    const merged = body.review && target && added && assets.find((a) => a.id === target && a.kind === 'digital');
    toast(
      device
        ? join(f('Device saved'), device.name, device.owner, f(device.excluded || device.status === 'sold' ? 'Archived devices' : 'My devices'))
        : merged
          ? join(f('Merged into'), merged.name, merged.owner)
          : f('Saved'),
    );
    setStack([]);
  };
  const latest = rows[0]?.entry.date;
  const book: FinanceBook = {
    state,
    day,
    currency,
    latest,
    rows,
    port,
    budget,
    inventory,
    review,
    open,
    save,
    fmt: (n) => (n == null ? '—' : money(n / 100, currency)),
  };
  const add = () =>
    open(
      group === 'devices'
        ? { type: 'device' }
        : route === 'asset-ledger'
          ? { type: 'holding', kind: group === 'fixed' ? 'other' : ((group || undefined) as Asset['kind'] | undefined) }
          : route === 'plans' || route === 'calendar'
            ? { type: 'series' }
            : { type: 'entry' },
    );
  const label = f(
    group === 'devices' ? 'New device' : route === 'asset-ledger' ? 'Add asset or debt' : route === 'plans' || route === 'calendar' ? 'Add plan' : 'New entry',
  );
  useEffect(() => {
    const onAdd = () => {
      if (!stack.length) add();
    };
    window.addEventListener('finance:add', onAdd);
    return () => window.removeEventListener('finance:add', onAdd);
  }, [route, group, stack.length]);
  useEffect(() => setStack([]), [route, group, currency]);
  return (
    <Finance.Provider value={book}>
      <Toolbar
        title={navTitle(route, route)}
        sub={join(latest && f('Latest ledger date') + ' ' + latest, rows.length + ' ' + f('Records'))}
        onAdd={add}
        addLabel={label}
      >
        {(route === 'overview' || route === 'timeline') && (
          <button className="btn" type="button" onClick={() => setImport(true)}>
            {f('Import QianJi Excel')}
          </button>
        )}
        {currencies.length === 1 && <Choice label={f('Currency')} value={currency} on={setCurrency} options={currencies} />}
        <button className="btn primary" type="button" onClick={add}>
          ＋ {label}
        </button>
      </Toolbar>
      <div className="page fn-page fade-in" key={route + currency}>
        {currencies.length > 1 && (
          <div className="fn-currencies">
            <span>{f('Currencies are shown separately')}</span>
            {currencies.map((c) => (
              <button type="button" key={c} aria-pressed={currency === c} onClick={() => setCurrency(c)}>
                {c} / {(state.ledgerEntries ?? []).filter((e) => e.currency === c).length}
              </button>
            ))}
          </div>
        )}
        {route === 'overview' && <StartHere onImport={() => setImport(true)} />}
        {route === 'asset-ledger' ? (
          <Holdings filter={group} purchaseDate={new URLSearchParams(search).get('on') ?? ''} />
        ) : route === 'plans' ? (
          <Plans />
        ) : route === 'timeline' ? (
          <Timeline />
        ) : route === 'calendar' ? (
          <ForecastCalendar />
        ) : route === 'report' ? (
          <Report />
        ) : (
          <Dashboard />
        )}
      </div>
      {importing && <Import close={() => setImport(false)} />}
      {stack.map((item, i) =>
        item.type === 'device' ? (
          <DeviceEditor key={i} p={item.p} purchase={item.purchase} payment={item.payment} close={close} />
        ) : item.type === 'holding' ? (
          item.p?.account ? (
            <AccountEditor key={i} p={item.p} close={close} />
          ) : item.p?.asset?.kind === 'digital' ? (
            <DeviceEditor key={i} p={item.p} close={close} />
          ) : (
            <AssetEditor key={i} p={item.p} kind={item.kind} close={close} />
          )
        ) : item.type === 'series' ? (
          <PlanEditor key={i} series={item.s} close={close} />
        ) : item.type === 'activity' ? (
          <ActivitySheet key={i} item={item} close={close} />
        ) : (
          <EntryEditor key={i} row={item.row} close={close} />
        ),
      )}
    </Finance.Provider>
  );
}
