import type { Movement } from '../../../../shared/cash-flow.ts';
import { deviceLabel } from '../../../../shared/device-evidence.ts';
import type { DevicePurchase } from '../../../../shared/devices.ts';
import type { DeviceCard, SaleOption } from '../../../../shared/device-review.ts';
import { Choice, Field, numberOrBlank } from './Forms.tsx';
import { useBook, join } from './context.tsx';
import { f, modelName } from './words.ts';

export const categories: Record<string, string> = {
  phone: 'Phone',
  computer: 'Computer',
  camera: 'Camera',
  gaming: 'Gaming',
  watch: 'Watch',
  storage: 'NAS & storage',
  tablet: 'Tablet',
  printer: '3D printer',
  audio: 'Audio',
  other: 'Other devices',
};
export const categoryName = (key?: string) => (key && Object.hasOwn(categories, key) ? f(categories[key]) : key || f('Other devices'));
export function purchaseName(p: DevicePurchase) {
  const e = p.row.entry;
  return (e.deviceModel && modelName(e.deviceModel)) || deviceLabel(e) || join(categoryName(p.category), e.date);
}
export const cardId = (card: DeviceCard) => card.anchor.row.entry.id;
export function cardName(card: DeviceCard, assembled = card.parts.length > 1) {
  return join(assembled && f('Desktop PC'), purchaseName(card.anchor)).slice(0, 200);
}
export function ownerName(key: NonNullable<DeviceCard['ownerHint']>) {
  return f({ self: 'Myself', partner: 'Partner', family: 'Shared household', child: 'Child', parents: 'Parents' }[key]);
}
export function OwnerChoices({ value, on, hint }: { value?: string; on: (value: string) => void; hint?: DeviceCard['ownerHint'] }) {
  const { state } = useBook();
  const names = [
    ...new Set([
      f('Myself'),
      f('Partner'),
      f('Shared household'),
      f('Child'),
      f('Parents'),
      ...(value ? [value] : []),
      ...(state.assets ?? []).flatMap((a) => (a.owner ? [a.owner] : [])),
    ]),
  ];
  return (
    <div className="fn-pick">
      <b>{f('Who uses this device?')}</b>
      {hint && <small>{join(f('Hint from the note'), ownerName(hint))}</small>}
      <div className="fn-filters fn-owners">
        {names.map((name) => (
          <button type="button" key={name} aria-pressed={name === value} className={name === value ? 'selected' : ''} onClick={() => on(name)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

export interface SaleChoice {
  id?: string;
  price?: number;
}
export function saleLabel(m: Movement, fmt: ReturnType<typeof useBook>['fmt']) {
  return join(fmt(m.cost), m.entry.date, m.entry.accountId, m.entry.deviceNote || m.entry.note);
}
export function evidenceLabel(o: SaleOption) {
  return f(o.reason === 'reference' ? 'Linked purchase ID' : 'Model in receipt');
}
export function SaleChoices({
  value,
  on,
  payments,
  offers = [],
}: {
  value: SaleChoice;
  on: (x: SaleChoice) => void;
  payments: Movement[];
  offers?: SaleOption[];
}) {
  const { fmt, currency } = useBook();
  const picked = payments.find((p) => p.entry.id === value.id);
  const featured = offers.filter((o) => payments.some((p) => p.entry.id === o.payment.entry.id)).slice(0, 3);
  const other = payments.filter((p) => !featured.some((o) => o.payment.entry.id === p.entry.id));
  return (
    <div className="fn-pick">
      <b>{f('How much did it sell for?')}</b>
      {featured.length > 0 && <small>{f('Match advice')}</small>}
      {featured.map((o) => {
        const m = o.payment;
        const selected = value.id === m.entry.id;
        return (
          <button type="button" className="fn-offer" aria-pressed={selected} key={m.entry.id} onClick={() => on(selected ? {} : { id: m.entry.id })}>
            <span>
              <b>{fmt(m.cost)}</b> {join(m.entry.date, m.entry.accountId)}
            </span>
            <small>
              {join(
                evidenceLabel(o),
                m.entry.deviceNote || m.entry.note,
                (o.reason === 'model' || !o.exclusive) && f('Not confirmed'),
                o.shared && f('Other matches'),
              )}
            </small>
          </button>
        );
      })}
      {other.length > 0 && (
        <Choice
          label={f('Pick a receipt')}
          search={false}
          value={other.some((x) => value.id === x.entry.id) ? value.id! : ''}
          options={{ '': join(f('Pick a receipt'), String(other.length)), ...Object.fromEntries(other.map((p) => [p.entry.id, saleLabel(p, fmt)])) }}
          on={(id) => on({ id: id || undefined })}
        />
      )}
      {picked ? (
        <div className="fn-pair">
          <b>{join(f('Linked price'), fmt(picked.cost))}</b>
          <small>{f('Link proceeds hint')}</small>
          <button type="button" className="fn-link" onClick={() => on({})}>
            {f('Enter price instead')}
          </button>
        </div>
      ) : (
        <>
          {value.id && <small className="fn-error">{f('Payment unavailable')}</small>}
          <Field control="amount" label={join(f('Sale price'), currency)} value={value.price} min={0} required on={(v) => on({ price: numberOrBlank(v) })} />
          <small>{f('Price only hint')}</small>
        </>
      )}
    </div>
  );
}
