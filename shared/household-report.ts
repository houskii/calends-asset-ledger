import { movements, cashTotals, decimal } from './cash-flow.ts';
import { emptySalary, pressure } from './pressure.ts';
import { outlook } from './outlook.ts';
import { portfolio, valuation } from './valuation.ts';
import type { AppState } from './types.ts';

/** Aggregate-only response. In particular never pass raw account names, counterparties, notes or custom plan titles to the LLM. */
export function householdReport(state: AppState, day: string, currency: string) {
  const entries = state.ledgerEntries ?? [];
  const assets = state.assets ?? [];
  const rows = movements(entries.filter((x) => x.currency === currency && x.date <= day));
  const p = portfolio(entries, assets, currency, day);
  const budget = outlook(rows, state.cashPlans ?? [], state.subscriptions, currency, day, state.membershipReviews);
  const reserved = pressure(budget, rows, day, emptySalary);
  const actual = (prefix: string) => {
    const sample = rows.filter((x) => x.entry.date.startsWith(prefix));
    if (!sample.length) return null;
    const { living, outflow, capital, prepayment, review, income, sale, balance } = cashTotals(sample);
    return {
      period: prefix,
      rows: sample.length,
      living_net: decimal(living),
      total_outflow: decimal(outflow),
      purchases: decimal(capital),
      prepayments: decimal(prepayment),
      unverified_outflow: decimal(review),
      income: decimal(income),
      disposals: decimal(sale),
      net: decimal(balance),
    };
  };
  const totals = Object.fromEntries(
    Object.entries(p.totals).map(([key, n]) => [key, p.positions.some((x) => x.group === key && !x.issue) ? decimal(n) : null]),
  );
  return {
    currency,
    as_of: day,
    last_recorded: rows.reduce((d, m) => (d > m.entry.date ? d : m.entry.date), '') || null,
    rows: rows.length,
    other_currencies: [...new Set(entries.map((x) => x.currency).filter((x) => x !== currency))],
    assets: {
      ...totals,
      covered_net: p.net == null ? null : decimal(p.net),
      included: p.counted,
      unresolved: p.missing,
      estimated: p.positions.filter((x) => !x.issue && x.estimated).length,
    },
    vehicles: p.positions
      .filter((x) => x.asset?.kind === 'vehicle' && !x.issue)
      .map((x) => {
        const a = x.asset!;
        const v = valuation(a, day, rows);
        return {
          cost: a.costBasis ?? null,
          value: v.value == null ? null : decimal(v.value),
          annual_depreciation_pct: a.depreciationRate ?? null,
          estimated: x.estimated,
          holding_costs: decimal(v.costs),
          net_returns: decimal(v.earnings),
          roi_pct: v.roi == null ? null : Math.round(v.roi * 10000) / 100,
        };
      }),
    month: actual(day.slice(0, 7)),
    year: actual(day.slice(0, 4)),
    forecast: {
      from: budget.first,
      to: budget.last,
      scheduled: decimal(budget.scheduled),
      reserves: decimal(budget.allowances),
      annual: decimal(budget.total),
      monthly_average: decimal(Math.round(budget.total / 12)),
      commitments: decimal(reserved.annual),
      loan_payments: decimal(reserved.debt),
      fixed_reserve_excluding_loans: decimal(reserved.annual - reserved.debt),
      commitments_by_group: Object.fromEntries(reserved.groups.map((g) => [g.key, decimal(g.annual)])),
      series: budget.series.length,
      pending: budget.series.filter((x) => x.state === 'review').length,
      excluded_mortgage_monthly_reference: budget.mortgage ? decimal(budget.mortgage.amount) : null,
      months: budget.months.map((m) => ({ month: m.month, scheduled: decimal(m.scheduled), reserves: decimal(m.allowances) })),
    },
  };
}
