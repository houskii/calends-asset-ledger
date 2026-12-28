import { membershipInbox, cleanMembershipReview, validateReviews, type MembershipReview } from '../shared/membership-review.ts';
import {
  cleanAsset,
  cleanLedgerEntry,
  cleanPlan,
  summarizeAssetLedger,
  type Asset,
  type AssetLedgerSummary,
  type CashPlan,
  type LedgerEntry,
} from '../shared/asset-ledger.ts';
import type { AppState } from '../shared/types.ts';
import { movements } from '../shared/cash-flow.ts';
import { eligibleSales } from '../shared/device-review.ts';
import { isDeviceBucket } from '../shared/devices.ts';
import { reconcileSets } from '../shared/device-life.ts';
import { cleanSalary, type SalaryProfile } from '../shared/pressure.ts';
import type { Env } from './env.ts';
import { loadState, RevConflictError, saveLedgerEdit } from './store.ts';

export interface AssetLedgerSnapshot {
  assets: Asset[];
  entries: LedgerEntry[];
  plans: CashPlan[];
  membershipReviews: MembershipReview[];
  salaryProfile?: SalaryProfile;
  summary: AssetLedgerSummary;
  rev?: number;
}

interface ImportBody {
  assets?: unknown;
  entries?: unknown;
  plans?: unknown;
  membershipReviews?: unknown;
  salaryProfile?: unknown;
  mode?: unknown;
  expectedRev?: unknown;
  /** An explicit review is allowed to change the owner's annotations. Reimports preserve them. */
  review?: boolean;
}

function merge<T extends { id: string }>(current: T[], raw: unknown, clean: (x: unknown) => T, replace: boolean, reconcile?: (x: T, prev: T) => T) {
  if (raw === undefined) return current;
  if (!Array.isArray(raw)) throw new Error('expected an array');
  const incoming = raw.map((x) => clean(x));
  if (new Set(incoming.map((x) => x.id)).size !== incoming.length) throw new Error('duplicate id');
  const map = new Map((replace ? [] : current).map((x) => [x.id, x]));
  for (const item of incoming) {
    const prev = map.get(item.id);
    map.set(item.id, prev && reconcile ? reconcile(item, prev) : item);
  }
  return [...map.values()];
}

export function assetLedgerState(state: AppState): AssetLedgerSnapshot {
  const assets = state.assets ?? [];
  const entries = state.ledgerEntries ?? [];
  return {
    assets,
    entries,
    plans: state.cashPlans ?? [],
    membershipReviews: state.membershipReviews ?? [],
    salaryProfile: state.salaryProfile,
    summary: summarizeAssetLedger(entries, assets),
    rev: state.rev,
  };
}

export async function readAssetLedger(env: Env) {
  return assetLedgerState(await loadState(env));
}

// Only check devices touched by this review. Legacy groups, unrelated assets and
// a full backup restore must not acquire new constraints on their historical rows.
function checkDeviceLinks(state: AppState, assets: Asset[], entries: LedgerEntry[], raw: ImportBody) {
  const before = new Map((state.ledgerEntries ?? []).map((e) => [e.id, e]));
  const devices = new Map(assets.filter((a) => a.kind === 'digital' && !isDeviceBucket(a)).map((a) => [a.id, a]));
  const touched = new Set((raw.assets as Asset[] | undefined)?.map((a) => a.id));
  for (const e of (raw.entries as LedgerEntry[] | undefined) ?? []) {
    const old = before.get(e.id)?.assetId;
    if (old) touched.add(old);
    if (e.assetId) touched.add(e.assetId);
    if (old && e.assetId && old !== e.assetId && devices.has(old)) throw new Error('Unlink the entry from its device first');
  }
  if (![...touched].some((id) => devices.has(id))) return;
  const rows = movements(entries);
  for (const id of touched) {
    const asset = devices.get(id);
    if (!asset) continue;
    const linked = rows.filter((m) => m.entry.assetId === id);
    const sales = linked.filter((m) => m.treatment === 'sale');
    if (!sales.length) continue;
    const first = linked.reduce((day, m) => {
      const time = m.entry.date + (m.entry.time ?? '');
      return (m.treatment === 'capital' || m.treatment === 'spend') && m.cost > 0 && time > day ? time : day;
    }, asset.acquiredOn ?? '');
    if (asset.status !== 'sold' || sales.length > 1 || !eligibleSales(sales, first, asset.currency, id).length)
      throw new Error('Check sale date, currency and device status');
  }
}

