import { membershipInbox, normalizeService } from '../../../../shared/membership-review.ts';
import { money } from '../../../../shared/format.ts';
import { ReviewMembershipsLink, serviceNames } from './Memberships.tsx';
import { useState } from 'react';
import { addDays, addMonths, parseDay, uid } from '../../../../shared/billing.ts';
import { planEstimate, reserveAnchor, reserveInterval, shiftMonth, upcomingMonth } from '../../../../shared/plan-cycles.ts';
import { commonIntervals, cycleLabel } from './CycleLabel.ts';
import { cashTotals } from '../../../../shared/cash-flow.ts';
import type { CashPlan } from '../../../../shared/asset-ledger.ts';
import type { Series } from '../../../../shared/outlook.ts';
import { href } from '../../router.ts';
import { Icon } from '../../components/icons.tsx';
import { Sheet } from '../../components/overlays.tsx';
import { Activity, Chip, Empty, Figure, Head, Row, join, seriesLabels, statuses, useBook } from './context.tsx';
import { Editor, Field, Choice, translated } from './Forms.tsx';
import { f } from './words.ts';

function SeriesRow({ s }: { s: Series }) {
  const { fmt, open } = useBook();
  const pastOnly = !s.annual && !s.recentCount && s.last;
  return (
    <Row
      title={s.name}
      sub={join(
        s.plan && s.state !== 'paused'
          ? join(cycleLabel(s.interval), fmt(s.amount))
          : s.hint
            ? join(f('Suggested interval'), cycleLabel(s.hint.interval))
            : s.gap
              ? f('Typical gap') + ' ' + s.gap + ' ' + f('Days')
              : undefined,
        s.rows.length ? s.rows.length + ' ' + f('Occurrences') : undefined,
        s.last?.date,
      )}
      lead={<Chip tone={s.state === 'scheduled' ? 'ok' : s.state === 'review' ? 'warn' : ''}>{f(statuses[s.state])}</Chip>}
      value={s.annual ? fmt(s.annual) : pastOnly ? fmt(Math.round(pastOnly.amount * 100)) : s.rows.length ? fmt(s.recent) : '—'}
      aside={s.annual ? join(f('Next twelve months'), s.next ?? s.nextReserve) : pastOnly ? f('Last payment') : f('Past 12 months')}
      action={() => open({ type: 'series', s })}
    />
  );
}
export function Plans() {
  const { budget, fmt } = useBook();
  const [filter, choose] = useState('');
  const [state, select] = useState('');
  const [term, search] = useState('');
  const q = term.trim().toLowerCase();
  const shown = budget.series.filter(
    (s) =>
      (!filter || s.group === filter) &&
      (!state || (state === 'active' ? s.annual > 0 : state === 'hint' ? !!s.hint : s.state === state)) &&
      (!q ||
        [
          s.name,
          s.evidence,
          String(s.amount / 100),
          ...s.rows.map((m) => join(m.entry.category, m.entry.subcategory, m.entry.note, m.entry.amount, m.entry.date)),
        ].some((v) => v.toLowerCase().includes(q))),
  );
  const suggestions = budget.series.filter((s) => s.hint).length;
  return (
    <>
      <ReviewMembershipsLink />
      <section className="fn-panel">
        <Head title={f('Next twelve months')} sub={budget.first + ' — ' + budget.last}>
          <Chip>
            {budget.series.filter((s) => s.annual > 0).length} / {budget.series.length} / {f('Active')}
          </Chip>
        </Head>
        <div className="fn-stats three">
          <Figure title={f('Baseline')} value={fmt(budget.total)} emphasis />
          <Figure title={f('Scheduled')} value={fmt(budget.scheduled)} />
          <Figure title={f('Monthly reserves')} value={fmt(budget.allowances)} />
        </div>
        <p className="fn-help">{f('Plan note')}</p>
        {!!suggestions && (
          <div className="fn-filters">
            <button
              type="button"
              className={state === 'hint' ? 'selected' : ''}
              aria-pressed={state === 'hint'}
              onClick={() => {
                select(state === 'hint' ? '' : 'hint');
                choose('');
                search('');
              }}
            >
              {join(f('Cycle suggestions'), suggestions)}
            </button>
          </div>
        )}
      </section>
      <div className="fn-tools">
        <input
          className="fn-input"
          type="search"
          placeholder={f('Search plans')}
          aria-label={f('Search plans')}
          value={term}
          onChange={(e) => search(e.target.value)}
        />
        <Choice label={f('Group')} value={filter} on={choose} options={{ '': f('All'), ...translated(seriesLabels) }} />
        <Choice
          label={f('Budget type')}
          value={state}
          on={select}
          options={{ '': f('All'), active: f('Active'), hint: f('Cycle suggestions'), ...translated(statuses) }}
        />
      </div>
      {!shown.length && <Empty />}
      {Object.entries(seriesLabels).map(([k, l]) => {
        const es = shown.filter((s) => s.group === k);
        return es.length ? (
          <section key={k} className="fn-panel">
            <Head title={f(l) + ' / ' + es.length} sub={f('Next twelve months')}>
              <b>{fmt(es.reduce((a, s) => a + s.annual, 0))}</b>
            </Head>
            {es.map((s) => (
              <SeriesRow key={s.id} s={s} />
            ))}
          </section>
        ) : null;
      })}
    </>
  );
}

