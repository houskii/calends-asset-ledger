import { DEVICE_EXITS, DEVICE_USES, isDeviceExit, type Asset, type DeviceExit, type DeviceUse } from '../../../../shared/asset-ledger.ts';
import { deviceStatus } from '../../../../shared/device-life.ts';
import { f } from './words.ts';

export function stateName(key: ReturnType<typeof deviceStatus>) {
  return f(
    { 'in-use': 'In use', idle: 'Idle', damaged: 'Damaged', gifted: 'Given away', discarded: 'Discarded', lost: 'Lost', sold: 'Sold', excluded: 'Excluded' }[
      key
    ],
  );
}

export function StateTag({ asset }: { asset: Asset }) {
  const k = deviceStatus(asset);
  return <span className={'fn-state-badge ' + k}>{stateName(k)}</span>;
}

export function ExitChoices({ value, on }: { value?: string; on: (k: DeviceExit) => void }) {
  return (
    <div className="fn-exits">
      <div className="fn-filters" role="group" aria-label={f('Retire without a sale')}>
        {DEVICE_EXITS.map((k) => (
          <button type="button" key={k} className={k === value ? 'selected' : ''} aria-pressed={k === value} onClick={() => on(k)}>
            {stateName(k)}
          </button>
        ))}
      </div>
      {isDeviceExit(value) && <small>{f('No proceeds hint')}</small>}
    </div>
  );
}
export function UseChoices({ value, on }: { value: DeviceUse; on: (k: DeviceUse) => void }) {
  return (
    <div className="fn-pick">
      <b>{f('Usage')}</b>
      <div className="fn-filters fn-usage">
        {DEVICE_USES.map((k) => (
          <button key={k} type="button" className={k === value ? 'selected' : ''} aria-pressed={k === value} onClick={() => on(k)}>
            {stateName(k)}
          </button>
        ))}
      </div>
      {value !== 'in-use' && <small>{f('Retained hint')}</small>}
    </div>
  );
}
