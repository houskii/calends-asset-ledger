import { addMonths } from './billing.ts';
import type { Movement } from './cash-flow.ts';
import { median, type Series, type outlook } from './outlook.ts';

export interface SalaryProfile {
  mode: 'history' | 'gross' | 'net';
  annual: number;
  social: number;
  deduction: number;
}
export const emptySalary: SalaryProfile = { mode: 'history', annual: 0, social: 0, deduction: 0 };
export function cleanSalary(raw: unknown): SalaryProfile {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid salary profile');
  const { mode, annual, social, deduction } = raw as SalaryProfile;
  if (
    !['gross', 'net', 'history'].includes(mode) ||
    [annual, social, deduction].some((n) => typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e10) ||
    (mode !== 'history' && Math.round(annual * 100) < 1) ||
    (mode === 'gross' && Math.round(annual * 100) < Math.round(social * 100) * 12)
  )
    throw new Error('Invalid salary inputs');
  if (mode === 'history') return { ...emptySalary };
  return {
    mode,
    annual: Math.round(annual * 100) / 100,
    social: mode === 'gross' ? Math.round(social * 100) / 100 : 0,
    deduction: mode === 'gross' ? Math.round(deduction * 100) / 100 : 0,
  };
}

// Mainland China resident wages, one employer and 12 equal pay periods.
// STA Announcement 2018 No. 61, Article 6, withholding table 1.
// https://fgk.chinatax.gov.cn/zcfgk/c100015/c5200946/content.html
const brackets = [
  [36000, 3, 0],
  [144000, 10, 2520],
  [300000, 20, 16920],
  [420000, 25, 31920],
  [660000, 30, 52920],
  [960000, 35, 85920],
  [Infinity, 45, 181920],
];
export function withholding(taxable: number) {
  const [, rate, sub] = brackets.find(([top]) => taxable <= top * 100)!;
  return { rate, tax: Math.max(0, Math.round((taxable * rate) / 100) - sub * 100) };
}
export function salarySchedule(profile: SalaryProfile) {
  const p = cleanSalary(profile);
  const total = Math.round(p.annual * 100);
  const social = p.mode === 'gross' ? Math.round(p.social * 100) : 0;
  const deductible = Math.round(p.deduction * 100);
  let paid = 0;
  return Array.from({ length: 12 }, (_, i) => {
    const cumul = Math.round((total * (i + 1)) / 12);
    const gross = cumul - Math.round((total * i) / 12);
    const base = p.mode === 'gross' ? Math.max(0, cumul - (500000 + social + deductible) * (i + 1)) : 0;
    const due = withholding(base);
    const tax = Math.max(0, due.tax - paid);
    paid += tax;
    return { gross, social, rate: base ? due.rate : 0, tax, net: gross - tax - social };
  });
}

/** Only recorded wage receipts, no reimbursements, transfers or assumed gross-up. */
export function recentPay(rows: Movement[], day: string) {
  const byMonth = new Map<string, number>();
  for (const m of rows) {
    const e = m.entry;
    if (
      m.treatment !== 'income' ||
      e.kind !== 'income' ||
      e.excluded ||
      e.date > day ||
      e.date < addMonths(day, -6) ||
      e.category !== '工资' ||
      /奖金|年终|公积金|补偿|报销|分红|期权/.test([e.note, e.subcategory].join(' '))
    )
      continue;
    const ym = e.date.slice(0, 7);
    byMonth.set(ym, (byMonth.get(ym) ?? 0) + m.cost);
  }
  const last = [...byMonth].sort(([a], [b]) => b.localeCompare(a)).slice(0, 3);
  return { last, net: last.length ? median(last.map(([, n]) => n)) : undefined };
}
export const pressureGroups = ['loans', 'child', 'utilities', 'network', 'memberships', 'property', 'parking', 'other'] as const;
type Bucket = (typeof pressureGroups)[number];