function initialPlan(s: Series | undefined, currency: string, first: string): CashPlan {
  if (s?.plan) {
    const p = s.plan;
    const step = p.mode === 'allowance' ? reserveInterval(p) : p.intervalMonths;
    return {
      ...p,
      intervalMonths: step,
      reserveStart: p.mode === 'allowance' || p.reserveStart ? upcomingMonth(first, step, reserveAnchor(p, first)) : undefined,
    };
  }
  const isEstimate = s?.state === 'allowance';
  const reserve = !s || isEstimate || (s.state === 'review' && (s.key === 'broadband' || s.key === 'mortgage'));
  const intervalMonths = isEstimate ? 1 : (s?.interval ?? 1);
  return {
    id: s?.id ?? 'plan-' + uid(),
    name: s?.name ?? '',
    currency,
    group: s?.group ?? 'fixed',
    mode: reserve ? 'allowance' : s?.next ? 'scheduled' : 'paused',
    amount: !isEstimate && s?.state !== 'scheduled' && s?.last ? s.last.amount : (s?.amount ?? 0) / 100,
    intervalMonths,
    next: s?.next,
    reserveStart: upcomingMonth(first, intervalMonths, s?.last?.date),
  };
}

function planPayload(plan: CashPlan): CashPlan {
  const allowance = plan.mode === 'allowance';
  return {
    ...plan,
    reserveMonth: allowance && plan.intervalMonths === 12 && plan.reserveStart ? Number(plan.reserveStart.slice(5, 7)) : undefined,
    reserveStart: allowance || (plan.mode === 'paused' && !plan.next) ? plan.reserveStart : undefined,
    next: !allowance ? plan.next : undefined,
    end: plan.mode === 'paused' ? undefined : plan.end,
  };
}

