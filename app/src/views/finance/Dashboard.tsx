import { Choice } from './Forms.tsx';
import { useState } from 'react';
import { addMonths } from '../../../../shared/billing.ts';
import { cashTotals, type Movement } from '../../../../shared/cash-flow.ts';
import { valuation } from '../../../../shared/valuation.ts';
import { sourceLabel } from './Accounts.tsx';
import { href } from '../../router.ts';
import { Icon } from '../../components/icons.tsx';
import { f } from './words.ts';
import { Activity, Head, Figure, Row, Chip, Empty, percent, join, groups, useBook, treatments } from './context.tsx';

function Scenarios() {
  const { budget, fmt, open } = useBook();
  const [picked, choose] = useState<string[]>([]);
  const extras = budget.scenarios.filter((s) => picked.includes(s.id)).reduce((v, s) => v + s.annual, 0);
  const total = budget.total + extras;
  return (
    <section className="fn-panel fn-scenario">
      <Head title={f('Add to scenario')} sub={f('Subject to confirmation')} />
      <div className="fn-options">
        {budget.scenarios.map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              checked={picked.includes(s.id)}
              onChange={(e) => choose(e.target.checked ? [...picked, s.id] : picked.filter((id) => id !== s.id))}
            />
            <span>{s.name}</span>
            <b>＋{fmt(s.annual)}</b>
          </label>
        ))}
      </div>
      {budget.mortgage && (
        <button className="fn-note attention" onClick={() => open({ type: 'series', s: budget.mortgage })}>
          {f('Mortgage gap')} {f('Last payment')} {budget.mortgage.last?.date} / {fmt(budget.mortgage.amount)} <Icon name="right" />
        </button>
      )}
      <div className="fn-stats">
        <Figure title={f('Scenario')} value={fmt(total)} />
        <Figure title={f('Projected monthly average')} value={fmt(Math.round(total / 12))} />
      </div>
    </section>
  );
}

function Projection() {
  const { fmt, budget, open } = useBook();
  const [chosen, select] = useState(0);
  const active = budget.months[chosen];
  const max = Math.max(1, ...budget.months.map((m) => m.total));
  const bills = active.events.filter((x) => !x.reserve);
  return (
    <section className="fn-panel">
      <Head title={f('Forecast')} sub={budget.first + ' — ' + budget.last} link="calendar" />
      <div className="fn-stats">
        <Figure title={f('Baseline')} value={fmt(budget.total)} />
        <Figure title={f('Projected monthly average')} value={fmt(Math.round(budget.total / 12))} />
      </div>
      <div className="fn-columns">
        {budget.months.map((m, i) => (
          <button
            key={m.month}
            type="button"
            className={chosen === i ? 'selected' : ''}
            title={m.month + ' / ' + fmt(m.total)}
            aria-label={m.month + ' ' + fmt(m.total)}
            aria-pressed={chosen === i}
            onClick={() => select(i)}
          >
            <div>
              <i className="fn-bill" style={{ height: (m.scheduled / max) * 100 + '%' }} />
              <i className="fn-reserve" style={{ height: (m.allowances / max) * 100 + '%' }} />
            </div>
            <span>{m.month.slice(5)}</span>
          </button>
        ))}
      </div>
      <div className="fn-legend">
        <span>
          <i className="fn-bill" />
          {f('Scheduled')} {fmt(budget.scheduled)}
        </span>
        <span>
          <i className="fn-reserve" />
          {f('Monthly reserves')} {fmt(budget.allowances)}
        </span>
      </div>
      <div className="fn-caption">
        <b>
          {active.month}　{fmt(active.total)}
        </b>
        <span>
          {f('Allowance')} {fmt(active.allowances)}
        </span>
      </div>
      {bills.map((x) => (
        <Row
          key={x.date + x.id}
          title={x.name}
          sub={x.date}
          value={fmt(x.amount)}
          action={() => open({ type: 'series', s: budget.series.find((s) => s.id === x.id) })}
        />
      ))}
      {!bills.length && <small>{f('No scheduled bills')}</small>}
      <p className="fn-help">{f('Forecast limits')}</p>
      <Row title={f('Spending outside baseline')} sub={f('Past 12 months')} value={fmt(budget.actualYear - budget.coveredAmount)} />
      <small>{f('Coverage note')}</small>
    </section>
  );
}

