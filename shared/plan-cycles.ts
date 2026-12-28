import type { CashPlan } from './asset-ledger.ts';
import { addDays, addMonths, diffDays } from './billing.ts';
import type { Movement } from './cash-flow.ts';

export const monthDistance = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
export const forecastStart = (day: string) => addMonths(day.slice(0, 7) + '-01', 1);
export const shiftMonth = (month: string, n: number) => addMonths(month.slice(0, 7) + '-01', n).slice(0, 7);
const validInterval = (n: number) => Number.isSafeInteger(n) && n >= 1 && n <= 120;

/** Advance an existing phase into the next full-month horizon. */
export function upcomingMonth(first: string, interval: number, anchor?: string) {
  const start = first.slice(0, 7);
  if (!anchor || !validInterval(interval)) return start;
  return shiftMonth(anchor, Math.max(0, Math.ceil(monthDistance(anchor, start) / interval)) * interval);
}

export function reserveInterval(p: CashPlan) {
  // Version 7 wrote reserveMonth only for annual payments.
  return p.reserveMonth && !p.reserveStart && p.intervalMonths === 1 ? 12 : p.intervalMonths;
}

export function reserveAnchor(p: CashPlan, first: string) {
  if (p.reserveStart) return p.reserveStart;
  if (p.reserveMonth) return first.slice(0, 4) + '-' + String(p.reserveMonth).padStart(2, '0');
  if (p.next) return p.next.slice(0, 7);
  // API clients may specify an interval alone. Use a stable phase when the page is reloaded.
  return p.intervalMonths > 1 && p.updatedAt && /^\d{4}-(0[1-9]|1[0-2])-/u.test(p.updatedAt) ? shiftMonth(p.updatedAt, 1) : first.slice(0, 7);
}

/** The editor, calendar and cash-flow totals share exactly the same occurrences.
 * Reserve dates are internal month keys. Only scheduled events have a charge day. */
export function planOccurrences(p: CashPlan, day: string, recorded = new Set<string>()) {
  const first = forecastStart(day),
    last = addDays(addMonths(first, 12), -1);
  const dates: string[] = [];
  if (p.mode === 'paused' || !validInterval(p.intervalMonths)) return dates;
  if (p.mode === 'allowance') {
    const step = reserveInterval(p);
    const anchor = upcomingMonth(first, step, reserveAnchor(p, first)) + '-01';
    for (let i = 0; i < 12; i += step) {
      const d = addMonths(anchor, i);
      if (d > last || (p.end && d > p.end)) break;
      dates.push(d);
    }
  } else if (p.next) {
    const offset = Math.max(0, Math.floor(monthDistance(p.next, day) / p.intervalMonths));
    for (let i = offset; i <= offset + 14; i++) {
      const date = addMonths(p.next, i * p.intervalMonths);
      if (date > last || (p.end && date > p.end)) break;
      if (date > day && !recorded.has(date.slice(0, 7))) dates.push(date);
    }
  }
  return dates;
}

export function planEstimate(p: CashPlan, day: string, recorded?: Set<string>) {
  const first = forecastStart(day);
  const dates = planOccurrences(p, day, recorded).filter((d) => d >= first);
  const unit = Math.round(p.amount * 100);
  return { dates, annual: dates.length * unit, monthly: Math.round((dates.length * unit) / 12), unit };
}

export interface CycleHint {
  interval: number;
  count: number;
  first: string;
  last: string;
  amount: number;
  missed: number;
  source: 'date' | 'note';
}

export function declaredInterval(text: string) {
  const match = text.match(/(?:每|包|一次付|续费|预付|缴费|付费|支付)\s*(\d{1,3})\s*个?月|(?:^|\D)(\d{1,3})\s*个月|包月\s*[x×*]\s*(\d{1,3})(?!\d)/i);
  const months = match?.slice(1).find(Boolean);
  if (months) return validInterval(Number(months)) ? Number(months) : undefined;
  if (/半年(?:付|缴|交|卡|费)|每半年|半年度|包半年/.test(text)) return 6;
  if (/季度?(?:付|缴|交|卡|费)|每季度?|包季|三个月/.test(text)) return 3;
  if (/每两月|每两个月|双月(?:付|缴|交)/.test(text)) return 2;
  if (/每年|包年|一年一[付缴交]|年度?(?:付|缴|交|卡|费)/.test(text)) return 12;
  if (/每月|包月|月(?:付|缴|交|租|卡|费)/.test(text)) return 1;
}

/** Look at the latest run, so a price or billing change years ago cannot dictate a new period.
 * A hint never activates a charge or links an unrelated payment. A review-only
 * row can suggest spacing but must remain outside automatic projections. */
export function cycleHint(rows: Movement[]): CycleHint | undefined {
  const refunded = new Set(rows.filter((r) => r.original && r.cost < 0).map((r) => r.original!.id));
  const paid = rows
    .filter((r) => r.entry.kind === 'expense' && r.cost > 0 && (r.treatment === 'spend' || r.treatment === 'review') && !refunded.has(r.entry.id))
    .sort((a, b) => a.entry.date.localeCompare(b.entry.date));
  const latest = paid.at(-1);
  if (!latest) return;
  const last = latest.entry.date;
  const noted = declaredInterval(latest.entry.reviewNote ?? '') ?? declaredInterval(latest.entry.note ?? '');
  const result = (interval: number, count: number, missed: number, source: CycleHint['source']): CycleHint => ({
    interval,
    count,
    first: paid[paid.length - count].entry.date,
    last,
    amount: latest.cost,
    missed,
    source,
  });
  if (noted) return result(noted, 1, 0, 'note');
  if (paid.length < 3) return;
  // Some months contain many independent purchases. A gap between the last two
  // such purchases does not establish a payment cycle.
  const window = paid.slice(-10);
  if (window.length >= 6 && new Set(window.map((r) => r.entry.date.slice(0, 7))).size < window.length * 0.6) return;
  const possible = new Set<number>();
  for (let i = 1; i <= Math.min(4, paid.length - 1); i++) {
    const d = diffDays(paid[paid.length - i - 1].entry.date, paid[paid.length - i].entry.date);
    const interval = Math.round(d / 30.4375);
    if (validInterval(interval)) possible.add(interval);
  }
  let best: CycleHint | undefined;
  for (const step of possible) {
    const tolerance = step === 1 ? 9 : step <= 3 ? 16 : step <= 6 ? 23 : 40;
    let count = 1,
      missed = 0;
    for (let i = paid.length - 2; i >= 0 && count < 16; i--) {
      const a = paid[i].entry.date,
        b = paid[i + 1].entry.date;
      const near = (n: number) => Math.abs(diffDays(addMonths(a, n), b)) <= tolerance;
      if (!near(step)) {
        if (!missed && count > 1 && near(2 * step)) missed++;
        else break;
      }
      count++;
    }
    if (count < 3 || count - missed < 3) continue;
    const part = paid.slice(-count);
    const amounts = part.map((r) => r.cost);
    if (Math.max(...amounts) > Math.min(...amounts) * 2.2) continue;
    // Require a corroborated latest run for unusual intervals. A pair of gaps
    // over several years is weak evidence of a 7, 11, or 13 month contract.
    if (![1, 2, 3, 4, 6, 12, 24, 36].includes(step) && count - missed < 5) continue;
    if (!best || count - missed > best.count - best.missed) best = result(step, count, missed, 'date');
  }
  return best;
}