export function PlanEditor({ series: s, close, membershipMode = false }: { series?: Series; close: () => void; membershipMode?: boolean }) {
  const { fmt: baseFmt, currency: base, day, open, budget, rows, masked, state } = useBook();
  const first = budget.first.slice(0, 7);
  const [plan, set] = useState<CashPlan>(() => ({ ...initialPlan(s, base, first), ...(membershipMode ? { group: 'membership' as const } : {}) }));
  const currency = plan.currency;
  const fmt = (n: number | undefined) => (base === currency || masked ? baseFmt(n) : n == null ? '—' : money(n / 100, currency));
  const [customName, toggleName] = useState(false);
  const [useCustom, custom] = useState(!commonIntervals.includes(plan.intervalMonths));
  const [priceEdited, markPrice] = useState(false);
  const [linked, link] = useState<string[]>([]);
  if (s?.source === 'subscription')
    return (
      <Sheet title={s.name} onClose={close}>
        <div className="fn-form">
          <Figure title={f('Next date') + ' / ' + s.next} value={fmt(s.amount)} />
          <a className="btn" href={href('list')} onClick={close}>
            {f('Subscription center')}
          </a>
        </div>
      </Sheet>
    );
  const update = (patch: Partial<CashPlan>) => set((p) => ({ ...p, ...patch }));
  const history = s ? [...s.rows].reverse() : [];
  const last = s?.last;
  const paused = plan.mode === 'paused';
  const step = plan.intervalMonths;
  const dated = plan.mode === 'scheduled';
  const hint = s?.hint;
  const setIntervalMonths = (intervalMonths: number, fromHint = false) => {
    const preferReceipt = fromHint || (!priceEdited && !s?.plan && s?.state === 'allowance' && intervalMonths > 1);
    if (fromHint) markPrice(true);
    const basis = fromHint ? hint?.last : plan.reserveStart && step > 1 ? plan.reserveStart : last?.date;
    const reserveStart = upcomingMonth(first, intervalMonths, basis);
    update({
      intervalMonths,
      mode: dated || (paused && plan.next) ? 'scheduled' : 'allowance',
      reserveStart,
      end: plan.end && plan.end <= day ? undefined : plan.end,
      amount:
        fromHint && hint
          ? hint.amount / 100
          : preferReceipt && last
            ? last.amount
            : !priceEdited && !s?.plan && s?.state === 'allowance' && intervalMonths === 1
              ? s.amount / 100
              : plan.amount,
    });
    custom(!commonIntervals.includes(intervalMonths));
  };
  const linkedSet = new Set(linked);
  const matched = linked.length ? rows.filter((m) => linkedSet.has(m.entry.id)) : [];
  const recorded = new Set([...history, ...matched].filter((r) => r.cost > 0).map((r) => r.entry.date.slice(0, 7)));
  const preview = planEstimate(planPayload(plan), day, recorded);
  const months = Array.from({ length: Math.max(12, step) }, (_, i) => shiftMonth(first, i));
  if (plan.reserveStart && !months.includes(plan.reserveStart)) months.push(plan.reserveStart);
  const dates = preview.dates.map((d) => (dated ? d : d.slice(0, 7)));
  const canPreview = !paused && (!dated || !!plan.next) && plan.amount > 0;
  return (
    <Editor
      title={s?.name ?? f(membershipMode ? 'Add missing service' : 'Add plan')}
      close={close}
      body={() => {
        if (membershipMode) {
          if (!plan.name.trim()) throw new Error(f('Choose service'));
          const all = membershipInbox(state.ledgerEntries ?? [], state.cashPlans ?? [], state.subscriptions, state.membershipReviews ?? [], day);
          if (all.items.some((i) => i.currency === currency && normalizeService(i.name) === normalizeService(plan.name)))
            throw new Error(f('Already in review'));
        }
        if (dated && (!plan.next || (plan.next <= day && plan.next !== s?.plan?.next))) throw new Error(f('Check inputs'));
        if (!paused && plan.end && plan.end < (dated ? plan.next! : plan.reserveStart + '-01')) throw new Error(f('Check inputs'));
        return {
          plans: [planPayload(plan)],
          ...(matched.length ? { review: true, entries: matched.map((m) => ({ ...m.entry, planId: plan.id })) } : {}),
        };
      }}
    >
      {s && (
        <div className="fn-inset">
          <Head title={f(statuses[s.state])} sub={s.evidence}>
            <Chip>{f(seriesLabels[s.group])}</Chip>
          </Head>
          <div className="fn-stats">
            <Figure title={f('Past 12 months')} value={fmt(s.recent)} sub={s.recentCount + ' ' + f('Occurrences')} />
            <Figure
              title={f('All payments')}
              value={fmt(s.rows.reduce((v, m) => v + m.cost, 0))}
              sub={join(history.length + ' ' + f('Occurrences'), s.rows[0]?.entry.date)}
            />
          </div>
          {last && (
            <Row
              title={f('Last payment')}
              sub={join(last.date, last.accountId)}
              value={fmt(Math.round(last.amount * 100))}
              aside={s.gap ? f('Typical gap') + ' ' + s.gap + ' ' + f('Days') : f('Unspecified')}
            />
          )}
        </div>
      )}
      {membershipMode && (
        <>
          <div className="fn-formgrid">
            <Field
              label={f('Choose service')}
              value={customName ? 'custom' : plan.name}
              on={(v) => {
                toggleName(v === 'custom');
                update({ name: v === 'custom' ? '' : v });
              }}
              options={{ '': f('Choose service'), ...Object.fromEntries(serviceNames.map((n) => [n, n])), custom: f('Other service') }}
            />
            <Field
              label={f('Currency')}
              value={currency}
              on={(v) => {
                link([]);
                update({ currency: v });
              }}
              options={Object.fromEntries(
                [...new Set([base, 'CNY', 'USD', 'HKD', 'EUR', 'JPY', ...(state.ledgerEntries ?? []).map((e) => e.currency)])].map((c) => [c, c]),
              )}
            />
          </div>
          <small>{f('No receipt required')}</small>
        </>
      )}
      {!s && (!membershipMode || customName) && <Field label={f('Name')} required value={plan.name} on={(name) => update({ name })} />}
      <div className="fn-period">
        <Head title={f('Payment interval')} sub={s?.state === 'review' || s?.state === 'historical' ? f('Activation hint') : undefined} />
        {hint && (
          <button className="fn-cycle-hint" type="button" onClick={() => setIntervalMonths(hint.interval, true)}>
            <b>{join(f('Apply suggestion'), cycleLabel(hint.interval), fmt(hint.amount))}</b>
            <small>
              {join(
                hint.source === 'note' ? f('Period in note') : hint.count + ' ' + f('Occurrences'),
                hint.first === hint.last ? hint.last : hint.first + ' — ' + hint.last,
                hint.missed ? f('Possible gap') : undefined,
                s?.rows.some((r) => r.treatment === 'review') ? f('Verify purpose') : s?.state === 'historical' ? f('Historical suggestion') : f('Check cycle'),
              )}
            </small>
          </button>
        )}
        <div className="fn-filters" role="group" aria-label={f('Payment interval')}>
          {commonIntervals.map((n) => {
            const selected = !paused && !useCustom && step === n;
            return (
              <button key={n} type="button" className={selected ? 'selected' : ''} aria-pressed={selected} onClick={() => setIntervalMonths(n)}>
                {cycleLabel(n)}
              </button>
            );
          })}
          <button
            type="button"
            className={!paused && useCustom ? 'selected' : ''}
            aria-pressed={!paused && useCustom}
            onClick={() => {
              if (paused) setIntervalMonths(step);
              custom(true);
            }}
          >
            {f('Other period')}
          </button>
          <button type="button" className={paused ? 'selected' : ''} aria-pressed={paused} onClick={() => update({ mode: 'paused' })}>
            {f('Paused plan')}
          </button>
        </div>
        {!paused && useCustom && (
          <Field
            label={f('Repeat every N months')}
            options={Object.fromEntries(Array.from({ length: 120 }, (_, i) => [String(i + 1), cycleLabel(i + 1)]))}
            value={step}
            on={(value) => {
              setIntervalMonths(Number(value));
              custom(true);
            }}
          />
        )}
      </div>
      {!paused && (
        <>
          <div className="fn-formgrid">
            <Field
              label={f('Per payment') + ' / ' + currency}
              control="amount"
              required
              value={plan.amount || ''}
              min={0.01}
              on={(v) => {
                markPrice(true);
                update({ amount: Number(v) });
              }}
            />
            {dated ? (
              <Field
                label={f('Next date')}
                control="day"
                min={plan.next === s?.plan?.next && plan.next && plan.next <= day ? plan.next : addDays(day, 1)}
                value={plan.next}
                required
                on={(next) => update({ next })}
              />
            ) : (
              <Field
                label={f('Next reserve month')}
                options={Object.fromEntries(months.map((m) => [m, m]))}
                value={plan.reserveStart}
                on={(reserveStart) => update({ reserveStart })}
              />
            )}
          </div>
          <div className="fn-filters">
            {last && last.amount !== plan.amount && (
              <button
                type="button"
                onClick={() => {
                  markPrice(true);
                  update({ amount: last.amount });
                }}
              >
                {join(f('Use last price'), fmt(Math.round(last.amount * 100)))}
              </button>
            )}
            <button
              type="button"
              aria-pressed={dated}
              className={dated ? 'selected' : ''}
              onClick={() =>
                update({
                  mode: dated ? 'allowance' : 'scheduled',
                  reserveStart: dated ? upcomingMonth(first, step, plan.next ?? plan.reserveStart) : plan.reserveStart,
                })
              }
            >
              {f(dated ? 'Use month only' : 'Set exact day')}
            </button>
          </div>
          <div className="fn-inset" aria-live="polite">
            <Head title={join(f('After saving'), cycleLabel(step))} sub={dated ? f('Twelve full months') : f('Estimate only')} />
            <div className="fn-stats">
              <Figure title={f('Monthly average')} value={canPreview ? fmt(preview.monthly) : '—'} />
              <Figure
                title={f('Next twelve months')}
                value={canPreview ? fmt(preview.annual) : '—'}
                sub={canPreview ? dates.length + ' ' + f('Occurrences') : undefined}
              />
            </div>
            {canPreview && (
              <small className="fn-cycle-dates">
                {dates.length
                  ? dates.length === 12 && !dated
                    ? join(first, budget.last.slice(0, 7), f('Every month'))
                    : dates.join(' / ')
                  : f('No payment ahead')}
              </small>
            )}
          </div>
        </>
      )}
      <Field label={f('Group')} options={translated(seriesLabels)} value={plan.group} on={(group) => update({ group: group as CashPlan['group'] })} />
      <details className="fn-period">
        <summary>{f('More plan settings')}</summary>
        {s && <Field label={f('Name')} required value={plan.name} on={(name) => update({ name })} />}
        {!paused && (
          <Field
            label={f('End date')}
            control="day"
            value={plan.end}
            min={dated ? plan.next : plan.reserveStart + '-01'}
            on={(end) => update({ end: end || undefined })}
          />
        )}
      </details>
      {!!history.length && (
        <div>
          <Head title={f('Payments')}>
            <button className="fn-link" type="button" onClick={() => open({ type: 'activity', rows: history, title: plan.name })}>
              {f('See all')} ({history.length})
            </button>
          </Head>
          <Activity rows={history} limit={6} />
        </div>
      )}
      {!masked && base === currency && <LinkPayments plan={plan} lastAmount={last?.amount} selected={linked} on={link} />}
    </Editor>
  );
}

