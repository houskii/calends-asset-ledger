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
import type { Env } from './env.ts';
import { loadState, RevConflictError, saveLedgerEdit } from './store.ts';

export interface AssetLedgerSnapshot {
  assets: Asset[];
  entries: LedgerEntry[];
  plans: CashPlan[];
  summary: AssetLedgerSummary;
  rev?: number;
}

interface ImportBody {
  assets?: unknown;
  entries?: unknown;
  plans?: unknown;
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
  return { assets, entries, plans: state.cashPlans ?? [], summary: summarizeAssetLedger(entries, assets), rev: state.rev };
}

export async function readAssetLedger(env: Env) {
  return assetLedgerState(await loadState(env));
}

export function prepareFinanceEdit(state: AppState, raw: ImportBody): Partial<AppState> {
  if (
    !raw ||
    (raw.mode !== undefined && raw.mode !== 'merge' && raw.mode !== 'replace') ||
    (raw.assets === undefined && raw.entries === undefined && raw.plans === undefined)
  )
    throw new Error('missing or invalid ledger data');
  if (raw.review && raw.mode === 'replace') throw new Error('review cannot replace a ledger');
  if (raw.expectedRev !== undefined && state.rev !== raw.expectedRev) throw new RevConflictError();
  const replace = raw.mode === 'replace';
  const assets = merge(state.assets ?? [], raw.assets, cleanAsset, replace);
  const ledgerEntries = merge(state.ledgerEntries ?? [], raw.entries, cleanLedgerEntry, replace, (item, prev) => {
    if (prev.source !== 'qianji') return item;
    if (raw.review) return cleanLedgerEntry({ ...prev, treatment: item.treatment, reviewNote: item.reviewNote, assetId: item.assetId, planId: item.planId });
    return {
      ...item,
      createdAt: prev.createdAt,
      treatment: prev.treatment ?? item.treatment,
      reviewNote: prev.reviewNote ?? item.reviewNote,
      assetId: prev.assetId ?? item.assetId,
      planId: prev.planId ?? item.planId,
    };
  });
  const cashPlans = merge(state.cashPlans ?? [], raw.plans, cleanPlan, replace);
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
    ...(raw.plans !== undefined ? { cashPlans } : {}),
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
  const assets = (state.assets ?? []).filter((a) => a.id !== id);
  const { rev } = await saveLedgerEdit(env, { assets }, [], [], state.rev);
  return assetLedgerState({ ...state, assets, rev });
}
