import { useState } from 'react';
import { addDays, addMonths, parseDay, uid } from '../../../../shared/billing.ts';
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
  return (
    <Row
      title={s.name}
      sub={join(s.rows.length + ' ' + f('Occurrences'), s.last?.date, s.gap && s.gap + ' ' + f('Days'))}
      lead={<Chip tone={s.state === 'scheduled' ? 'ok' : s.state === 'review' ? 'warn' : ''}>{f(statuses[s.state])}</Chip>}
      value={s.annual ? fmt(s.annual) : s.rows.length ? fmt(s.recent) : '—'}
      aside={s.annual ? (s.next ?? (s.plan?.reserveMonth ? join(f('Budget month'), s.plan.reserveMonth) : f('Monthly reserves'))) : f('Past 12 months')}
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
      (!state || (state === 'active' ? s.annual > 0 : s.state === state)) &&
      (!q || [s.name, s.evidence, ...s.rows.map((m) => join(m.entry.category, m.entry.subcategory, m.entry.note))].some((v) => v.toLowerCase().includes(q))),
  );
  return (
    <>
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
        <Choice label={f('Budget type')} value={state} on={select} options={{ '': f('All'), active: f('Active'), ...translated(statuses) }} />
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

export function PlanEditor({ series: s, close }: { series?: Series; close: () => void }) {
  const { fmt, currency, day, open } = useBook();
  const [plan, set] = useState<CashPlan>(
    () =>
      s?.plan ?? {
        id: s?.id ?? 'plan-' + uid(),
        name: s?.name ?? '',
        currency,
        group: s?.group ?? 'fixed',
        mode:
          s?.state === 'allowance' || (s?.state === 'review' && (s.key === 'broadband' || s.key === 'mortgage'))
            ? 'allowance'
            : !s || s.next
              ? 'scheduled'
              : 'paused',
        reserveMonth: s?.key === 'broadband' && s.state === 'review' && s.last ? Number(s.last.date.slice(5, 7)) : undefined,
        amount: (s?.amount ?? 0) / 100,
        intervalMonths: s?.interval ?? 1,
        next: s?.next,
      },
  );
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
  return (
    <Editor
      title={s?.name ?? f('Add plan')}
      close={close}
      body={() => {
        if (plan.mode === 'scheduled' && (!plan.next || (plan.next <= day && plan.next !== s?.plan?.next))) throw new Error(f('Check inputs'));
        return {
          plans: [
            {
              ...plan,
              reserveMonth: plan.mode === 'allowance' ? plan.reserveMonth : undefined,
              intervalMonths: plan.mode === 'allowance' ? (plan.reserveMonth ? 12 : 1) : plan.intervalMonths,
              next: plan.mode === 'scheduled' ? plan.next : undefined,
              end: plan.mode === 'paused' ? undefined : plan.end,
            },
          ],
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
            <Figure title={f('Next twelve months')} value={s.annual ? fmt(s.annual) : '—'} sub={s.next ?? f('No date')} />
          </div>
          {s.last && (
            <Row
              title={f('Last payment')}
              sub={s.last.date}
              value={fmt(Math.round(100 * s.last.amount))}
              aside={s.gap ? f('Typical gap') + ' ' + s.gap + ' ' + f('Days') : f('Unspecified')}
            />
          )}
          <p className="fn-help">{f('Plan note')}</p>
        </div>
      )}
      {s?.group === 'membership' && (
        <div className="fn-filters">
          {(['month', 'year', 'paused'] as const).map((k) => {
            const active = plan.mode === 'paused' ? k === 'paused' : plan.mode === 'allowance' && k === (plan.reserveMonth ? 'year' : 'month');
            return (
              <button
                key={k}
                type="button"
                className={active ? 'selected' : ''}
                aria-pressed={active}
                onClick={() =>
                  update({
                    mode: k === 'paused' ? 'paused' : 'allowance',
                    reserveMonth: k === 'year' ? (plan.reserveMonth ?? Number((s.last?.date ?? day).slice(5, 7))) : undefined,
                    amount: !s.plan && s.last && s.state !== 'allowance' ? s.last.amount : plan.amount,
                    next: undefined,
                    end: plan.end && plan.end <= day ? undefined : plan.end,
                  })
                }
              >
                {f(k === 'paused' ? 'Paused plan' : k === 'year' ? 'Annual reserve' : 'Monthly reserve')}
              </button>
            );
          })}
        </div>
      )}
      {(s?.state === 'review' || s?.state === 'historical') && <small>{f('Activation hint')}</small>}
      <div className="fn-formgrid">
        <Field label={f('Name')} required value={plan.name} on={(name) => update({ name })} />
        <Field label={f('Group')} options={translated(seriesLabels)} value={plan.group} on={(group) => update({ group: group as CashPlan['group'] })} />
        <Field
          label={f('Budget type')}
          options={translated({ scheduled: 'Dated bill', allowance: 'Allowance', paused: 'Paused plan' })}
          value={plan.mode}
          on={(mode) => update({ mode: mode as CashPlan['mode'] })}
        />
        <Field
          label={f(plan.mode === 'allowance' ? (plan.reserveMonth ? 'Annual reserve' : 'Monthly reserve') : 'Amount') + ' / ' + currency}
          control="amount"
          required={plan.mode !== 'paused'}
          value={plan.amount || ''}
          min={plan.mode === 'paused' ? 0 : 0.01}
          on={(v) => update({ amount: Number(v) })}
        />
        {plan.mode === 'allowance' && (
          <Field
            label={f('Budget month')}
            options={{
              '': f('Every month'),
              ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [String(i + 1), f('Annual reserve') + ' / ' + String(i + 1).padStart(2, '0')])),
            }}
            value={String(plan.reserveMonth ?? '')}
            on={(v) => update({ reserveMonth: v ? Number(v) : undefined })}
          />
        )}
        {plan.mode === 'scheduled' && (
          <>
            <Field label={f('Next date')} control="day" min={addDays(day, 1)} value={plan.next} required on={(next) => update({ next })} />
            <Field
              label={f('Repeat every N months')}
              control="amount"
              min={1}
              max={120}
              value={plan.intervalMonths}
              required
              on={(v) => update({ intervalMonths: Number(v) })}
            />
          </>
        )}
        {plan.mode !== 'paused' && (
          <Field
            label={f('End date')}
            control="day"
            value={plan.end}
            min={plan.mode === 'scheduled' ? plan.next : day}
            on={(end) => update({ end: end || undefined })}
          />
        )}
      </div>
      {plan.mode === 'allowance' && <small>{f('Estimate only')}</small>}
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
    </Editor>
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
