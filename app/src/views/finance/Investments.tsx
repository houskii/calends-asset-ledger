import { useState } from 'react';
import { uid } from '../../../../shared/billing.ts';
import { optionValue, type Asset } from '../../../../shared/asset-ledger.ts';
import { accountName, quoteBefore, targets, withdrawal, sameTransfer } from '../../../../shared/investments.ts';
import { cents } from '../../../../shared/cash-flow.ts';
import type { Position } from '../../../../shared/valuation.ts';
import { money } from '../../../../shared/format.ts';
import { Editor, Field, numberOrBlank } from './Forms.tsx';
import { Head, Figure, join, useBook } from './context.tsx';
import { BalanceSource, sourceLabel } from './Accounts.tsx';
import { f } from './words.ts';

export function Inclusion({ excluded, on }: { excluded?: boolean; on: (exclude: boolean) => void }) {
  return (
    <div className="fn-filters">
      {[false, true].map((v) => (
        <button type="button" key={String(v)} className={v === !!excluded ? 'selected' : ''} aria-pressed={v === !!excluded} onClick={() => on(v)}>
          {f(v ? 'Register only' : 'Include in net worth')}
        </button>
      ))}
    </div>
  );
}

export function Investment({ p }: { p: Position }) {
  const { fmt, open, currency, state, day, switchCurrency, masked, port } = useBook();
  const a = p.asset;
  const option = a?.optionPrice != null;
  const other = new Map<string, { date: string; amount: number }>();
  if (p.account)
    for (const e of state.ledgerEntries ?? []) {
      if (e.currency === currency || e.date > day || (e.accountId !== p.account && e.toAccountId !== p.account)) continue;
      if (!other.has(e.currency) || other.get(e.currency)!.date < e.date) other.set(e.currency, e);
    }
  const canWithdraw = !option && p.issue !== 'excluded' && (p.account || !port.positions.some((q) => q.account === p.name));
  return (
    <div className="fn-invest-card">
      <Head title={p.name} sub={join(option ? f('Stock options') : p.account === p.name ? '' : p.account, sourceLabel(p), p.baseline)}>
        <div className="fn-line-total">
          <b>{fmt(p.value)}</b>
          <small>{f(p.issue ? 'Not included' : 'Included')}</small>
        </div>
      </Head>
      {option && (
        <small>
          {masked ? '****' : a.quantity} × {masked ? '****' : a.optionPrice} {currency} / {f('Estimated only')}
        </small>
      )}
      {p.issue === 'mixed' && <small>{f('Separate statements')}</small>}
      {[...other].map(([code, e]) => (
        <button type="button" key={code} className="fn-link fn-wrap" onClick={() => switchCurrency(code)}>
          {join(f('Last movement'), e.date, code, masked ? '****' : money(e.amount, code), f('Open currency') + ' ' + code)}
        </button>
      ))}
      <div className="fn-invest-actions">
        <button type="button" className="btn primary" onClick={() => open({ type: 'holding', p })}>
          {f(option ? 'Edit options' : 'Set market value')}
        </button>
        {canWithdraw && (
          <button type="button" className="btn" onClick={() => open({ type: 'withdraw', p })}>
            {f('Record withdrawal')}
          </button>
        )}
      </div>
      {p.account && (
        <details className="fn-detail">
          <summary>{f('Where this number comes from')}</summary>
          <BalanceSource p={p} compact />
        </details>
      )}
    </div>
  );
}

