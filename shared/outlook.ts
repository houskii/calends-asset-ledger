import { membershipInbox, type MembershipReview } from './membership-review.ts';
import type { CashPlan, LedgerEntry } from './asset-ledger.ts';
import { addDays, addMonths, cashChargesBetween, diffDays } from './billing.ts';
import { byTime, cents, type Movement } from './cash-flow.ts';
import { cycleHint, forecastStart, monthDistance, planOccurrences, reserveInterval, type CycleHint } from './plan-cycles.ts';
import { extendPlanLinks } from './plan-links.ts';
import type { RecurringMatch } from './recurring-detection.ts';
import { identifySeries } from './series.ts';
import type { Subscription } from './types.ts';

export interface Series extends RecurringMatch {
  id: string;
  rows: Movement[];
  last?: LedgerEntry;
  recent: number;
  recentCount: number;
  state: 'scheduled' | 'allowance' | 'review' | 'historical' | 'paused';
  source: 'inferred' | 'manual' | 'subscription';
  next?: string;
  nextReserve?: string;
  hint?: CycleHint;
  amount: number;
  annual: number;
  interval: number;
  gap?: number;
  plan?: CashPlan;
}
export type Due = { date: string; id: string; name: string; amount: number; group: Series['group']; reserve: boolean; source: Series['source'] };
export function median(xs: number[]) {
  const sorted = [...xs].sort((a, b) => a - b);
  const n = sorted.length;
  return n ? Math.round((sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2) : 0;
}

function infer(series: Series, day: string) {
  const s = series;
  const entries = s.rows.filter((x) => x.cost > 0).map((x) => x.entry);
  const last = entries.at(-1);
  if (!last) return;
  s.last = last;
  // A cadence suggestion does not itself change forecasting or authorize a bill.
  s.hint = cycleHint(s.rows);
  if (s.key === 'property-fee' && s.hint?.interval !== 12) s.hint = undefined;
  const age = diffDays(last.date, day);
  const dates = Array.from(new Set(entries.map((x) => x.date)));
  const gaps = dates.slice(1).map((d, i) => diffDays(dates[i], d));
  s.gap = median(gaps) || undefined;
  s.amount = cents(last.amount);
  s.interval = s.cadence === 'year' ? 12 : s.cadence === 'half-year' ? 6 : 1;
  const activeMonths = new Set(entries.filter((x) => x.date > addMonths(day, -12)).map((x) => x.date.slice(0, 7))).size;
  if (age > 548 || (age > 365 && s.cadence !== 'year' && s.group !== 'fixed')) s.state = 'historical';
  if (s.rows.some((x) => x.treatment === 'review')) return;
  // Annualized usage reserve without guessing a renewal date or a guaranteed
  // active subscription. Protect against individual top-ups and long gaps.
  if (
    s.recent > 0 &&
    activeMonths >= 3 &&
    ((['baby-formula', 'diapers'].includes(s.key) && age <= 365) || (['ai-subscription', 'mcdonalds'].includes(s.key) && age <= 120))
  ) {
    s.state = 'allowance';
    s.amount = Math.round(s.recent / 12);
    s.evidence = '按近 12 个月实际净支出预留，续费或用量可调整';
    return;
  }
  const isAnnual = s.cadence === 'year';
  if (isAnnual || s.cadence === 'month' || s.cadence === 'half-year') {
    const next = addMonths(last.date, s.interval);
    const ok = isAnnual ? gaps.some((n) => n >= 300 && n <= 425) : gaps.filter((n) => Math.abs(n - s.interval * 30) <= 12).length >= 2;
    // Only the latest full assessment is projected. Split installments still remain visible on their exact cash dates.
    if (s.key === 'property-fee') {
      const full = Math.max(...entries.map((x) => cents(x.amount)));
      const prev = entries.at(-2);
      if (s.amount < full * 0.7) {
        if (prev && cents(prev.amount) < full * 0.7 && diffDays(prev.date, last.date) < 240 && s.amount + cents(prev.amount) > full * 0.8)
          s.amount += cents(prev.amount);
        else return;
      }
    }
    if (ok && next > day && !s.uncertain && s.amount > 0 && !s.rows.some((m) => m.original?.id === last.id && m.cost < 0)) {
      s.next = next;
      s.state = 'scheduled';
    }
    return;
  }
  // A service name does not prove automatic renewal. Only user-confirmed terms create due dates.
  if (s.cadence !== 'variable' || s.group === 'membership') return;
  if (s.recent > 0) s.amount = Math.round(s.recent / 12);
  const frequent = activeMonths >= 3 && age <= Math.min(180, Math.max(90, (s.gap ?? 30) * 2.5));
  const utility = ['communications', 'utilities-unknown', 'gas', 'water', 'electricity', 'parking-pass'].includes(s.key);
  if (
    s.amount > 0 &&
    !s.key.startsWith('note-') &&
    !['home-service', 'childcare-allowance', 'home-service-unknown', 'restaurant-card', 'unconfirmed-food', 'printing'].includes(s.key) &&
    (frequent || (utility && entries.length >= 2 && age <= 365))
  )
    s.state = 'allowance';
}

function applyPlan(series: Series, plan: CashPlan) {
  Object.assign(series, {
    name: plan.name,
    group: plan.group,
    source: 'manual',
    evidence: plan.mode === 'paused' ? '已停用预算' : plan.mode === 'allowance' ? '按确认周期预留，具体扣款日未定' : '按已确认周期安排',
    uncertain: false,
    hint: undefined,
    state: plan.mode,
    amount: cents(plan.amount),
    next: plan.next,
    interval: plan.mode === 'allowance' ? reserveInterval(plan) : plan.intervalMonths,
    plan,
  });
}

/** As-of date is a local calendar day. The annual forecast spans the next twelve full calendar months.
 * Remainder of this month is shown on the calendar but is excluded from that sum. */
export function outlook(input: Movement[], plans: CashPlan[], subscriptions: Subscription[], currency: string, day: string, reviews: MembershipReview[] = []) {
  const first = forecastStart(day);
  const last = addDays(addMonths(first, 12), -1);
  const rows = input.filter((r) => r.entry.currency === currency && r.entry.date <= day).sort((a, b) => byTime(a.entry, b.entry));
  const hits = identifySeries(
    rows,
    plans.some((p) => p.currency === currency && p.id === currency + '-parking-monthly'),
  );
  const series = new Map<string, Series>();
  const owners = new Map<string, string>();
  const due: Due[] = [];
  const recentStart = addMonths(day, -12);
  const known = new Map(plans.filter((p) => p.currency === currency).map((p) => [p.id, p]));
  const decisions = reviews.length
    ? membershipInbox(
        rows.map((r) => r.entry),
        plans.filter((p) => p.currency === currency),
        subscriptions.filter((s) => s.currency === currency),
        reviews,
        day,
      )
    : undefined;
  const reviewed = new Map<string, 'active' | 'paused'>();
  const links = extendPlanLinks(rows, hits, known);
  const create = (id: string, match: RecurringMatch): Series => {
    const s: Series = { ...match, id, rows: [], state: 'review', recent: 0, recentCount: 0, source: 'inferred', annual: 0, amount: 0, interval: 1 };
    series.set(id, s);
    return s;
  };
  for (const m of rows) {
    const e = m.entry;
    const sourceId = m.original?.id ?? e.id;
    const member = decisions?.source.get(sourceId);
    const owner = member?.review?.decision;
    const checked =
      member &&
      !member.native &&
      ((owner && owner !== 'unsure' && owner !== 'linked') || member.linked.length > 0) &&
      ['spend', 'refund', 'review'].includes(m.treatment)
        ? member
        : undefined;
    const override = e.planId ?? m.original?.planId ?? (checked && known.has(checked.id) ? checked.id : undefined) ?? links.get(sourceId);
    const plan = override ? known.get(override) : undefined;
    let hit =
      plan && ['spend', 'refund', 'review'].includes(m.treatment)
        ? { key: plan.id, name: plan.name, group: plan.group, cadence: 'unknown' as const, evidence: '已关联计划' }
        : hits.get(e.id);
    let reviewId: string | undefined;
    if (!plan && checked) {
      const isActive = owner === 'active';
      const excluded = owner === 'ended' || owner === 'once' || owner === 'other';
      // Declining a suggested membership never drops an ordinary utility, supply
      // or phone charge from its original expense group.
      if (excluded && hit?.group === 'membership' && owner === 'other') continue;
      if (isActive || (!excluded && checked.linked.length > 0) || (excluded && hit?.group === 'membership')) {
        hit = {
          key: checked.key,
          name: checked.name,
          group: 'membership',
          cadence: 'unknown',
          evidence: isActive ? '确认在用，续费条款待补' : '按订阅核对结果归类',
        };
        reviewId = checked.id;
        if (isActive || excluded) reviewed.set(checked.id, isActive ? 'active' : 'paused');
      }
    }
    if (!hit) continue;
    const id = plan?.id ?? reviewId ?? currency + '-' + hit.key;
    const s = series.get(id) ?? create(id, hit);
    s.rows.push(m);
    owners.set(e.id, id);
    if (e.date > recentStart) {
      s.recent += m.cost;
      s.recentCount++;
    }
  }
  for (const s of series.values()) {
    infer(s, day);
    const mark = reviewed.get(s.id);
    if (mark) {
      s.state = mark === 'active' ? 'review' : 'paused';
      s.next = undefined;
      s.nextReserve = undefined;
    }
  }
  for (const [id, p] of known) {
    const s = series.get(id) ?? create(id, { key: id, name: p.name, group: p.group, cadence: 'unknown', evidence: '手动计划' });
    applyPlan(s, p);
    if (p.end && p.end <= day) s.state = 'paused';
  }
  const push = (s: Series, date: string, amount: number, reserve = false) => {
    if (date <= day || date > last || (s.plan?.end && date > s.plan.end)) return;
    due.push({ id: s.id, name: s.name, amount, date, group: s.group, reserve, source: s.source });
    if (date >= first) s.annual += amount;
  };
  // The subscription engine is authoritative for manually maintained services. Imported historical mirrors never generate a second bill.
  const covered = new Set<string>();
  const normalize = (s: string) => s.toLowerCase().replace(/[\s（）()·-]/g, '');
  for (const sub of subscriptions) {
    if (sub.id.startsWith('qianji-periodic-')) continue;
    if (sub.proxy) continue;
    const events = cashChargesBetween(sub, addDays(day, 1), last, day).filter((x) => x.currency === currency && x.amount > 0);
    if (!events.length) continue;
    const id = 'native-' + sub.id;
    const s = create(id, { key: id, name: sub.name, group: 'membership', cadence: 'unknown', evidence: '订阅续费规则' });
    s.state = 'scheduled';
    s.source = 'subscription';
    s.next = events[0].date;
    s.amount = cents(events[0].amount);
    for (const event of events) push(s, event.date, cents(event.amount));
    covered.add(normalize(sub.name));
  }
  for (const s of series.values()) {
    if (s.source === 'subscription') continue;
    if (covered.has(normalize(s.name))) {
      s.state = 'paused';
      s.evidence = '已由同名订阅安排扣款';
      continue;
    }
    if (s.plan) {
      if (s.state === 'paused') continue;
      const recorded = new Set(s.rows.filter((r) => r.cost > 0).map((r) => r.entry.date.slice(0, 7)));
      const dates = planOccurrences(s.plan, day, recorded);
      const reserve = s.state === 'allowance';
      s.next = reserve ? undefined : dates[0];
      s.nextReserve = reserve ? dates[0]?.slice(0, 7) : undefined;
      for (const d of dates) push(s, d, s.amount, reserve);
      continue;
    }
    if (s.state === 'allowance') {
      for (let i = 0; i < 12; i++) {
        const d = addMonths(first, i);
        const amount = Math.round((s.recent * (i + 1)) / 12) - Math.round((s.recent * i) / 12);
        push(s, d, amount, true);
      }
    } else if (s.state === 'scheduled' && s.next) {
      const anchor = s.next;
      const offset = Math.max(0, Math.floor(monthDistance(anchor, day) / s.interval));
      s.next = undefined;
      for (let i = offset; i <= offset + 14; i++) {
        const date = addMonths(anchor, i * s.interval);
        if (date > last) break;
        if (date <= day) continue;
        s.next ??= date;
        push(s, date, s.amount);
      }
    }
  }
  due.sort((a, b) => a.date.localeCompare(b.date));
  const list = [...series.values()].sort((a, b) => b.annual - a.annual || b.recent - a.recent || (b.last?.date ?? '').localeCompare(a.last?.date ?? ''));
  const monthsAhead = Array.from({ length: 12 }, (_, i) => {
    const month = addMonths(first, i).slice(0, 7);
    const events = due.filter((x) => x.date.startsWith(month));
    const scheduled = events.filter((x) => !x.reserve).reduce((n, x) => n + x.amount, 0);
    const allowances = events.filter((x) => x.reserve).reduce((n, x) => n + x.amount, 0);
    return { month, events, scheduled, allowances, total: scheduled + allowances };
  });
  const scheduled = monthsAhead.reduce((n, m) => n + m.scheduled, 0);
  const allowances = monthsAhead.reduce((n, m) => n + m.allowances, 0);
  const paidInWindow = rows.filter((m) => m.entry.date > recentStart && (m.treatment === 'spend' || m.treatment === 'refund'));
  const included = new Set(list.filter((s) => s.annual > 0).map((s) => s.id));
  const coveredAmount = paidInWindow.filter((m) => included.has(owners.get(m.entry.id) ?? '')).reduce((v, m) => v + m.cost, 0);
  const actualYear = paidInWindow.reduce((v, m) => v + m.cost, 0);
  const mortgage = list.find((s) => s.key === 'mortgage' && s.state === 'review' && !s.plan);
  const scenarios = list
    .filter((s) => s.state === 'review' && s.amount > 0 && ['mortgage', 'broadband', 'baby-formula', 'diapers', 'childcare-allowance'].includes(s.key))
    .map((s) => ({
      id: s.id,
      name: s.name,
      annual: s.key === 'mortgage' ? s.amount * 12 : s.key === 'broadband' ? s.amount : s.recent,
    }))
    .filter((s) => s.annual > 0);
  return {
    first,
    last,
    months: monthsAhead,
    series: list,
    owners,
    due,
    scheduled,
    allowances,
    total: scheduled + allowances,
    scenarios,
    mortgage,
    actualYear,
    coveredAmount,
  };
}
