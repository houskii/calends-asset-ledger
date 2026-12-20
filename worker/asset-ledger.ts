import { cleanAsset, cleanLedgerEntry, summarizeAssetLedger, type Asset, type AssetLedgerSummary, type LedgerEntry } from '../shared/asset-ledger.ts';
import type { AppState } from '../shared/types.ts';
import type { Env } from './env.ts';
import { getKv, getRev, loadState, saveLedgerEdit } from './store.ts';

export interface AssetLedgerSnapshot {
  assets: Asset[];
  entries: LedgerEntry[];
  summary: AssetLedgerSummary;
  rev?: number;
}

function mergeById<T extends { id: string }>(current: T[], incoming: T[], mode: 'merge' | 'replace'): T[] {
  if (mode === 'replace') return incoming;
  const map = new Map(current.map((x) => [x.id, x]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export async function readAssetLedger(env: Env): Promise<AssetLedgerSnapshot> {
  const state = await loadState(env);
  const assets = state.assets ?? [];
  const entries = state.ledgerEntries ?? [];
  return { assets, entries, summary: summarizeAssetLedger(entries, assets), rev: state.rev };
}

export async function importAssetLedger(
  env: Env,
  raw: { assets?: unknown; entries?: unknown; mode?: unknown },
): Promise<AssetLedgerSnapshot> {
  if (raw.assets !== undefined && !Array.isArray(raw.assets)) throw new Error('assets must be an array');
  if (raw.entries !== undefined && !Array.isArray(raw.entries)) throw new Error('entries must be an array');
  const mode = raw.mode === 'replace' ? 'replace' : 'merge';
  const now = new Date().toISOString();
  const incomingAssets = (raw.assets ?? []).map((x) => cleanAsset(x, now));
  const incomingEntries = (raw.entries ?? []).map((x) => cleanLedgerEntry(x, now));
  if (new Set(incomingAssets.map((x) => x.id)).size !== incomingAssets.length) throw new Error('duplicate asset id');
  if (new Set(incomingEntries.map((x) => x.id)).size !== incomingEntries.length) throw new Error('duplicate ledger entry id');

  const [currentAssets, currentEntries] = await Promise.all([
    getKv<Asset[]>(env, 'assets').then((x) => x ?? []),
    getKv<LedgerEntry[]>(env, 'ledgerEntries').then((x) => x ?? []),
  ]);
  const assets = mergeById(currentAssets, incomingAssets, mode);
  const entries = mergeById(currentEntries, incomingEntries, mode);
  const expectedRev = await getRev(env);
  await saveLedgerEdit(env, { assets, ledgerEntries: entries }, [], [], expectedRev);
  return { assets, entries, summary: summarizeAssetLedger(entries, assets), rev: await getRev(env) };
}

export async function putAssetLedgerEntry(env: Env, raw: unknown): Promise<AssetLedgerSnapshot> {
  return importAssetLedger(env, { entries: [raw], mode: 'merge' });
}

export async function putAsset(env: Env, raw: unknown): Promise<AssetLedgerSnapshot> {
  return importAssetLedger(env, { assets: [raw], mode: 'merge' });
}

export async function deleteAssetLedgerEntry(env: Env, id: string): Promise<AssetLedgerSnapshot> {
  const state = await readAssetLedger(env);
  const entries = state.entries.filter((x) => x.id !== id);
  const expectedRev = await getRev(env);
  await saveLedgerEdit(env, { ledgerEntries: entries }, [], [], expectedRev);
  return { ...state, entries, summary: summarizeAssetLedger(entries, state.assets), rev: await getRev(env) };
}

export async function deleteAsset(env: Env, id: string): Promise<AssetLedgerSnapshot> {
  const state = await readAssetLedger(env);
  const assets = state.assets.filter((x) => x.id !== id);
  const expectedRev = await getRev(env);
  await saveLedgerEdit(env, { assets }, [], [], expectedRev);
  return { ...state, assets, summary: summarizeAssetLedger(state.entries, assets), rev: await getRev(env) };
}

export function assetLedgerState(state: AppState): AssetLedgerSnapshot {
  const assets = state.assets ?? [];
  const entries = state.ledgerEntries ?? [];
  return { assets, entries, summary: summarizeAssetLedger(entries, assets), rev: state.rev };
}