export function OptionEditor({ p, close }: { p?: Position; close: () => void }) {
  const { day, currency, fmt } = useBook();
  const [a, set] = useState<Asset>(
    () => p?.asset ?? { id: 'option-' + uid(), name: f('Stock options'), kind: 'investment', currency, status: 'active', excluded: true },
  );
  const value = optionValue(a.quantity ?? 0, a.optionPrice ?? NaN);
  return (
    <Editor
      title={f('Stock options')}
      close={close}
      body={() => {
        if (!Number.isFinite(value)) throw new Error(f('Option format'));
        return { assets: [{ ...a, marketValue: value, valueAsOf: day }] };
      }}
    >
      <div className="fn-formgrid">
        <Field label={f('Expected shares')} control="amount" required min={1} value={a.quantity} on={(v) => set({ ...a, quantity: numberOrBlank(v) })} />
        <Field
          label={f('Estimated price per share') + ' / ' + currency}
          control="amount"
          required
          min={0}
          value={a.optionPrice}
          on={(v) => set({ ...a, optionPrice: numberOrBlank(v) })}
        />
      </div>
      <Figure title={f('Expected position value')} value={Number.isFinite(value) ? fmt(cents(value)) : '—'} emphasis />
      <small>{f('Option basis')}</small>
      <Inclusion excluded={a.excluded} on={(excluded) => set({ ...a, excluded })} />
      <details className="fn-detail">
        <summary>{f('Edit account details')}</summary>
        <Field label={f('Name')} required value={a.name} on={(name) => set({ ...a, name })} />
      </details>
    </Editor>
  );
}

export function WithdrawEditor({ p, close }: { p: Position; close: () => void }) {
  const { port, day, currency, fmt, rows, open } = useBook();
  const available = targets(port.positions, p);
  const [target, pick] = useState('');
  const [investment, quote] = useState<number | undefined>(quoteBefore(p));
  const [cash, balance] = useState<number>();
  const [amount, enter] = useState<number>();
  const [repeat, approve] = useState(false);
  const to = available.find((_, i) => String(i) === target);
  const patch = to && investment != null && cash != null && amount != null ? withdrawal({ from: p, to, day, currency, investment, cash, amount }) : undefined;
  const duplicate = patch && rows.some((m) => sameTransfer(m.entry, patch.entries[0]));
  return (
    <Editor
      title={join(p.name, f('Record withdrawal'), currency)}
      close={close}
      submitLabel="Save transfer"
      body={() => {
        if (!patch) throw new Error(f('Withdrawal inputs'));
        if (duplicate && !repeat) throw new Error(f('Transfer already exists'));
        return patch;
      }}
    >
      <small>{join(day, f('Withdrawal help'))}</small>
      <Field label={f('Pre-transfer market value')} control="amount" required min={0} value={investment} on={(v) => quote(numberOrBlank(v))} />
      {p.issue && <small>{f('Check broker')}</small>}
      {available.length ? (
        <Field
          label={f('To account')}
          value={target}
          options={{
            '': f('Choose receiving account'),
            ...Object.fromEntries(
              available.map((q, i) => [i, join(q.name, q.account && accountName(q) !== q.name ? q.account : '', q.issue ? f('Check balance') : fmt(q.value))]),
            ),
          }}
          on={(v) => {
            pick(v);
            balance(v ? quoteBefore(available[Number(v)]) : undefined);
            approve(false);
          }}
        />
      ) : (
        <button type="button" className="btn" onClick={() => open({ type: 'holding', kind: 'cash' })}>
          {f('Add cash account')}
        </button>
      )}
      {to && <Field label={f('Pre-transfer cash')} control="amount" required min={0} value={cash} on={(v) => balance(numberOrBlank(v))} />}
      <div className="fn-invest-actions">
        <Field
          label={f('Withdrawal amount')}
          control="amount"
          required
          min={0.01}
          value={amount}
          on={(v) => {
            enter(numberOrBlank(v));
            approve(false);
          }}
        />
        <button
          type="button"
          className="btn"
          disabled={!investment}
          onClick={() => {
            enter(investment);
            approve(false);
          }}
        >
          {f('Full balance')}
        </button>
      </div>
      {duplicate && (
        <label>
          <input type="checkbox" checked={repeat} onChange={(e) => approve(e.target.checked)} />
          {f('Transfer already exists')}
        </label>
      )}
      {patch && (
        <div className="fn-stats">
          {patch.assets.map((a) => (
            <Figure key={a.accountId} title={join(a.name, f('After transfer'))} value={fmt(cents(a.marketValue!))} />
          ))}
        </div>
      )}
    </Editor>
  );
}