export function prepareFinanceEdit(state: AppState, raw: ImportBody): Partial<AppState> {
  if (
    !raw ||
    (raw.mode !== undefined && raw.mode !== 'merge' && raw.mode !== 'replace') ||
    (raw.assets === undefined && raw.entries === undefined && raw.plans === undefined && raw.membershipReviews === undefined && raw.salaryProfile === undefined)
  )
    throw new Error('missing or invalid ledger data');
  if (raw.review && raw.mode === 'replace') throw new Error('review cannot replace a ledger');
  if (raw.expectedRev !== undefined && state.rev !== raw.expectedRev) throw new RevConflictError();
  const replace = raw.mode === 'replace';
  const previous = state.assets ?? [];
  const requests = new Map((Array.isArray(raw.assets) ? raw.assets : []).map((a) => [a?.id, a]));
  const merged = merge(previous, raw.assets, cleanAsset, replace, (item, old) => {
    if (item.kind !== 'digital' || old.kind !== 'digital') return item;
    const request = requests.get(item.id);
    if (old.deviceHostId && !Object.hasOwn(request, 'deviceHostId')) item.deviceHostId = old.deviceHostId;
    if (old.deviceState && !Object.hasOwn(request, 'deviceState') && old.status === item.status && !item.excluded) item.deviceState = old.deviceState;
    return item;
  });
  const assets = raw.assets === undefined ? previous : reconcileSets(replace ? [] : previous, merged);
  // Only explicit reviews may change local selections. An empty string clears
  // one field, whereas omission (including older clients) preserves it.
  const described = new Set<string>();
  const modeled = new Set<string>();
  if (raw.review && Array.isArray(raw.entries)) {
    for (const e of raw.entries) {
      if (e && typeof e.deviceNote === 'string') described.add(e.id);
      if (e && typeof e.deviceModel === 'string') modeled.add(e.id);
    }
  }
  const ledgerEntries = merge(state.ledgerEntries ?? [], raw.entries, cleanLedgerEntry, replace, (item, prev) => {
    if (prev.source !== 'qianji') return item;
    if (raw.review)
      return cleanLedgerEntry({
        ...prev,
        treatment: item.treatment,
        reviewNote: item.reviewNote,
        deviceNote: described.has(item.id) ? item.deviceNote : prev.deviceNote,
        deviceModel: modeled.has(item.id) ? item.deviceModel : prev.deviceModel,
        assetId: item.assetId,
        planId: item.planId,
      });
    return {
      ...item,
      createdAt: prev.createdAt,
      treatment: prev.treatment ?? item.treatment,
      reviewNote: prev.reviewNote ?? item.reviewNote,
      deviceNote: prev.deviceNote,
      deviceModel: prev.deviceModel,
      assetId: prev.assetId ?? item.assetId,
      planId: prev.planId ?? item.planId,
    };
  });
  const cashPlans = merge(state.cashPlans ?? [], raw.plans, cleanPlan, replace);
  let membershipReviews: MembershipReview[] | undefined;
  if (raw.membershipReviews !== undefined) {
    if (!raw.review || raw.expectedRev == null || !Array.isArray(raw.membershipReviews) || raw.membershipReviews.length !== 1)
      throw new Error('Review a single service with its current revision');
    const incoming = cleanMembershipReview(raw.membershipReviews[0]);
    const before = state.membershipReviews ?? [];
    const unlinking = before.some((r) => r.id === incoming.id && r.target);
    if (unlinking && incoming.decision !== 'unsure') throw new Error('Detach the source first');
    const queue = membershipInbox(
      state.ledgerEntries ?? [],
      state.cashPlans ?? [],
      state.subscriptions,
      unlinking ? before.filter((r) => r.id !== incoming.id) : before,
      '9999-12-31',
    );
    const current = queue.items.find((x) => x.id === incoming.id);
    if (!current || current.native || (!unlinking && incoming.lastEntry !== current.latest?.id)) throw new Error('Check the latest payment before saving');
    if (incoming.target) {
      const target = queue.items.find((x) => x.id === incoming.target);
      if (!target || current.plan || current.linked.length || current.currency !== target.currency || target.native)
        throw new Error('Invalid service selection');
    }
    membershipReviews = validateReviews(merge(state.membershipReviews ?? [], [incoming], cleanMembershipReview, false));
  }
  if (raw.review) checkDeviceLinks(state, assets, ledgerEntries, raw);
  const bound = new Set<string>();
  for (const a of assets) {
    if (!a.accountId || !['cash', 'liability', 'investment', 'receivable'].includes(a.kind)) continue;
    const key = a.currency + '\0' + a.accountId;
    if (bound.has(key)) throw new Error('duplicate account balance');
    bound.add(key);
  }
  return {
    ...(raw.assets !== undefined ? { assets } : {}),
    ...(raw.entries !== undefined ? { ledgerEntries } : {}),
    ...(membershipReviews ? { membershipReviews } : {}),
    ...(raw.plans !== undefined ? { cashPlans } : {}),
    ...(raw.salaryProfile !== undefined ? { salaryProfile: cleanSalary(raw.salaryProfile) } : {}),
  };
}

export async function importAssetLedger(env: Env, raw: ImportBody) {
  const state = await loadState(env);
  const patch = prepareFinanceEdit(state, raw);
  const { rev } = await saveLedgerEdit(env, patch, [], [], state.rev);
  return assetLedgerState({ ...state, ...patch, rev });
}

export async function putAssetLedgerEntry(env: Env, raw: unknown) {
  return importAssetLedger(env, { entries: [raw] });
}

export async function putAsset(env: Env, raw: unknown) {
  return importAssetLedger(env, { assets: [raw] });
}

export async function deleteAssetLedgerEntry(env: Env, id: string) {
  const state = await loadState(env);
  const ledgerEntries = (state.ledgerEntries ?? []).filter((e) => e.id !== id);
  const { rev } = await saveLedgerEdit(env, { ledgerEntries }, [], [], state.rev);
  return assetLedgerState({ ...state, ledgerEntries, rev });
}

export async function deleteAsset(env: Env, id: string) {
  const state = await loadState(env);
  const previous = state.assets ?? [];
  const assets = reconcileSets(
    previous,
    previous.filter((a) => a.id !== id),
  );
  const { rev } = await saveLedgerEdit(env, { assets }, [], [], state.rev);
  return assetLedgerState({ ...state, assets, rev });
}
