import { type Asset, type LedgerEntry } from './asset-ledger.ts';
import { uid } from './billing.ts';
import { cents } from './cash-flow.ts';
import type { Position } from './valuation.ts';

export const accountName = (p: Position) => p.account || p.name;
export const quoteBefore = (p: Position) => (!p.issue && p.value != null ? p.value / 100 : undefined);

export function targets(positions: Position[], from: Position) {
  return positions
    .filter(
      (p) =>
        p.group === 'cash' &&
        p.issue !== 'excluded' &&
        accountName(p) !== accountName(from) &&
        (p.account || !positions.some((other) => other.account === p.name)),
    )
    .sort((a, b) => Number(!!a.issue) - Number(!!b.issue) || (b.value ?? 0) - (a.value ?? 0));
}
export function sameTransfer(a: LedgerEntry, b: LedgerEntry) {
  return (
    a.kind === 'transfer' &&
    b.kind === 'transfer' &&
    a.date === b.date &&
    a.currency === b.currency &&
    a.accountId === b.accountId &&
    a.toAccountId === b.toAccountId &&
    cents(a.amount) === cents(b.amount)
  );
}
export interface Withdrawal {
  from: Position;
  to: Position;
  day: string;
  currency: string;
  investment: number;
  cash: number;
  amount: number;
}
// Both closing quotes include the transfer. The dated ledger row documents it
// without rolling it into the balances again, even on multiple same-day edits.
export function withdrawal({ from, to, day, currency, investment, cash, amount }: Withdrawal) {
  if (
    from.group !== 'investment' ||
    from.asset?.optionPrice != null ||
    to.group !== 'cash' ||
    [from, to].some((p) => (p.asset && p.asset.currency !== currency) || p.issue === 'excluded' || (p.baseline && p.baseline > day)) ||
    !accountName(from) ||
    !accountName(to) ||
    accountName(from) === accountName(to) ||
    [amount, investment, cash].some((v) => v < 0 || !Number.isSafeInteger(cents(v)) || Math.abs(v - cents(v) / 100) > 1e-7) ||
    cents(amount) <= 0 ||
    cents(amount) > cents(investment) ||
    !Number.isSafeInteger(cents(cash) + cents(amount))
  )
    return;
  const quote = (p: Position, kind: 'cash' | 'investment', value: number): Asset => ({
    id: p.asset?.id ?? 'holding-' + uid(),
    name: p.name,
    ...p.asset,
    kind,
    currency,
    status: 'active',
    accountId: accountName(p),
    marketValue: value / 100,
    valueAsOf: day,
  });
  const assets = [quote(from, 'investment', cents(investment) - cents(amount)), quote(to, 'cash', cents(cash) + cents(amount))];
  const entry: LedgerEntry = {
    id: 'withdraw-' + uid(),
    source: 'withdrawal',
    date: day,
    kind: 'transfer',
    amount,
    currency,
    accountId: accountName(from),
    toAccountId: accountName(to),
    treatment: 'internal',
    category: '投资转出',
  };
  return { assets, entries: [entry] };
}
