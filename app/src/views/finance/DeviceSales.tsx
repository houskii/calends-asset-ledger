import type { Movement } from '../../../../shared/cash-flow.ts';
import { eligibleSales, lastEvidence } from '../../../../shared/device-review.ts';
import { Choice } from './Forms.tsx';
import { cardId, cardName, evidenceLabel } from './DeviceChoices.tsx';
import { DeviceNote } from './DeviceNote.tsx';
import type { ReviewTarget } from './DeviceReview.tsx';
import { useBook, join, Empty, Head, Row } from './context.tsx';
import { f } from './words.ts';

type Pair = (target: ReviewTarget) => void;
function Receipt({ payment, assign }: { payment: Movement; assign: Pair }) {
  const { port, review, inventory, fmt, open, currency } = useBook();
  const e = payment.entry;
  const linked = port.positions.find((p) => p.asset?.id === e.assetId && e.assetId);
  const label = join(e.date, e.accountId, e.deviceNote || e.note);
  if (e.assetId)
    return (
      <Row
        title={label}
        sub={join(f('Paired receipt'), linked?.name, linked?.asset?.owner)}
        value={fmt(payment.cost)}
        aside={f('Update')}
        action={() => (linked ? open({ type: 'holding', p: linked }) : open({ type: 'activity', title: f('Secondhand proceeds'), rows: [payment] }))}
      />
    );
  const possible = [...review.cards, ...review.unidentified].filter(
    (card) =>
      eligibleSales(
        [payment],
        lastEvidence(
          card.parts,
          card.extras.filter((x) => x.kind === 'repair'),
        ),
        currency,
      ).length,
  );
  const suggestions = possible.flatMap((card) => {
    const offer = card.offers.find((o) => o.payment.entry.id === e.id);
    return offer ? [{ card, offer }] : [];
  });
  const registered = port.positions.filter((p) => {
    const a = p.asset;
    if (
      !a ||
      a.kind !== 'digital' ||
      p.issue === 'purchase-review' ||
      a.excluded ||
      a.provisional ||
      a.status === 'closed' ||
      review.sales.some((m) => m.entry.assetId === a.id)
    )
      return false;
    const first = [a.acquiredOn ?? '', lastEvidence(inventory.assigned.get(a.id) ?? [], [])].sort().at(-1) ?? '';
    return !!eligibleSales([payment], first, currency).length;
  });
  return (
    <details className="fn-receipt">
      <summary>
        <b>{fmt(payment.cost)}</b>
        <span>{label}</span>
        <small>{suggestions.length ? join(String(suggestions.length), f('Possible matches')) : f('Not paired')}</small>
      </summary>
      <div className="fn-pick">
        {suggestions.map(({ card, offer }) => (
          <button key={cardId(card)} type="button" className="fn-offer" onClick={() => assign({ id: cardId(card), payment })}>
            <span>{join(cardName(card), card.anchor.row.entry.date)}</span>
            <small>{join(evidenceLabel(offer), (offer.reason === 'model' || !offer.exclusive) && f('Not confirmed'))}</small>
          </button>
        ))}
        {possible.length + registered.length > 0 ? (
          <Choice
            search={false}
            label={f('Select matching device')}
            value=""
            options={{
              '': f('Select matching device'),
              ...Object.fromEntries(registered.map((p) => ['saved-' + p.asset!.id, join(p.name, p.asset?.owner, p.asset?.acquiredOn)])),
              ...Object.fromEntries(
                possible.map((c) => [
                  'pending-' + cardId(c),
                  join(
                    cardName(c),
                    !!(c.anchor.row.entry.note || c.anchor.row.entry.deviceNote || c.anchor.row.entry.deviceModel) && c.anchor.row.entry.date,
                    fmt(c.parts.reduce((sum, p) => sum + p.basis, 0)),
                  ),
                ]),
              ),
            }}
            on={(key) => {
              const p = registered.find((x) => 'saved-' + x.asset!.id === key);
              if (p) open({ type: 'device', p, payment });
              else if (key.startsWith('pending-')) assign({ id: key.slice(8), payment });
            }}
          />
        ) : (
          <small>{f('No earlier purchase')}</small>
        )}
        <DeviceNote entry={e} receipt key={e.deviceNote ?? ''} />
        <button type="button" className="fn-link" onClick={() => open({ type: 'activity', title: f('Secondhand proceeds'), rows: [payment] })}>
          {f('View receipt')}
        </button>
      </div>
    </details>
  );
}
export function DeviceSales({ assign }: { assign: Pair }) {
  const { review, fmt } = useBook();
  const { sales, unlinked } = review;
  const suggested = sales.filter((m) => review.cards.some((c) => c.offers.some((o) => o.payment === m)));
  const groups = [
    [f('Possible matches'), suggested],
    [f('No clear match'), unlinked.filter((m) => !suggested.includes(m))],
    [f('Paired receipt'), sales.filter((m) => m.entry.assetId)],
  ] as const;
  return (
    <div className="fn-sale-list">
      <Head title={join(f('Secondhand proceeds'), fmt(sales.reduce((n, m) => n + m.cost, 0)))} sub={f('Receipt advice')} />
      {groups.map(
        ([title, items]) =>
          items.length > 0 && (
            <div className="fn-receipt-group" key={title}>
              <b>{join(title, String(items.length))}</b>
              {items.map((m) => (
                <Receipt payment={m} key={m.entry.id} assign={assign} />
              ))}
            </div>
          ),
      )}
      {!sales.length && <Empty />}
    </div>
  );
}
