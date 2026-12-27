import { isDeviceExit, isDeviceUse, type Asset, type DeviceState, type DeviceUse, type LedgerEntry } from './asset-ledger.ts';
import { cents } from './cash-flow.ts';
import { stateFromNote } from './device-evidence.ts';
import { isDeviceBucket, type DevicePurchase } from './devices.ts';
import type { Position } from './valuation.ts';

export function deviceStatus(a: Asset) {
  if (a.excluded) return 'excluded';
  if (a.status === 'sold') return 'sold';
  if (a.status === 'closed') return isDeviceExit(a.deviceState) ? a.deviceState : 'excluded';
  return isDeviceUse(a.deviceState) ? a.deviceState : 'in-use';
}

export function reviewedState(a: Asset, next: DeviceState): Asset {
  if (a.kind !== 'digital' || isDeviceBucket(a)) throw new Error('Expected an individual device');
  return {
    ...a,
    status: isDeviceExit(next) ? 'closed' : 'active',
    deviceState: next,
    excluded: false,
    salePrice: undefined,
    ...(isDeviceExit(next) ? { deviceHostId: '' } : {}),
  };
}

/** Explicit states take precedence. Only exact status notes are candidates for
 * one-time correction, and a recorded sale or linked receipt is never rewritten. */
export function annotatedDevice(a: Asset, purchases: LedgerEntry[], hasReceipt: boolean): Asset | undefined {
  if (a.kind !== 'digital' || a.excluded || a.provisional || a.deviceState || isDeviceBucket(a) || hasReceipt || a.salePrice || a.status === 'closed') return;
  const states = new Set([a.note, a.name, ...purchases.flatMap((x) => [x.deviceNote, x.note])].map(stateFromNote).filter((s): s is DeviceState => !!s));
  if (states.size !== 1) return;
  const next = [...states][0];
  if (a.status === 'sold' && (!isDeviceExit(next) || a.salePrice !== 0)) return;
  const source = purchases.length === 1 ? purchases[0] : undefined;
  const name = stateFromNote(a.name) ? [source?.deviceModel, source?.note, source?.subcategory].find((t) => t?.trim() && !stateFromNote(t)) : a.name;
  if (!name) return;
  return reviewedState({ ...a, name }, next);
}

export function liveDevice(a?: Asset): a is Asset & { kind: 'digital' } {
  return !!a && a.kind === 'digital' && !a.excluded && !a.provisional && a.status !== 'sold' && a.status !== 'closed' && !isDeviceBucket(a);
}
/** Grouping is a display relationship. No purchase moves to a different owner,
 * no income is synthesized, and every member remains a single portfolio position. */
export function reconcileSets(previous: Asset[], assets: Asset[]) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const old = new Map(previous.map((a) => [a.id, a]));
  return assets.map((a) => {
    if (!a.deviceHostId) return a;
    const host = byId.get(a.deviceHostId);
    if (!liveDevice(a) || !liveDevice(host)) {
      if (old.get(a.id)?.deviceHostId === a.deviceHostId) {
        const copy = { ...a };
        delete copy.deviceHostId;
        return copy;
      }
      throw new Error('A device set needs an active host and component');
    }
    if (host.id === a.id || host.deviceHostId || host.currency !== a.currency) throw new Error('Invalid device set');
    if (old.get(a.id)?.deviceHostId && old.get(a.id)?.deviceHostId !== a.deviceHostId) throw new Error('Remove the component from its first set');
    return a;
  });
}

export function setComponents(assets: Asset[], hostId: string, parts: string[]) {
  const members = new Set(parts);
  const host = assets.find((a) => a.id === hostId);
  if (!liveDevice(host) || host.deviceHostId || members.has(hostId) || members.size !== parts.length) throw new Error('Invalid device selection');
  if (parts.some((id) => !assets.some((a) => a.id === id))) throw new Error('Missing device');
  const changed = assets.flatMap((a) => {
    if (members.has(a.id)) return a.deviceHostId === hostId ? [] : [{ ...a, deviceHostId: hostId }];
    return a.deviceHostId === hostId ? [{ ...a, deviceHostId: '' }] : [];
  });
  const byId = new Map(changed.map((a) => [a.id, a]));
  reconcileSets(
    assets,
    assets.map((a) => byId.get(a.id) ?? a),
  );
  return changed;
}

export function setSummary(positions: Position[]) {
  let priced = 0,
    value = 0,
    cost = 0,
    withCost = 0,
    capacity = 0,
    drives = 0;
  const seen = new Set<string>();
  for (const p of positions) {
    const a = p.asset;
    if (!liveDevice(a) || seen.has(a.id) || p.issue === 'purchase-review' || p.issue === 'excluded') continue;
    seen.add(a.id);
    if (!p.issue && p.value != null) {
      value += p.value;
      priced++;
    }
    if (a.costBasis != null) {
      cost += cents(a.costBasis);
      withCost++;
    }
    if (a.driveTB) {
      drives += a.quantity ?? 1;
      capacity += a.driveTB * (a.quantity ?? 1);
    }
  }
  return { count: seen.size, priced, value: priced ? value : undefined, cost: withCost ? cost : undefined, withCost, capacity, drives };
}

export function groupedDevices(positions: Position[], assigned: Map<string, DevicePurchase[]>) {
  const items = positions.filter((p) => liveDevice(p.asset) && p.issue !== 'purchase-review' && p.issue !== 'excluded');
  return items.flatMap((host) => {
    const a = host.asset!;
    if (a.deviceHostId) return [];
    const parts = items.filter((p) => p.asset?.deviceHostId === a.id);
    const originals = assigned.get(a.id) ?? [];
    if (!parts.length && !(a.deviceCategory === 'computer' && originals.length > 1)) return [];
    return [{ host, parts, originals, ...setSummary([host, ...parts]) }];
  });
}

export function compatiblePart(host: Asset, part: Asset) {
  if (
    !liveDevice(host) ||
    !liveDevice(part) ||
    host.id === part.id ||
    host.currency !== part.currency ||
    (host.owner && part.owner && host.owner !== part.owner)
  )
    return false;
  if (host.deviceCategory === 'storage') return !!part.driveTB || /硬盘|ssd|nvme/i.test(part.name);
  if (host.deviceCategory === 'computer') return part.deviceCategory === 'computer' || !!part.driveTB;
  return host.deviceCategory === part.deviceCategory;
}
export function defaultUse(a: Asset): DeviceUse {
  return isDeviceUse(a.deviceState) ? a.deviceState : 'in-use';
}
