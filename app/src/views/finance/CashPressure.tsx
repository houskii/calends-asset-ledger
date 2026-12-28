import { ReviewMembershipsLink } from './Memberships.tsx';
import { useState } from 'react';
import { cleanSalary, emptySalary, pressure, salarySchedule, type SalaryProfile } from '../../../../shared/pressure.ts';
import { costGroup } from '../../../../shared/pressure.ts';
import { diffDays } from '../../../../shared/billing.ts';
import { useBook, Head, Row, Figure, join } from './context.tsx';
import { cycleLabel } from './CycleLabel.ts';
import { f } from './words.ts';
import { Editor, Field, Choice } from './Forms.tsx';

const modes = { history: 'Pay history', gross: 'Annual gross salary', net: 'Annual take-home pay' };
const groups = {
  loans: 'Loan payments',
  child: 'Childcare',
  utilities: 'Utilities',
  network: 'Internet and mobile',
  memberships: 'Subscriptions and memberships',
  property: 'Home and insurance',
  parking: 'Parking plans',
  other: 'Other commitments',
};

export function SalaryEditor({ close }: { close: () => void }) {
  const { state, fmt } = useBook();
  const [data, set] = useState<SalaryProfile>(state.salaryProfile ?? emptySalary);
  const amount = (key: 'annual' | 'social' | 'deduction', label: string) => (
    <Field
      label={f(label) + ' / CNY'}
      value={data[key] || ''}
      control="amount"
      min={0}
      required={key === 'annual'}
      on={(v) => set({ ...data, [key]: Number(v) })}
    />
  );
  const valid =
    [data.annual, data.social, data.deduction].every((n) => n >= 0 && n <= 1e10) &&
    Math.round(data.annual * 100) > 0 &&
    (data.mode !== 'gross' || Math.round(data.social * 100) * 12 <= Math.round(data.annual * 100));
  const schedule = valid && data.mode !== 'history' ? salarySchedule(data) : [];
  return (
    <Editor
      title={f('Income settings')}
      close={close}
      body={() => {
        if (data.mode === 'history') return { salaryProfile: emptySalary };
        if (!valid) throw new Error(f('Check inputs'));
        return { salaryProfile: cleanSalary(data) };
      }}
    >
      <div className="fn-filters">
        {Object.entries(modes).map(([k, v]) => (
          <button
            type="button"
            key={k}
            aria-pressed={data.mode === k}
            className={data.mode === k ? 'selected' : ''}
            onClick={() => set({ ...data, mode: k as SalaryProfile['mode'] })}
          >
            {f(v)}
          </button>
        ))}
      </div>
      {data.mode === 'history' ? (
        <small>{f('Pay history detail')}</small>
      ) : (
        <>
          {amount('annual', modes[data.mode])}
          {data.mode === 'gross' && (
            <>
              <div className="fn-formgrid">
                {amount('social', 'Personal contributions per month')}
                {amount('deduction', 'Monthly extra deductions')}
              </div>
              <small>{f('Payroll rules')}</small>
              <a className="fn-link" href="https://fgk.chinatax.gov.cn/zcfgk/c100015/c5200946/content.html" target="_blank" rel="noreferrer">
                {f('Withholding source')}
              </a>
            </>
          )}
          {!!schedule.length && (
            <div className="fn-stats">
              <Figure title={f('Annual take-home pay')} value={fmt(schedule.reduce((sum, m) => sum + m.net, 0))} />
              {data.mode === 'gross' && <Figure title={f('Withheld for year')} value={fmt(schedule.reduce((sum, m) => sum + m.tax, 0))} />}
            </div>
          )}
        </>
      )}
    </Editor>
  );
}