function LinkPayments({ plan, lastAmount, selected, on }: { plan: CashPlan; lastAmount?: number; selected: string[]; on: (ids: string[]) => void }) {
  const { rows, budget, fmt } = useBook();
  const [expanded, expand] = useState(false);
  const [query, search] = useState('');
  const [limit, more] = useState(6);
  const q = query.trim().toLowerCase();
  const taken = new Set(budget.series.filter((s) => s.plan).map((s) => s.id));
  const eligible = !expanded
    ? []
    : rows
        .filter((m) => {
          const e = m.entry;
          if (selected.includes(e.id)) return true;
          const owner = budget.owners.get(e.id);
          if (e.planId || e.kind !== 'expense' || m.treatment !== 'spend' || owner === plan.id || (owner && taken.has(owner))) return false;
          return q
            ? join(e.category, e.subcategory, e.note, e.date, e.amount, e.accountId).toLowerCase().includes(q)
            : e.amount === plan.amount || e.amount === lastAmount;
        })
        .sort((a, b) => Number(selected.includes(b.entry.id)) - Number(selected.includes(a.entry.id)));
  return (
    <details className="fn-period" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>{join(f('Link payments'), selected.length || undefined)}</summary>
      <small>{f('Link payment hint')}</small>
      <input
        type="search"
        className="fn-input"
        aria-label={f('Find payments')}
        placeholder={f('Find payments')}
        value={query}
        onChange={(e) => {
          search(e.target.value);
          more(6);
        }}
      />
      {!eligible.length && <Empty />}
      {eligible.slice(0, limit).map(({ entry: e }) => {
        const checked = selected.includes(e.id);
        return (
          <label key={e.id} className="fn-match-payment">
            <input type="checkbox" checked={checked} onChange={() => on(checked ? selected.filter((x) => x !== e.id) : [...selected, e.id])} />
            <span>
              {join(e.category, e.subcategory, e.note)}
              <small>{join(e.date, e.accountId)}</small>
            </span>
            <b>{fmt(Math.round(e.amount * 100))}</b>
          </label>
        );
      })}
      {eligible.length > limit && (
        <button className="fn-link" type="button" onClick={() => more(limit + 12)}>
          {f('Show more')}
        </button>
      )}
    </details>
  );
}