export function Dashboard() {
  const { port, budget, day, latest, fmt, rows, open, inventory } = useBook();
  const year = rows.filter((m) => m.entry.date.startsWith(day.slice(0, 4)));
  const month = year.filter((m) => m.entry.date.startsWith(day.slice(0, 7)));
  const y = cashTotals(year),
    m = cashTotals(month);
  const auto = port.positions.find((p) => p.asset?.kind === 'vehicle' && !p.issue);
  const v = auto?.asset ? valuation(auto.asset, day, rows) : null;
  const upcoming = budget.due.filter((b) => !b.reserve).slice(0, 5);
  const dataEnd = latest ?? day;
  const funded = port.positions.filter((p) => !p.issue);
  const real = year.filter((x) => ['spend', 'refund', 'capital', 'prepayment', 'review'].includes(x.treatment));
  const openRows = (title: string, entries: Movement[]) => open({ type: 'activity', title, rows: entries });
  return (
    <>
      <div className="fn-grid fn-dashboard">
        <section className="fn-panel fn-wealth">
          <div className="fn-caption">
            <b>{f('Estimated net worth')}</b>
            <a className="fn-link" href={href('asset-ledger')}>
              {f('See holdings')} <Icon name="right" />
            </a>
          </div>
          <div className="fn-big">{port.net == null ? '—' : fmt(port.net)}</div>
          {funded.some((p) => p.group !== 'liability') && funded.some((p) => p.group === 'liability') && (
            <small>
              {f('Asset value')} {fmt(port.gross)} − {f('Liabilities')} {fmt(port.totals.liability)}
            </small>
          )}
          <div className="fn-dateline">
            {f('Valued on')} {day}　/　{f('Included')} {port.counted}　/　{f('Pending')} {port.missing}
          </div>
          <div className="fn-stackbar">
            {(['cash', 'investment', 'fixed', 'receivable'] as const).map((k) => (
              <div key={k} className={'fn-' + k} style={{ width: (port.gross ? (port.totals[k] / port.gross) * 100 : 0) + '%' }} />
            ))}
          </div>
          <div className="fn-balances">
            {(['cash', 'investment', 'fixed', 'receivable', 'liability'] as const).map((k) => {
              const positions = funded.filter((p) => p.group === k).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
              const unpriced = port.positions.find((p) => p.group === k && p.issue === 'unpriced');
              const pending = port.positions.filter((p) => p.group === k && p.issue && p.issue !== 'excluded');
              const sub = positions.length
                ? positions
                    .slice(0, 2)
                    .map((p) => join(p.name, p.asset?.owner, positions.length === 1 ? sourceLabel(p) : fmt(p.value)))
                    .join(' + ') + (positions.length > 2 ? ' + ' + (positions.length - 2) + ' ' + f('More items') : '')
                : unpriced
                  ? join(unpriced.name, f('Needs market value'))
                  : pending.length
                    ? f('Not included')
                    : f('No confirmed value');
              return (
                <a href={href('asset-ledger?group=' + k)} key={k}>
                  <i className={'fn-' + k} />
                  <div>
                    {f(groups[k])}
                    <small>{sub}</small>
                  </div>
                  <div className="fn-line-total">
                    <b>{positions.length ? (k === 'liability' && port.totals[k] ? '−' : '') + fmt(port.totals[k]) : '—'}</b>
                    <small>{f(k === 'fixed' ? 'Review assets' : positions.length ? 'View sources' : unpriced ? 'Enter market value' : 'Review')}</small>
                  </div>
                  <Icon name="right" />
                </a>
              );
            })}
          </div>
          {port.missing > 0 && <p className="fn-help">{f('Unpriced holdings and outstanding loans are not in this subtotal.')}</p>}
          {(inventory.pending.length > 0 || port.positions.some((p) => p.asset?.kind === 'digital')) && (
            <a href={href('asset-ledger?group=devices')} className="fn-link fn-device-shortcut">
              {f('Manage devices')} {inventory.pending.length > 0 && ' · ' + inventory.pending.length + ' ' + f('Purchases to sort')} <Icon name="right" />
            </a>
          )}
        </section>
        <section className="fn-panel">
          <Head title={f('Cash details')} sub={f('Latest ledger date') + ' ' + dataEnd} link="report" />
          <div className="fn-stats">
            <Figure title={f('This month') + ' / ' + f('Spending total')} value={month.length ? fmt(m.outflow) : '—'} emphasis />
            <Figure title={f('Year to date') + ' / ' + f('Spending total')} value={year.length ? fmt(y.outflow) : '—'} emphasis />
          </div>
          <div className="fn-lines">
            {(['living', 'capital', 'prepayment', 'review'] as const).map((k) => {
              const title = f(k === 'living' ? 'Net spending' : treatments[k]);
              return (
                <Row
                  key={k}
                  title={title}
                  sub={f('This month') + ' ' + (month.length ? fmt(m[k]) : '—')}
                  value={year.length ? fmt(y[k]) : '—'}
                  tone={k === 'review' && !!y[k] ? 'attention' : ''}
                  action={() =>
                    openRows(
                      title,
                      real.filter((x) => (k === 'living' ? x.treatment === 'spend' || x.treatment === 'refund' : x.treatment === k)),
                    )
                  }
                />
              );
            })}
          </div>
          <p className="fn-help">{f('Report note')}</p>
        </section>
      </div>
      {auto && v && (
        <button className="fn-car fn-panel" onClick={() => open({ type: 'holding', p: auto })}>
          <div className="fn-car-icon">
            <Icon name="car" />
          </div>
          <div className="fn-car-caption">
            <b>{auto.name}</b>
            <small>{join(auto.asset?.acquiredOn, auto.estimated && f('Model'))}</small>
          </div>
          <Figure title={f('Current estimate')} value={fmt(v.value)} />
          <Figure title={f('One year')} value={fmt(v.oneYear)} />
          <Figure title={f('Holding cost')} value={fmt(v.costs)} />
          <Figure title={f('Return')} value={percent(v.roi)} />
          <Icon name="right" />
        </button>
      )}
      <div className="fn-grid">
        <Projection />
        <div className="fn-stack">
          {!!budget.scenarios.length && <Scenarios />}
          <section className="fn-panel">
            <Head title={f('Upcoming')} link="calendar" />
            {!upcoming.length && <Empty />}
            {upcoming.map((x) => (
              <Row
                key={x.date + x.id}
                title={x.name}
                sub={x.date}
                value={fmt(x.amount)}
                action={() => open({ type: 'series', s: budget.series.find((s) => s.id === x.id) })}
              />
            ))}
          </section>
        </div>
      </div>
      <section className="fn-panel">
        <Head title={f('Recent activity')} link="timeline" />
        <Activity rows={rows} limit={5} />
      </section>
    </>
  );
}

