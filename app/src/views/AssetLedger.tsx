import { Memberships } from './finance/Memberships.tsx';
import { Import } from './finance/Import.tsx';
import { Choice, financeRevision } from './finance/Forms.tsx';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { onRoute, go } from '../router.ts';
import type { AppState, LedgerEntry, Asset, CashPlan } from '../../../shared/types.ts';
import { money } from '../../../shared/format.ts';
import { movements, byTime } from '../../../shared/cash-flow.ts';
import { portfolio } from '../../../shared/valuation.ts';
import { deviceInventory } from '../../../shared/devices.ts';
import { reviewDevices } from '../../../shared/device-review.ts';
import { outlook } from '../../../shared/outlook.ts';
import { Toolbar } from '../components/ui.tsx';
import { dismissToast } from '../toast.ts';
import { api, write, toast } from '../store.ts';
import { Finance, type FinanceBook, type Focus, groups, join } from './finance/context.tsx';
import { f, navTitle } from './finance/words.ts';
import { Dashboard, Report } from './finance/Dashboard.tsx';
import { Holdings, AssetEditor } from './finance/Holdings.tsx';
import { DeviceEditor } from './finance/DeviceEditor.tsx';
import { SetEditor } from './finance/DeviceSets.tsx';
import { AccountEditor } from './finance/Accounts.tsx';
import { SalaryEditor } from './finance/CashPressure.tsx';
import { OptionEditor, WithdrawEditor } from './finance/Investments.tsx';
import './finance/pressure.css';
import { StartHere } from './finance/StartHere.tsx';
import { Plans, ForecastCalendar, PlanEditor } from './finance/Plans.tsx';
import { Timeline, EntryEditor, ActivitySheet } from './finance/Timeline.tsx';
import './finance/finance.css';
import './finance/review.css';