export function costGroup(s: Series): Bucket | undefined {
  if (s.plan?.group === 'routine') return;
  const k = s.key.replace(/^[A-Z0-9_]{3,12}-/, '');
  if (/^(mortgage|car-loan)$/.test(k) || /房贷|车贷|月供/.test(s.name)) return 'loans';
  if (
    ['baby-formula', 'diapers', 'childcare-allowance', 'home-service-unknown', 'home-service', 'child-supplements'].includes(k) ||
    /育儿|奶粉|纸尿裤|托育/.test(s.name)
  )
    return 'child';
  if (['water', 'electricity', 'gas', 'utilities-unknown'].includes(k) || /水费|电费|燃气|水电/.test(s.name)) return 'utilities';
  if (
    ['broadband', 'communications', 'accelerator', 'network-service', 'sim-annual', 'westdata'].includes(k) ||
    /梯子|westdata|sim卡|话费|宽带|加速器/i.test(s.name)
  )
    return 'network';
  if (s.group === 'membership') return 'memberships';
  if (k === 'property-fee' || /物业|保险|车险|寿险|房租/.test(s.name)) return 'property';
  if (s.group === 'fixed' && (k.startsWith('parking') || /停车|车位/.test(s.name))) return 'parking';
  if (s.group === 'fixed') return 'other';
}

/** One source per line. A reserve included in the calendar is never counted twice.
 * The cash view uses the actual due month. The smoothed view spreads annual costs. */
export function pressure(budget: ReturnType<typeof outlook>, rows: Movement[], day: string, profile: SalaryProfile, smoothed = true) {
  const recent = recentPay(rows, day);
  const schedule = salarySchedule(profile);
  const groups = pressureGroups
    .map((key) => {
      const items = budget.series.filter((s) => costGroup(s) === key && s.annual > 0);
      const annual = items.reduce((sum, s) => sum + s.annual, 0);
      return { key, items, annual };
    })
    .filter((g) => g.items.length);
  const annual = groups.reduce((v, g) => v + g.annual, 0);
  const debt = groups.find((g) => g.key === 'loans')?.annual ?? 0;
  const ids = new Set(groups.flatMap((g) => g.items.map((s) => s.id)));
  const loans = new Set(groups.find((g) => g.key === 'loans')?.items.map((s) => s.id) ?? []);
  const months = budget.months.map((m, i) => {
    const wage = schedule[Number(m.month.slice(5)) - 1];
    const net = profile.mode === 'history' ? recent.net : wage.net;
    const spread = (amount: number) => Math.round((amount * (i + 1)) / 12) - Math.round((amount * i) / 12);
    const dated = (isLoan: boolean) => m.events.filter((x) => ids.has(x.id) && loans.has(x.id) === isLoan).reduce((n, x) => n + x.amount, 0);
    const loan = smoothed ? spread(debt) : dated(true);
    const fixed = smoothed ? spread(annual - debt) : dated(false);
    return { month: m.month, wage, net, loan, fixed, remaining: net != null ? net - loan - fixed : undefined };
  });
  const income = months.every((x) => x.net != null) ? months.reduce((n, x) => n + x.net!, 0) : undefined;
  // This is a cross-section of the same commitments. Network subscriptions
  // already live under communications and must not be added a second time.
  const services = budget.series.filter((s) => s.group === 'membership');
  const included = services.filter((s) => s.annual > 0);
  const unconfirmed = services.filter((s) => s.state === 'review' || s.state === 'historical');
  const membership = { included, unconfirmed, annual: included.reduce((n, s) => n + s.annual, 0) };
  return {
    groups,
    membership,
    months,
    recent,
    annual,
    debt,
    income,
    remaining: income != null ? income - annual : undefined,
    other: budget.total - annual,
    review: budget.series.filter((s) => s.state === 'review' && !!costGroup(s) && (s.recent > 0 || s.key === 'broadband' || s.key === 'mortgage')),
  };
}
