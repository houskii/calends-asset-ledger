import { useState } from 'react';
import { go } from '../../router.ts';
import { Icon } from '../../components/icons.tsx';
import { f } from './words.ts';
import { join, useBook } from './context.tsx';

const key = 'calends.finance.guideCollapsed';
export function StartHere({ onImport }: { onImport: () => void }) {
  const { latest, rows, inventory, port, budget, fmt, open, state, currency } = useBook();
  const [folded, setFolded] = useState(() => {
    try {
      return localStorage.getItem(key) === 'yes';
    } catch {
      return false;
    }
  });
  const [chosen, choose] = useState<string>();
  const pending = port.positions.filter((p) => p.issue && p.issue !== 'excluded');
  const investment = pending.filter((p) => p.issue === 'unpriced').sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
  const home =
    pending.find((p) => !p.account && p.asset?.kind === 'liability' && !p.asset.provisional) ??
    pending.find((p) => p.asset?.kind === 'property' && !p.asset.provisional);
  const cash = port.positions.filter((p) => p.account && p.group === 'cash' && p.issue !== 'excluded');
  const firstAccount = cash.some((p) => !p.issue && p.asset?.valueAsOf)
    ? undefined
    : (cash.filter((p) => !p.issue).sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0] ?? cash.sort((a, b) => (b.last ?? '').localeCompare(a.last ?? ''))[0]);
  const account = investment ?? firstAccount;
  const imported = (state.ledgerEntries ?? []).filter((e) => e.source === 'qianji');
  const plans = budget.series.filter((s) => s.state === 'review');
  const steps = [
    {
      id: 'import',
      label: 'Import ledger',
      done: !!rows.length,
      title: f(imported.length ? 'Update your ledger' : 'Start with a QianJi export'),
      detail: imported.length ? join(imported.length + ' ' + f('Imported rows'), f('Import again hint')) : f('First import hint'),
      action: 'Import QianJi Excel',
      run: onImport,
    },
    {
      id: 'account',
      label: 'Check balances',
      done: !account && !!rows.length,
      title: investment ? investment.name + ' · ' + f('Confirm current market value') : join(firstAccount?.name, f('Check available funds')),
      detail: investment ? join(f('Book estimate') + ' ' + fmt(investment.value), f('Quote guidance')) : f('Cash review hint'),
      action: investment ? 'Enter market value' : account ? 'Calibrate' : 'View sources',
      run: () => (account ? open({ type: 'holding', p: account }) : go('asset-ledger?group=cash')),
    },
    ...(home || port.positions.some((p) => p.asset?.kind === 'property' && !p.asset.provisional)
      ? [
          {
            id: 'home',
            label: 'Home & loans',
            done: !home,
            title: home ? f('Fill in') + ' · ' + home.name : f('Home & loans'),
            detail: f(home?.asset?.kind === 'liability' ? 'Loan review hint' : 'Property review hint'),
            action: home?.asset?.kind === 'liability' ? 'Enter principal' : 'Review property',
            run: () => (home ? open({ type: 'holding', p: home }) : go('asset-ledger?group=fixed')),
          },
        ]
      : []),
    {
      id: 'devices',
      label: 'Sort devices',
      done: !inventory.pending.length && !!rows.length,
      title: f('Identify your devices'),
      detail: join(inventory.pending.length + ' ' + f('Purchases to sort'), f('Device guide hint')),
      action: 'Manage devices',
      run: () => go('asset-ledger?group=devices'),
    },
    {
      id: 'budget',
      label: 'Review budget',
      done: !plans.length && !!budget.series.length,
      title: f('Review future costs'),
      detail: join(plans.length + ' ' + f('Review needed'), f('Review budget hint')),
      action: 'Open budget',
      run: () => go('plans'),
    },
  ];
  const current = steps.find((s) => s.id === chosen) ?? steps.find((s) => !s.done) ?? steps[0];
  const next = steps.findIndex((s) => s.id === current.id);
  function toggle() {
    setFolded(!folded);
    try {
      localStorage.setItem(key, folded ? 'no' : 'yes');
    } catch {
      /* The in-memory preference still works. */
    }
  }
  return (
    <section className={'fn-panel fn-start' + (folded ? ' compact' : '')} aria-label={f('Getting started')}>
      <div className="fn-caption">
        <b>
          {f('Getting started')} <small>{join(latest && currency, latest && f('Latest ledger date') + ' ' + latest, latest && f('Already classified'))}</small>
        </b>
        <button type="button" className="fn-link" aria-expanded={!folded} onClick={toggle}>
          {f(folded ? 'Show steps' : 'Hide steps')}
        </button>
      </div>
      {!folded && (
        <>
          <div className="fn-steps">
            {steps.map((s, i) => (
              <button type="button" key={s.id} aria-label={f(s.label)} aria-pressed={current.id === s.id} onClick={() => choose(s.id)}>
                <span className={s.done ? 'done' : ''}>{s.done ? <Icon name="check" /> : i + 1}</span>
                {f(s.label)}
              </button>
            ))}
          </div>
          <div className="fn-guide-action">
            <div aria-live="polite">
              <h2>{current.title}</h2>
              <small>{current.detail}</small>
            </div>
            <div>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  choose(undefined);
                  current.run();
                }}
              >
                {f(current.action)} <Icon name="right" />
              </button>
              <button type="button" className="fn-link" onClick={() => (next + 1 < steps.length ? choose(steps[next + 1].id) : toggle())}>
                {f(next + 1 < steps.length ? 'Do this later' : 'Hide steps')}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