function pref(key: string) {
  try {
    return localStorage.getItem('finance.' + key);
  } catch {
    return null;
  }
}
function remember(key: string, v: string) {
  try {
    localStorage.setItem('finance.' + key, v);
  } catch {
    /* private mode */
  }
}
export function AssetLedger({ state, today: day, route }: { state: AppState; today: string; route: string }) {
  const search = useSyncExternalStore(onRoute, () => location.search);
  const rawGroup = new URLSearchParams(search).get('group') ?? '';
  const group = route === 'asset-ledger' && (rawGroup === 'devices' || Object.hasOwn(groups, rawGroup)) ? rawGroup : '';
  const view = new URLSearchParams(search).get('view');
  const memberships = route === 'plans' && view === 'memberships';
  const flowOnly = route === 'overview' && (view === 'flow' || (!view && pref('home') === 'flow'));
  const [privacy, setPrivacy] = useState(() => pref('privacy') || 'show');
  const hideAssets = privacy === 'assets' || privacy === 'all';
  const masked = privacy === 'all' || (route === 'asset-ledger' && hideAssets);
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
    () => outlook(rows, state.cashPlans ?? [], state.subscriptions, currency, day, state.membershipReviews),
    [rows, state.cashPlans, state.subscriptions, currency, day, state.membershipReviews],
  );
  const savedToast = useRef<string | number | undefined>(undefined);
  const open = (item: Focus) => {
    if (savedToast.current != null) {
      dismissToast(savedToast.current);
      savedToast.current = undefined;
    }
    setStack((prev) => [...prev, item]);
  };
  const close = () => setStack((prev) => prev.slice(0, -1));
  const save: FinanceBook['save'] = async (body, expectedRev) => {
    type Snapshot = {
      assets: Asset[];
      entries: LedgerEntry[];
      plans: CashPlan[];
      membershipReviews: AppState['membershipReviews'];
      salaryProfile?: AppState['salaryProfile'];
      rev: number;
    };
    await write(
      (s) => s,
      async () => {
        const submit = (rev?: number) => api<Snapshot>('/api/asset-ledger', { method: 'POST', body: JSON.stringify({ ...body, expectedRev: rev }) });
        try {
          return await submit(expectedRev);
        } catch (error) {
          // A background FX update can land after the editor's last render. Retry once,
          // only with an identical finance snapshot and the newer server revision.
          if ((error as { status?: number })?.status !== 409 || expectedRev == null || expectedRev !== state.rev) throw error;
          const current = await api<AppState>('/api/state', { cache: 'no-store' });
          if (
            current.rev == null ||
            current.rev <= expectedRev ||
            current.settings.timezone !== state.settings.timezone ||
            current.settings.baseCurrency !== state.settings.baseCurrency ||
            financeRevision(state, current) !== current.rev
          )
            throw error;
          return submit(current.rev);
        }
      },
      (s, v) => ({
        ...s,
        assets: v.assets,
        ledgerEntries: v.entries,
        cashPlans: v.plans,
        membershipReviews: v.membershipReviews,
        salaryProfile: v.salaryProfile,
        rev: v.rev,
      }),
    );
    const device = body.assets?.find((a) => a.kind === 'digital');
    const target = body.entries?.[0]?.assetId;
    const added = target && body.entries?.some((e) => e.assetId === target && entries.find((x) => x.id === e.id)?.assetId !== target);
    const merged = body.review && target && added && assets.find((a) => a.id === target && a.kind === 'digital');
    savedToast.current = toast(
      stack.at(-1)?.type === 'set'
        ? f('Set saved')
        : device
          ? join(
              f('Device saved'),
              device.name,
              device.owner,
              f(device.excluded || device.status === 'sold' || device.status === 'closed' ? 'Archived devices' : 'My devices'),
            )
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
    masked,
    hideAssets,
    switchCurrency: setCurrency,
    assetFmt: (n) => (n == null ? '—' : hideAssets ? '****' : money(n / 100, currency)),
    fmt: (n) => (n == null ? '—' : masked ? '****' : money(n / 100, currency)),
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
    memberships
      ? 'Add missing service'
      : group === 'devices'
        ? 'New device'
        : route === 'asset-ledger'
          ? 'Add asset or debt'
          : route === 'plans' || route === 'calendar'
            ? 'Add plan'
            : 'New entry',
  );
  useEffect(() => {
    const onAdd = () => {
      if (!stack.length) add();
    };
    window.addEventListener('finance:add', onAdd);
    return () => window.removeEventListener('finance:add', onAdd);
  }, [route, group, stack.length]);
  useEffect(() => setStack([]), [route, group, currency]);
  const targetPlan = route === 'plans' ? new URLSearchParams(search).get('plan') : null;
  const openedPlan = useRef<string | null>(null);
  useEffect(() => {
    if (!targetPlan) {
      openedPlan.current = null;
      return;
    }
    if (openedPlan.current === targetPlan) return;
    const item = budget.series.find((s) => s.id === targetPlan);
    if (item) {
      openedPlan.current = targetPlan;
      setStack([{ type: 'series', s: item }]);
    }
  }, [targetPlan, budget]);
  return (
    <Finance.Provider value={book}>
      <Toolbar
        title={memberships ? f('Review memberships') : navTitle(route, route)}
        sub={memberships ? f('Across books') : join(latest && f('Latest ledger date') + ' ' + latest, rows.length + ' ' + f('Records'))}
        onAdd={add}
        addLabel={label}
      >
        {(route === 'overview' || route === 'timeline') && (
          <button className="btn" type="button" onClick={() => setImport(true)}>
            {f('Import QianJi Excel')}
          </button>
        )}
        {!memberships && currencies.length === 1 && <Choice label={f('Currency')} value={currency} on={setCurrency} options={currencies} />}
        <button className="btn primary" type="button" onClick={add}>
          ＋ {label}
        </button>
      </Toolbar>
      <div className="page fn-page fade-in" key={route + currency}>
        <div className="fn-view-line">
          {route === 'overview' && (
            <div className="fn-filters">
              {['all', 'flow'].map((v) => (
                <button
                  type="button"
                  key={v}
                  className={flowOnly === (v === 'flow') ? 'selected' : ''}
                  aria-pressed={flowOnly === (v === 'flow')}
                  onClick={() => {
                    remember('home', v);
                    go('overview?view=' + v);
                  }}
                >
                  {f(v === 'flow' ? 'Cash flow only' : 'Full overview')}
                </button>
              ))}
            </div>
          )}
          <Choice
            label={f('Visible amounts')}
            value={privacy}
            search={false}
            options={{ show: f('Show amounts'), assets: f('Mask holdings'), all: f('Mask all amounts') }}
            on={(v) => {
              setPrivacy(v);
              remember('privacy', v);
            }}
          />
        </div>
        {hideAssets && <small>{f('Mask limits')}</small>}
        {!memberships && currencies.length > 1 && (
          <div className="fn-currencies">
            <span>{f('Currencies are shown separately')}</span>
            {currencies.map((c) => (
              <button type="button" key={c} aria-pressed={currency === c} onClick={() => setCurrency(c)}>
                {c} / {(state.ledgerEntries ?? []).filter((e) => e.currency === c).length}
              </button>
            ))}
          </div>
        )}
        {route === 'overview' && !flowOnly && <StartHere onImport={() => setImport(true)} />}
        {route === 'asset-ledger' ? (
          <Holdings filter={group} purchaseDate={new URLSearchParams(search).get('on') ?? ''} deviceView={new URLSearchParams(search).get('view') ?? ''} />
        ) : route === 'plans' ? (
          memberships ? (
            <Memberships key={search} missing={new URLSearchParams(search).get('filter') === 'missing'} />
          ) : (
            <Plans />
          )
        ) : route === 'timeline' ? (
          <Timeline />
        ) : route === 'calendar' ? (
          <ForecastCalendar />
        ) : route === 'report' ? (
          <Report />
        ) : (
          <Dashboard flowOnly={flowOnly} />
        )}
      </div>
      {importing && <Import close={() => setImport(false)} />}
      {stack.map((item, i) =>
        item.type === 'salary' ? (
          <SalaryEditor key={i} close={close} />
        ) : item.type === 'withdraw' ? (
          <WithdrawEditor p={item.p} key={i} close={close} />
        ) : item.type === 'option' ? (
          <OptionEditor p={item.p} key={i} close={close} />
        ) : item.type === 'set' ? (
          <SetEditor key={i} host={item.host} close={close} />
        ) : item.type === 'device' ? (
          <DeviceEditor key={i} p={item.p} purchase={item.purchase} payment={item.payment} close={close} />
        ) : item.type === 'holding' ? (
          item.p?.asset?.optionPrice != null ? (
            <OptionEditor key={i} p={item.p} close={close} />
          ) : item.p?.account ? (
            <AccountEditor key={i} p={item.p} close={close} />
          ) : item.p?.asset?.kind === 'digital' ? (
            <DeviceEditor key={i} p={item.p} close={close} />
          ) : (
            <AssetEditor key={i} p={item.p} kind={item.kind} close={close} />
          )
        ) : item.type === 'series' ? (
          <PlanEditor key={i} series={item.s} close={close} membershipMode={memberships && !item.s} />
        ) : item.type === 'activity' ? (
          <ActivitySheet key={i} item={item} close={close} />
        ) : (
          <EntryEditor key={i} row={item.row} close={close} />
        ),
      )}
    </Finance.Provider>
  );
}
