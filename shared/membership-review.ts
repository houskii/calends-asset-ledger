import type { CashPlan, LedgerEntry } from './asset-ledger.ts';
import { byTime, cents } from './cash-flow.ts';
import { membershipClue, type ServiceClue } from './membership-discovery.ts';
import type { Subscription } from './types.ts';

export const membershipDecisions = ['active', 'ended', 'once', 'other', 'unsure', 'linked'] as const;
export type MembershipDecision = (typeof membershipDecisions)[number];
export interface MembershipReview {
  id: string;
  decision: MembershipDecision;
  label?: string;
  target?: string;
  lastEntry?: string;
  updatedAt?: string;
}
const goodId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(s);
export function cleanMembershipReview(input: unknown, now = new Date().toISOString()): MembershipReview {
  const r = input as Partial<MembershipReview> | null;
  if (
    !r ||
    !goodId(r.id) ||
    !r.decision ||
    !membershipDecisions.includes(r.decision) ||
    (r.label != null && (typeof r.label !== 'string' || r.label.trim().length > 100 || !r.label.trim())) ||
    (r.lastEntry != null && !goodId(r.lastEntry)) ||
    (r.decision === 'linked' ? !goodId(r.target) || r.target === r.id : r.target != null)
  )
    throw new Error('Invalid membership review');
  return {
    id: r.id,
    decision: r.decision,
    ...(r.label ? { label: r.label.trim() } : {}),
    ...(r.target ? { target: r.target } : {}),
    ...(r.lastEntry ? { lastEntry: r.lastEntry } : {}),
    updatedAt: now,
  };
}
export function validateReviews(items: MembershipReview[]) {
  const seen = new Map(items.map((i) => [i.id, i]));
  if (seen.size !== items.length) throw new Error('Duplicate membership review');
  for (const i of items) if (i.target && seen.get(i.target)?.target) throw new Error('Chained service links are not supported');
  return items;
}
export interface MembershipCase extends ServiceClue {
  id: string;
  currency: string;
  rows: LedgerEntry[];
  linked: string[];
  latest?: LedgerEntry;
  plan?: CashPlan;
  native?: Subscription;
  review?: MembershipReview;
  state: 'pending' | Exclude<MembershipDecision, 'linked'>;
  newCharge: boolean;
}
export const normalizeService = (value: string) => value.toLowerCase().replace(/[\s（）()·-]/g, '');
function serviceId(currency: string, key: string, entry: LedgerEntry) {
  const id = currency + '-' + key;
  // Very long external IDs already have a globally unique ledger namespace.
  return id.length <= 120 ? id : entry.id;
}
function freshPlan(p: CashPlan, day: string) {
  return p.mode !== 'paused' && (!p.end || p.end > day);
}
const normalRank = { service: 0, anonymous: 1, possible: 2, reference: 3 };