export function CashPressure() {
  const { state, day, rows, budget, open, fmt, currency, masked } = useBook();
  const [smooth, spread] = useState(true);
  const [i, select] = useState(0);
  const profile = currency === 'CNY' ? (state.salaryProfile ?? emptySalary) : emptySalary;
  const x = pressure(budget, rows, day, profile, smooth);
  const m = x.months[i];
  const wage = profile.mode === 'gross';
  const monthly = (n: number) => fmt(Math.round(n / 12));
  const history = profile.mode === 'history';
  const review = x.review.filter((s) => s.group !== 'membership');
  const { included, unconfirmed, annual } = x.membership;
  const estimatedAnnual = included.filter((s) => s.source === 'inferred').reduce((n, s) => n + s.annual, 0);
  return (
    <section className="fn-panel fn-pressure">
      <Head title={f('Cash flow pressure')} sub={join(budget.first.slice(0, 7) + ' — ' + budget.last.slice(0, 7), f(modes[profile.mode]))}>
        {currency === 'CNY' && (
          <button className="btn" type="button" onClick={() => open({ type: 'salary' })}>
            {f('Income settings')}
          </button>
        )}
      </Head>
      <div className="fn-pressure-top">
        <div className="fn-filters">
          <button type="button" className={smooth ? 'selected' : ''} aria-pressed={smooth} onClick={() => spread(true)}>
            {f('Monthly average')}
          </button>
          <button type="button" className={smooth ? '' : 'selected'} aria-pressed={!smooth} onClick={() => spread(false)}>
            {f('Due month')}
          </button>
        </div>
        <Choice
          label={f('Select month')}
          search={false}
          options={Object.fromEntries(x.months.map((m, index) => [String(index), m.month]))}
          value={String(i)}
          on={(v) => select(Number(v))}
        />
      </div>
      <div className="fn-equation">
        <Figure
          title={f('Net pay')}
          value={fmt(m.net)}
          sub={history ? f('Last three pay months') : wage ? join(f('Withheld'), fmt(m.wage.tax)) : f('Monthly average')}
        />
        <span>−</span>
        <Figure title={f('Loan payments')} value={x.groups.some((g) => g.key === 'loans') ? fmt(m.loan) : '—'} />
        <span>−</span>
        <Figure title={f('Fixed and recurring')} value={fmt(m.fixed)} sub={f(smooth ? 'Monthly average' : 'Due month')} />
        <span>=</span>
        <div className={m.remaining != null && m.remaining < 0 ? 'fn-shortfall' : ''}>
          <Figure title={f(m.remaining != null && m.remaining < 0 ? 'Monthly gap' : 'Remaining this month')} value={fmt(m.remaining)} emphasis />
        </div>
      </div>
      <p className="fn-help">
        {history
          ? x.recent.last.length
            ? join(f('Pay history detail'), x.recent.last.map(([k, n]) => join(k, fmt(n))).join(' / '))
            : f('Missing pay')
          : wage
            ? f('Payroll summary')
            : f('Take home hint')}
      </p>
      <div className="fn-pressure-totals">
        <span>
          {f('Annual take-home pay')} <b>{fmt(x.income)}</b>
        </span>
        <span>
          {f('Annual commitments')} <b>{fmt(x.annual)}</b>
        </span>
        <span>
          {f('After commitments')} <b>{fmt(x.remaining)}</b>
        </span>
      </div>
      <small>{join(f('Before flexible spending'), f('Other forecast'), monthly(x.other))}</small>
      <details className="fn-detail fn-tax-detail">
        <summary>{f('Monthly breakdown')}</summary>
        <div className="fn-tax-scroll">
          <table>
            <thead>
              <tr className="table-head">
                {['Month', ...(wage ? ['Gross pay', 'Tax rate', 'Withheld'] : []), 'Net pay', 'Loan payments', 'Fixed and recurring', 'After commitments'].map(
                  (k) => (
                    <th key={k}>{f(k)}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {x.months.map((t) => (
                <tr key={t.month}>
                  <td>{t.month}</td>
                  {wage && (
                    <>
                      <td>{fmt(t.wage.gross)}</td>
                      <td>{masked ? '****' : t.wage.rate + '%'}</td>
                      <td>{fmt(t.wage.tax)}</td>
                    </>
                  )}
                  <td>{fmt(t.net)}</td>
                  <td>{fmt(t.loan)}</td>
                  <td>{fmt(t.fixed)}</td>
                  <td>{fmt(t.remaining)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <Head title={f('Commitment breakdown')} sub={f('Budget evidence hint')} link="plans" />
      <div className="fn-cost-grid">
        {x.groups.map((g) => (
          <details key={g.key} className="fn-cost-group" open={['network', 'child', 'memberships', 'utilities', 'parking'].includes(g.key)}>
            <summary>
              <span>{f(groups[g.key])}</span>
              <b>
                {monthly(g.annual)} / {f('Monthly average')}
              </b>
            </summary>
            {g.items.map((s) => {
              const estimated = s.state === 'allowance' && s.source === 'inferred';
              const amount = join(s.plan && cycleLabel(s.interval), s.nextReserve ?? s.next?.slice(0, 7));
              const stale = estimated && s.last && diffDays(s.last.date, day) > 150;
              return (
                <Row
                  key={s.id}
                  title={s.name}
                  sub={join(
                    estimated ? f('Usage estimate') : s.source === 'manual' ? f('Confirmed budget') : f('Projected bill'),
                    amount,
                    stale && f('Verify usage'),
                    s.last?.date && join(f('Last payment'), s.last.date),
                  )}
                  value={monthly(s.annual)}
                  aside={join(f('Year'), fmt(s.annual))}
                  action={() => open({ type: 'series', s })}
                />
              );
            })}
          </details>
        ))}
      </div>
      <ReviewMembershipsLink compact />
      {(included.length > 0 || unconfirmed.length > 0) && (
        <details className="fn-detail fn-subscription-fold">
          <summary>{join(f('Membership subtotal'), monthly(annual), f('Monthly average'), f('Among these, estimated'), monthly(estimatedAnnual))}</summary>
          <small>{f('Subtotal explanation')}</small>
          <div className="fn-stats">
            <Figure title={f('Confirmed annual renewals')} value={fmt(annual - estimatedAnnual)} />
            <Figure title={f('Estimated annual usage')} value={fmt(estimatedAnnual)} />
          </div>
          {included.map((s) => (
            <Row
              key={s.id}
              title={s.name}
              value={monthly(s.annual)}
              aside={join(f('Year'), fmt(s.annual))}
              sub={join(f(groups[costGroup(s)!]), f(s.source === 'inferred' ? 'Usage estimate' : 'Included'))}
              action={() => open({ type: 'series', s })}
            />
          ))}
          {!!unconfirmed.length && (
            <>
              <p className="fn-help">{f('Inactive renewals')}</p>
              {unconfirmed.map((s) => (
                <Row
                  key={s.id}
                  title={s.name}
                  value={fmt(s.last ? Math.round(s.last.amount * 100) : s.amount)}
                  aside={f('Last payment')}
                  sub={join(s.last?.date, f(s.state === 'historical' ? 'History' : 'Review needed'))}
                  action={() => open({ type: 'series', s })}
                />
              ))}
            </>
          )}
        </details>
      )}
      {!!review.length && (
        <details className="fn-detail fn-unconfirmed" open>
          <summary>{join(f('Not in commitments'), String(review.length))}</summary>
          <small>{f('No automatic projection')}</small>
          {review.map((s) => (
            <Row
              key={s.id}
              title={s.name}
              sub={join(f(groups[costGroup(s)!]), s.last?.date)}
              value={fmt(s.recent || s.amount)}
              aside={f(s.recent ? 'Past 12 months' : 'Last payment')}
              action={() => open({ type: 'series', s })}
            />
          ))}
        </details>
      )}
    </section>
  );
}