export function ForecastCalendar() {
  const { budget, day, rows, fmt, open } = useBook();
  const [month, select] = useState(budget.first.slice(0, 7));
  const [selected, set] = useState('');
  const choose = (v: string) => {
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) {
      select(v);
      set('');
    }
  };
  const first = month + '-01';
  const last = addDays(addMonths(first, 1), -1);
  const pad = (new Date(parseDay(first)).getUTCDay() + 6) % 7;
  const dates = Array.from({ length: Number(last.slice(-2)) }, (_, i) => addDays(first, i));
  const actual = rows.filter((r) => r.entry.date.startsWith(month) && ['spend', 'capital', 'refund', 'review', 'prepayment'].includes(r.treatment));
  const upcoming = budget.due.filter((b) => b.date.startsWith(month) && !b.reserve);
  const reserves = budget.due.filter((b) => b.date.startsWith(month) && b.reserve);
  const filtered = upcoming.filter((x) => !selected || x.date === selected);
  const paid = actual.filter((m) => !selected || m.entry.date === selected);
  return (
    <>
      <section className="fn-panel">
        <div className="fn-month">
          <button className="btn sm" aria-label={f('Prev')} onClick={() => choose(addMonths(first, -1).slice(0, 7))}>
            <Icon name="left" />
          </button>
          <Choice
            label={f('Select month')}
            value={month}
            on={choose}
            options={Array.from(new Set([month, ...budget.months.map((m) => m.month), ...rows.map((r) => r.entry.date.slice(0, 7)), day.slice(0, 7)]))
              .sort()
              .reverse()}
          />
          <button className="btn sm" aria-label={f('Next')} disabled={last >= budget.last} onClick={() => choose(addMonths(first, 1).slice(0, 7))}>
            <Icon name="right" />
          </button>
          <button className="btn sm" onClick={() => choose(day.slice(0, 7))}>
            {f('This month')}
          </button>
        </div>
        <div className="fn-stats three">
          <Figure title={f('Recorded cash')} value={actual.length ? fmt(cashTotals(actual).outflow) : '—'} />
          <Figure title={f('Scheduled')} value={upcoming.length ? fmt(upcoming.reduce((v, b) => v + b.amount, 0)) : '—'} />
          <Figure title={f('Monthly reserves')} value={reserves.length ? fmt(reserves.reduce((v, b) => v + b.amount, 0)) : '—'} />
        </div>
        <div className="fn-calendar">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => (
            <span key={w}>{f(w)}</span>
          ))}
          {Array.from({ length: pad }, (_, i) => (
            <div key={i} />
          ))}
          {dates.map((d) => {
            const due = upcoming.filter((x) => x.date === d);
            const spent = actual.filter((x) => x.entry.date === d);
            const total = due.length ? due.reduce((v, b) => v + b.amount, 0) : cashTotals(spent).outflow;
            return (
              <button
                type="button"
                key={d}
                onClick={() => set(selected === d ? '' : d)}
                aria-pressed={selected === d}
                aria-label={d + ' ' + fmt(total)}
                className={[d === day ? 'today' : '', selected === d ? 'selected' : '', due.length ? 'planned' : ''].join(' ')}
              >
                <b>{Number(d.slice(-2))}</b>
                {!!(due.length || spent.length) && (
                  <>
                    <strong>{fmt(total)}</strong>
                    <small>{due.length ? due.map((b) => b.name).join(' / ') : spent.length + ' ' + f('Occurrences')}</small>
                  </>
                )}
              </button>
            );
          })}
        </div>
        <small>{f('Recorded or projected')}</small>
      </section>
      <div className="fn-grid">
        <section className="fn-panel">
          <Head title={selected || month}>
            <button className="fn-link" onClick={() => set('')}>
              {f('All dates')}
            </button>
          </Head>
          {!filtered.length && !paid.length && <Empty />}
          {filtered.map((b) => (
            <Row
              key={b.date + b.id}
              title={b.name}
              value={fmt(b.amount)}
              sub={b.date}
              aside={f('Predicted')}
              action={() => open({ type: 'series', s: budget.series.find((s) => s.id === b.id) })}
            />
          ))}
          {!!paid.length && <Activity rows={paid} limit={paid.length} />}
        </section>
        <section className="fn-panel">
          <Head title={f('Monthly reserves')} sub={f('Estimate only')} link="plans" />
          {!reserves.length && <Empty />}
          {reserves.map((b) => (
            <Row key={b.id} title={b.name} value={fmt(b.amount)} action={() => open({ type: 'series', s: budget.series.find((s) => s.id === b.id) })} />
          ))}
        </section>
      </div>
      <a className="fn-link" href={href('subscription-calendar')}>
        {f('Open subscription calendar')}
      </a>
    </>
  );
}