// Full history, all currencies. Same-price charges are evidence, never identity.
// An item without a product name keeps its own ID until the owner links it.
export function membershipInbox(entries: LedgerEntry[], plans: CashPlan[], subs: Subscription[], reviews: MembershipReview[], day: string) {
  const cases = new Map<string, MembershipCase>();
  const byId = new Map(reviews.map((r) => [r.id, r]));
  const managed = new Map(plans.filter((p) => p.group === 'membership').map((p) => [p.id, p]));
  const manual = new Map(plans.map((p) => [p.id, p]));
  const titles = new Map<string, string[]>();
  for (const p of managed.values()) {
    const k = p.currency + '|' + normalizeService(p.name);
    titles.set(k, [...(titles.get(k) ?? []), p.id]);
  }
  function make(id: string, currency: string, clue: ServiceClue) {
    const existing = cases.get(id);
    if (existing) return existing;
    const item: MembershipCase = { ...clue, id, currency, rows: [], linked: [], state: 'pending', newCharge: false, review: byId.get(id) };
    cases.set(id, item);
    return item;
  }
  const refunds = new Map<string, LedgerEntry[]>();
  const source = new Map<string, MembershipCase>();
  for (const e of entries) {
    if (e.date > day) continue;
    if ((e.kind === 'refund' || e.kind === 'reimbursement') && e.relatedEntryId) {
      refunds.set(e.relatedEntryId, [...(refunds.get(e.relatedEntryId) ?? []), e]);
      continue;
    }
    const assigned = e.planId ? managed.get(e.planId) : undefined;
    const clue = membershipClue(e);
    if (!clue && !assigned) continue;
    if (e.kind !== 'expense' && !clue) continue;
    const hint = clue ?? ({ key: assigned!.id, lane: 'unknown', bucket: 'service', why: 'plan', name: assigned!.name } as const);
    const matched = hint.bucket === 'service' ? titles.get(e.currency + '|' + normalizeService(hint.name)) : undefined;
    const raw = serviceId(e.currency, hint.key, e);
    const id = assigned?.currency === e.currency ? assigned.id : matched?.length === 1 && !manual.has(raw) && !byId.has(raw) ? matched[0] : raw;
    const item = make(id, e.currency, hint);
    item.rows.push(e);
    source.set(e.id, item);
  }
  for (const p of plans) {
    if (!managed.has(p.id) && !cases.has(p.id)) continue;
    const item = make(p.id, p.currency, { key: p.id, name: p.name, lane: 'unknown', bucket: 'service', why: 'plan' });
    if (item.currency !== p.currency) continue;
    item.plan = p;
    item.name = p.name;
    item.bucket = 'service';
  }
  for (const sub of subs) {
    if (sub.id.startsWith('qianji-periodic-') || sub.proxy) continue;
    const same = [...cases.values()].filter((c) => !c.native && c.currency === sub.currency && normalizeService(c.name) === normalizeService(sub.name));
    const item =
      same.length === 1 ? same[0] : make('native-' + sub.id, sub.currency, { key: sub.id, name: sub.name, lane: 'unknown', bucket: 'service', why: 'native' });
    item.native = sub;
  }
  for (const item of cases.values()) {
    const parent = item.review?.target ? cases.get(item.review.target) : undefined;
    if (!parent || parent.currency !== item.currency || parent.review?.target || item.plan || item.native) continue;
    parent.rows.push(...item.rows);
    parent.linked.push(item.id);
    for (const e of item.rows) source.set(e.id, parent);
    cases.delete(item.id);
  }
  for (const [original, returns] of refunds) {
    const item = source.get(original);
    if (!item) continue;
    for (const e of returns)
      if (e.currency === item.currency) {
        item.rows.push(e);
        source.set(e.id, item);
      }
  }
  for (const x of cases.values()) {
    x.rows.sort((a, b) => byTime(b, a));
    x.latest = x.rows.find((e) => e.kind === 'expense');
    const r = x.review;
    if (r?.label && !x.plan && !x.native) x.name = r.label;
    const decision = r?.decision === 'linked' ? undefined : r?.decision;
    const terminal = decision === 'ended' || decision === 'once' || decision === 'other';
    x.newCharge = !!(terminal && x.latest && x.latest.id !== r?.lastEntry);
    if (x.native) x.state = x.native.status === 'active' || x.native.status === 'trial' ? 'active' : 'ended';
    else if (x.newCharge) x.state = 'pending';
    else if (decision === 'unsure') x.state = 'unsure';
    else if (x.plan && freshPlan(x.plan, day)) x.state = 'active';
    else if (decision) x.state = decision;
    else if (x.plan) x.state = 'ended';
    else x.state = decision ?? 'pending';
  }
  const items = [...cases.values()].sort(
    (a, b) =>
      Number(b.newCharge) - Number(a.newCharge) ||
      normalRank[a.bucket] - normalRank[b.bucket] ||
      (b.latest?.date ?? '').localeCompare(a.latest?.date ?? '') ||
      a.name.localeCompare(b.name),
  );
  return { items, source };
}

export function reviewCost(item: MembershipCase) {
  return item.rows.reduce(
    (n, e) => n + (e.kind === 'expense' ? cents(e.amount) : e.relatedEntryId && (e.kind === 'refund' || e.kind === 'reimbursement') ? -cents(e.amount) : 0),
    0,
  );
}
