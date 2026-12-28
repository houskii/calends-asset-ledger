import type { CashPlan, LedgerEntry } from './asset-ledger.ts';
import { addMonths, diffDays } from './billing.ts';
import { cents, type Movement } from './cash-flow.ts';
import { monthDistance, reserveAnchor, reserveInterval } from './plan-cycles.ts';
import type { RecurringMatch } from './recurring-detection.ts';

function clues(e: LedgerEntry, hit?: RecurringMatch) {
  const note = (e.note ?? '').toLowerCase().replace(/[\s，。·（）()#-]/g, '');
  const keys: string[] = [];
  // Give a specific purpose precedence over a broad category such as transport.
  if (hit?.key === 'parking-pass' || hit?.key === 'parking-monthly') keys.push('purpose:parking');
  else if (hit && !hit.uncertain && hit.group !== 'routine') keys.push('purpose:' + hit.key);
  if (note.length >= 2 && !/^(?:转账|消费|付款|其他|其它|会员|充值|\d+)$/.test(note)) keys.push('note:' + note);
  if (!note && e.subcategory && e.category) keys.push('class:' + JSON.stringify([e.category, e.subcategory]));
  return keys;
}

/** Derive future links only for a uniquely matching occurrence of a confirmed
 * plan. No edits to the source, and no retroactive assignment of older prices.
 * Skips generic same-amount payments, ambiguous duplicates and refunded orders. */
export function extendPlanLinks(rows: Movement[], hits: Map<string, RecurringMatch>, known: Map<string, CashPlan>) {
  const links = new Map<string, string>();
  const refunds = new Set(rows.filter((m) => m.original && m.cost < 0).map((m) => m.original!.id));
  const paid = rows.filter((m) => m.entry.kind === 'expense' && m.treatment === 'spend' && m.cost > 0 && !refunds.has(m.entry.id));
  const overrides = new Map<string, LedgerEntry[]>();
  for (const { entry: e } of paid) {
    if (!e.planId || !known.has(e.planId)) continue;
    if (!overrides.has(e.planId)) overrides.set(e.planId, []);
    overrides.get(e.planId)!.push(e);
  }
  const matches = new Map<string, string[]>();
  for (const [id, confirmed] of overrides) {
    const p = known.get(id)!;
    if (p.mode === 'paused' || confirmed.length < 2) continue;
    const amount = cents(p.amount);
    const linked = confirmed.filter((e) => cents(e.amount) === amount && e.currency === p.currency);
    if (new Set(linked.map((e) => e.date.slice(0, 7))).size < 2) continue;
    const latest = confirmed.at(-1)!;
    const step = p.mode === 'allowance' ? reserveInterval(p) : p.intervalMonths;
    const anchor = p.mode === 'allowance' ? reserveAnchor(p, latest.date) : p.next!;
    const seen = new Set(linked.flatMap((e) => clues(e, hits.get(e.id))));
    const periods = new Map<number, string[]>();
    for (const { entry: e } of paid) {
      if (e.planId || e.treatment || e.currency !== p.currency || e.date <= latest.date || cents(e.amount) !== amount || (p.end && e.date > p.end)) continue;
      const hit = hits.get(e.id);
      if (hit && known.has(p.currency + '-' + hit.key)) continue;
      if (!clues(e, hit).some((k) => seen.has(k))) continue;
      const slot = Math.round(monthDistance(anchor, e.date) / step);
      if (slot < 0 && p.reserveStart) continue;
      const target = addMonths(anchor.slice(0, 7) + '-01', slot * step);
      const sameMonth = e.date.slice(0, 7) === target.slice(0, 7);
      if (!sameMonth) continue;
      const paidAgo = diffDays(latest.date, e.date);
      if (paidAgo < step * 20) continue;
      if (!periods.has(slot)) periods.set(slot, []);
      periods.get(slot)!.push(e.id);
    }
    for (const found of periods.values()) {
      if (found.length !== 1) continue;
      const key = found[0];
      if (!matches.has(key)) matches.set(key, []);
      matches.get(key)!.push(id);
    }
  }
  for (const [key, ids] of matches) if (ids.length === 1) links.set(key, ids[0]);
  return links;
}