export function Report() {
  const { day, rows, fmt, open } = useBook();
  const years = Array.from(new Set([day.slice(0, 4), ...rows.map((x) => x.entry.date.slice(0, 4))]));
  const [year, setYear] = useState(years[0]);
  const [month, select] = useState('');
  const annual = rows.filter((m) => m.entry.date.startsWith(year));
  const period = month || year;
  const selected = annual.filter((m) => m.entry.date.startsWith(period));
  const totals = cashTotals(selected);
  const months = Array.from({ length: 12 }, (_, i) => {
    const ym = addMonths(year + '-01-01', i).slice(0, 7);
    const items = annual.filter((m) => m.entry.date.startsWith(ym));
    return { ym, items, ...cashTotals(items) };
  });
  const scale = Math.max(1, ...months.map((m) => m.outflow));
  const byCat = new Map<string, Movement[]>();
  for (const m of selected) {
    if (!['spend', 'refund'].includes(m.treatment)) continue;
    const key = m.original?.category || m.entry.category || f('Other');
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key)!.push(m);
  }
  const cats = [...byCat].map(([name, items]) => ({ name, items, value: cashTotals(items).living })).sort((a, b) => b.value - a.value);
  const visible = months.filter((m) => m.items.length).length;
  const show = (k: string, items: Movement[]) => open({ type: 'activity', title: period + ' / ' + k, rows: items });
  return (
    <>
      <section className="fn-panel">
        <Head title={f('Annual report')} sub={f('Report note')}>
          <Choice
            label={f('Year')}
            value={year}
            options={years}
            on={(v) => {
              setYear(v);
              select('');
            }}
          />
        </Head>
        <div className="fn-stats four">
          <Figure title={f('Income')} value={selected.length ? fmt(totals.income) : '—'} />
          <Figure title={f('Spending total')} value={selected.length ? fmt(totals.outflow) : '—'} />
          <Figure title={f('Balance after spending')} value={selected.length ? fmt(totals.balance) : '—'} />
          <Figure
            title={month ? f('Net spending') : f('Monthly average')}
            value={visible ? fmt(month ? totals.living : Math.round(totals.outflow / visible)) : '—'}
          />
        </div>
        <div className="fn-columns">
          {months.map((m) => (
            <button
              key={m.ym}
              type="button"
              disabled={!m.items.length}
              className={month === m.ym ? 'selected' : ''}
              onClick={() => select(month === m.ym ? '' : m.ym)}
              title={m.ym + ' / ' + fmt(m.outflow)}
              aria-label={m.ym + ' ' + fmt(m.outflow)}
            >
              <div>
                <i className="fn-bill" style={{ height: (Math.max(0, m.outflow - m.living) / scale) * 100 + '%' }} />
                <i className="fn-reserve" style={{ height: (Math.max(0, m.living) / scale) * 100 + '%' }} />
              </div>
              <span>{m.ym.slice(5)}</span>
            </button>
          ))}
        </div>
        <div className="fn-legend">
          <span>
            <i className="fn-reserve" />
            {f('Net spending')}
          </span>
          <span>
            <i className="fn-bill" />
            {join(f('Purchases'), f('Early repayment'), f('Review'))}
          </span>
        </div>
        <div className="fn-caption">
          <Chip>{period}</Chip>
          <button className="fn-link" onClick={() => select('')}>
            {f('Year total')}
          </button>
        </div>
      </section>
      <div className="fn-grid">
        <section className="fn-panel">
          <Head title={f('Cash details')} sub={period} />
          {(['income', 'sale', 'spend', 'refund', 'capital', 'prepayment', 'review'] as const).map((k) => (
            <Row
              key={k}
              title={f(treatments[k])}
              value={fmt(totals[k])}
              action={() =>
                show(
                  f(treatments[k]),
                  selected.filter((m) => m.treatment === k),
                )
              }
            />
          ))}
          <p className="fn-help">{f('Report note')}</p>
        </section>
        <section className="fn-panel">
          <Head title={f('By category')} sub={period + ' / ' + f('Net spending')} />
          {cats.length === 0 ? (
            <Empty />
          ) : (
            cats.map((c) => (
              <Row
                key={c.name}
                title={c.name}
                value={fmt(c.value)}
                sub={
                  <span className="fn-meter">
                    <i style={{ width: Math.min(100, (Math.max(0, c.value) / Math.max(1, cats[0].value)) * 100) + '%' }} />
                  </span>
                }
                action={() => show(c.name, c.items)}
              />
            ))
          )}
        </section>
      </div>
      <a className="fn-link" href={href('subscription-report')}>
        {f('Open subscription report')}
      </a>
    </>
  );
}
