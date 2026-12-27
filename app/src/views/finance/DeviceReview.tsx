import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMedia } from '../../components/inputs.tsx';
import { isDeviceExit, isDeviceUse, type DeviceUse, type DeviceExit, type Asset } from '../../../../shared/asset-ledger.ts';
import { stateFromNote } from '../../../../shared/device-evidence.ts';
import { ExitChoices, UseChoices } from './DeviceStates.tsx';
import { uid } from '../../../../shared/billing.ts';
import type { Movement } from '../../../../shared/cash-flow.ts';
import type { DevicePurchase } from '../../../../shared/devices.ts';
import { eligibleSales, lastEvidence, previewDeviceModel, reviewEntries, type DeviceCard, type Supplement } from '../../../../shared/device-review.ts';
import { categoryName, cardId, cardName, purchaseName, OwnerChoices, SaleChoices, type SaleChoice } from './DeviceChoices.tsx';
import { Choice, Field, financeRevision, numberOrBlank } from './Forms.tsx';
import { useBook, join } from './context.tsx';
import { f } from './words.ts';
import { DeviceNote } from './DeviceNote.tsx';
import { DeviceModelPicker, type DevicePick } from './DeviceModelPicker.tsx';

const idOf = (p: DevicePurchase) => p.row.entry.id;
type Decision = DeviceExit | 'held' | 'sold' | 'merge' | 'exclude';

function PurchasePick({ p, checked, toggle, kind }: { p: DevicePurchase; checked: boolean; toggle?: (id: string) => void; kind?: Supplement['kind'] }) {
  const { fmt } = useBook();
  const e = p.row.entry;
  const info = kind && f({ part: 'Possible component', repair: 'Maintenance', deposit: 'Deposit', batch: 'Same batch' }[kind]);
  return (
    <label className="fn-purchase-choice">
      {toggle ? (
        <input type="checkbox" checked={checked} onChange={() => toggle(e.id)} />
      ) : (
        <span className="fn-pin" aria-hidden="true">
          ✓
        </span>
      )}
      <span>
        {kind === 'batch' ? f('Unnamed entry') : purchaseName(p)}
        {kind && <small>{join(info, e.date, kind === 'batch' && e.time)}</small>}
      </span>
      <span>{fmt(p.basis)}</span>
    </label>
  );
}

export interface ReviewTarget {
  id: string;
  payment?: Movement;
  draft?: { selection?: DevicePick; usage?: DeviceUse; choice?: Decision; owner: string; quote?: number; sale?: SaleChoice; target: string; toggled: string[] };
}
export function DeviceReview({
  card: sourceCard,
  receipt,
  draft,
  move,
}: {
  card: DeviceCard;
  receipt?: Movement;
  draft?: ReviewTarget['draft'];
  move: (target: ReviewTarget) => void;
}) {
  const { review, port, fmt, open, state, save, day, currency, rows } = useBook();
  const original = sourceCard.anchor.row.entry;
  const [selection, selectModel] = useState<DevicePick | undefined>(draft?.selection);
  const current = selection ?? { category: sourceCard.anchor.category, model: original.deviceModel };
  const { category, model } = current;
  const card = useMemo(() => previewDeviceModel(sourceCard, model, rows, state.assets ?? []), [sourceCard, model, rows, state.assets]);
  const [opened] = useState(state);
  const queue = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const header = queue.current;
    if (!header) return;
    const top = header.getBoundingClientRect().top;
    if (top < 56 || top > window.innerHeight * 0.4) header.scrollIntoView({ block: 'start' });
  }, []);
  const [id] = useState(() => 'device-' + uid());
  const cards = card.unidentified ? review.unidentified : review.cards;
  const narrow = useMedia('(max-width: 820px)');
  const index = cards.indexOf(sourceCard);
  const anchor = card.anchor;
  const annotation = stateFromNote(original.deviceNote);
  const [choice, choose] = useState<Decision | undefined>(
    draft?.choice ?? (receipt ? 'sold' : isDeviceExit(annotation) ? annotation : isDeviceUse(annotation) ? 'held' : undefined),
  );
  const [usage, setUsage] = useState<DeviceUse>(draft?.usage ?? (isDeviceUse(annotation) ? annotation : 'in-use'));
  const [owner, setOwner] = useState(draft?.owner ?? '');
  const [quote, setQuote] = useState<number | undefined>(draft?.quote);
  const [editingNote, setEditingNote] = useState(false);
  const [sale, setSale] = useState<SaleChoice>(
    () => draft?.sale ?? { id: receipt?.entry.id ?? card.offers.find((o) => o.exclusive && o.reason === 'reference')?.payment.entry.id },
  );
  const [target, pick] = useState(draft?.target ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const defaults = [...card.parts.map(idOf), ...sourceCard.extras.filter((x) => x.kind === 'repair').map((x) => idOf(x.purchase))];
  const [toggled, check] = useState(draft?.toggled ?? []);
  const toggle = (k: string) => check((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  const selected = [...defaults.filter((k) => !toggled.includes(k)), ...toggled.filter((k) => !defaults.includes(k))];
  const parts = card.parts.filter((p) => selected.includes(idOf(p)));
  const extras = card.extras.filter((x) => selected.includes(idOf(x.purchase)));
  const bought = [...parts, ...extras.filter((x) => x.kind !== 'repair').map((x) => x.purchase)];
  const basis = bought.reduce((s, p) => s + p.basis, 0);
  const maintenance = extras.reduce((s, e) => s + (e.kind === 'repair' ? e.purchase.basis : 0), 0);
  const named = !!(
    original.deviceModel ||
    original.deviceNote ||
    (original.note?.trim() && original.note !== original.subcategory && original.note !== categoryName(sourceCard.anchor.category))
  );
  const name = model === '' || (!model && !named && parts.length === 1) ? join(categoryName(category), original.date) : cardName(card, parts.length > 1);
  const payments = eligibleSales(review.unlinked, lastEvidence(parts, extras), currency);
  const payment = payments.find((x) => x.entry.id === sale.id);
  const held = port.positions.flatMap((p) =>
    p.asset?.kind === 'digital' && p.issue !== 'excluded' && p.issue !== 'purchase-review' && !p.asset.provisional ? [p.asset] : [],
  );
  const dest = held.find((a) => a.id === target);
  const ready =
    choice === 'held'
      ? !!owner
      : choice === 'sold'
        ? !!payment || (!sale.id && sale.price != null && sale.price >= 0)
        : choice === 'merge'
          ? !!dest
          : choice === 'exclude' || isDeviceExit(choice);
  const adjacent = (n: number) => cardId(cards[(index + n + cards.length) % cards.length]);
  const source = [...card.parts, ...card.extras.map((e) => e.purchase)].flatMap((p) => [p.row, ...p.refunds]);
  const next = async () => {
    if (busy || editingNote || !ready) return;
    setError('');
    setBusy(true);
    const sold = choice === 'sold';
    const asset: Asset =
      choice === 'merge' && dest
        ? dest
        : {
            id,
            name,
            kind: 'digital',
            currency,
            status: sold ? 'sold' : isDeviceExit(choice) ? 'closed' : 'active',
            deviceState: isDeviceExit(choice) ? choice : choice === 'held' ? usage : undefined,
            excluded: choice === 'exclude',
            owner: choice === 'held' ? owner : undefined,
            deviceCategory: category,
            acquiredOn: bought.map((p) => p.row.entry.date).sort()[0],
            costFromLedger: true,
            costBasis: basis / 100,
            marketValue: choice === 'held' ? quote : undefined,
            valueAsOf: choice === 'held' && quote != null ? day : undefined,
            salePrice: sold && !payment ? sale.price : undefined,
          };
    try {
      const entries = reviewEntries(asset, parts, extras, sold ? payment : undefined);
      await save({ review: true, entries, ...(choice === 'merge' ? {} : { assets: [asset] }) }, financeRevision(opened, state));
      move({ id: adjacent(1) });
    } catch (err) {
      setError(err instanceof Error ? err.message : f('Check inputs'));
      setBusy(false);
    }
  };
  return (
    <form
      className="fn-decision"
      onSubmit={(e) => {
        e.preventDefault();
        void next();
      }}
    >
      <div className="fn-queue" ref={queue}>
        <span aria-live="polite">
          {f(card.unidentified ? 'Unidentified' : 'Review one at a time')}　{index + 1} / {cards.length}
        </span>
        <Choice
          label={f('Jump to a device')}
          search={false}
          value=""
          on={(key) => {
            if (key && !busy) move({ id: key });
          }}
          options={{
            '': f('Jump to a device'),
            ...Object.fromEntries(
              cards.map((c) => [
                cardId(c),
                join(
                  cardName(c),
                  !!(c.anchor.row.entry.note || c.anchor.row.entry.deviceNote || c.anchor.row.entry.deviceModel) && c.anchor.row.entry.date,
                  fmt(c.parts.reduce((sum, p) => sum + p.basis, 0)),
                ),
              ]),
            ),
          }}
        />
        {cards.length > 1 && (
          <>
            <button type="button" className="fn-link" disabled={busy} onClick={() => move({ id: adjacent(-1) })}>
              {f('Previous device')}
            </button>
            <button type="button" className="fn-link" disabled={busy} onClick={() => move({ id: adjacent(1) })}>
              {f('Skip for now')}
            </button>
          </>
        )}
      </div>
      <div className="fn-review-grid">
        <div className="fn-evidence">
          <div className="fn-review-title">
            <div>
              <small>
                {join(
                  card.unidentified && !selection ? f('Unnamed entry') : (model || named) && model !== '' && categoryName(category),
                  (model || named) && model !== '' && original.date,
                  card.unidentified && original.time,
                  original.accountId,
                )}
              </small>
              <h2 aria-live="polite">{name}</h2>
            </div>
            <div>
              <small>{f(anchor.refunds.length ? 'After refunds' : 'Cost')}</small>
              <strong>{fmt(basis)}</strong>
            </div>
          </div>
          {sourceCard.parts.length === 1 && !editingNote && (
            <>
              <DeviceModelPicker
                value={current}
                named={named && !selection}
                on={selectModel}
                disabled={busy}
                reset={selection ? () => selectModel(undefined) : undefined}
              />
              {(!named || selection) && <small aria-live="polite">{f(model ? 'Selected model hint' : 'Choose model hint')}</small>}
            </>
          )}
          {(selection || original.deviceNote || original.deviceModel) && original.note && <small>{join(f('Source note'), original.note)}</small>}
          {card.parts.length > 1 && (
            <details className="fn-components" open={!narrow}>
              <summary>
                <b>{join(f('One PC candidate'), String(parts.length) + ' ' + f('Selected rows'))}</b>
              </summary>
              <small>{f('Bundle hint')}</small>
              {card.parts.map((p) => (
                <PurchasePick p={p} checked={selected.includes(idOf(p))} key={idOf(p)} toggle={p === anchor ? undefined : toggle} />
              ))}
            </details>
          )}
          {card.extras.length > 0 && (
            <details className="fn-supplements" open={card.parts.length === 1 && !narrow}>
              <summary>{join(f('Check related purchases'), String(card.extras.length), extras.length > 0 && extras.length + ' ' + f('Selected rows'))}</summary>
              {card.extras.map((x) => (
                <PurchasePick key={idOf(x.purchase)} p={x.purchase} kind={x.kind} checked={selected.includes(idOf(x.purchase))} toggle={toggle} />
              ))}
              {card.extras.some((e) => e.kind === 'deposit') && <small>{f('Deposit hint')}</small>}
              {maintenance > 0 && <small>{join(f('Maintenance separate'), fmt(maintenance))}</small>}
            </details>
          )}
          {anchor.confirmedGroup && <small>{f('Group confirmation hint')}</small>}
          <div className="fn-source-actions">
            <button type="button" className="fn-link" onClick={() => open({ type: 'activity', title: name, rows: source })}>
              {f('View purchase')} / {source.length}
            </button>
            <DeviceNote
              entry={original}
              selectedModel={model}
              disabled={busy}
              onEditing={setEditingNote}
              onSaving={() => {
                move({
                  id: cardId(sourceCard),
                  payment: receipt,
                  draft: {
                    selection: selection?.model ? selection : undefined,
                    choice,
                    usage,
                    owner,
                    quote,
                    sale: choice === 'sold' ? sale : undefined,
                    target,
                    toggled,
                  },
                });
              }}
            />
          </div>
        </div>
        <div className="fn-answer">
          <h2>{f('Do you still have it?')}</h2>
          <div className="fn-decision-types">
            {(['held', 'sold'] as const).map((key) => (
              <button
                type="button"
                key={key}
                disabled={busy}
                aria-label={f(key === 'held' ? 'Keep device' : 'Sell device')}
                aria-pressed={choice === key}
                onClick={() => choose(key)}
              >
                {f(key === 'held' ? 'Keep device' : 'Sell device')}
              </button>
            ))}
          </div>
          <ExitChoices value={choice} on={choose} />
          {!choice && <small>{f(card.offers.length ? 'Sale leads ready' : 'Pick a status')}</small>}
          {choice === 'held' && (
            <>
              <OwnerChoices value={owner} on={setOwner} hint={card.ownerHint} />
              <UseChoices value={usage} on={setUsage} />
              <details className="fn-supplements">
                <summary>{f('Optional valuation')}</summary>
                <Field control="amount" label={join(f('Resale value'), currency)} value={quote} min={0} on={(v) => setQuote(numberOrBlank(v))} />
                <small>{f('No automatic valuation')}</small>
              </details>
            </>
          )}
          {choice === 'sold' && <SaleChoices payments={payments} offers={card.offers} value={sale} on={setSale} />}
          {choice === 'merge' && (
            <>
              <Choice
                search={false}
                label={f('Choose a device')}
                value={target}
                options={{ '': f('Choose a device'), ...Object.fromEntries(held.map((a) => [a.id, join(a.name, a.owner, a.acquiredOn)])) }}
                on={pick}
              />
              <small>{f(dest && !dest.costFromLedger ? 'Manual basis retained' : 'Merge hint')}</small>
            </>
          )}
          {choice === 'exclude' && <small>{f('Exclude device hint')}</small>}
          {error && (
            <div className="fn-error" role="alert">
              {error}
            </div>
          )}
          <button type="submit" className="btn primary" disabled={busy || editingNote || !ready}>
            {f(busy ? 'Saving' : cards.length > 1 ? 'Save and continue' : 'Save device')}
          </button>
          <div className="fn-alternatives">
            {held.length > 0 && (
              <button type="button" className="fn-link" aria-pressed={choice === 'merge'} onClick={() => choose('merge')}>
                {f('Add to device')}
              </button>
            )}
            {!card.unidentified && (
              <button type="button" className="fn-link" aria-pressed={choice === 'exclude'} onClick={() => choose('exclude')}>
                {f('Exclude item')}
              </button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
