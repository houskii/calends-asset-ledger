import { useState } from 'react';
import { deviceModels } from '../../../../shared/device-models.ts';
import { categories, categoryName } from './DeviceChoices.tsx';
import { Choice } from './Forms.tsx';
import { f, modelName } from './words.ts';

export interface DevicePick {
  category: string;
  /** Undefined keeps the existing name. Empty explicitly chooses the category only. */
  model?: string;
}

interface Props {
  value: DevicePick;
  on: (value: DevicePick) => void;
  named?: boolean;
  disabled?: boolean;
  reset?: () => void;
}

// Model choices are never preselected from price or previous owners.
export function DeviceModelPicker({ value, on, named, disabled, reset }: Props) {
  const [open, show] = useState(!named);
  const [types, showTypes] = useState(value.category === 'other');
  const { category, model } = value;
  const list = Object.hasOwn(deviceModels, category) ? deviceModels[category] : [];
  const quick = list.slice(0, 6);
  const more = list.slice(6);
  const pick = (model: string) => on({ category, model });
  if (!open)
    return (
      <button type="button" className="fn-link" disabled={disabled} onClick={() => show(true)}>
        {f('Change model')}
      </button>
    );
  return (
    <fieldset disabled={disabled} className="fn-model-picker" aria-label={f('Device model')}>
      <div className="fn-model-head">
        <b>{f(types ? 'Choose a device type' : 'Which device?')}</b>
        <button type="button" className="fn-link" aria-expanded={types} onClick={() => showTypes(!types)}>
          {types ? f('Back to models') : f('Change category')}
        </button>
      </div>
      {types ? (
        <div className="fn-model-list fn-model-types">
          {Object.keys(categories).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === category && (named || model !== undefined || category !== 'other')}
              onClick={() => {
                if (key !== category || (!named && !model)) on({ category: key, model: '' });
                showTypes(false);
              }}
            >
              {categoryName(key)}
            </button>
          ))}
        </div>
      ) : (
        <>
          <div className="fn-model-list">
            {quick.map((item) => (
              <button key={item} type="button" aria-pressed={item === model} onClick={() => pick(item)}>
                {modelName(item)}
              </button>
            ))}
          </div>
          <div className="fn-model-actions">
            {more.length > 0 && (
              <Choice
                label={f('More models')}
                value={model && more.includes(model) ? model : ''}
                search={false}
                options={{ '': f('More models'), ...Object.fromEntries(more.map((name) => [name, modelName(name)])) }}
                on={(key) => {
                  if (key) pick(key);
                }}
              />
            )}
            <button className="fn-link" type="button" aria-pressed={model === ''} onClick={() => pick('')}>
              {f('Category only')}
            </button>
            {reset && (
              <button type="button" className="fn-link" onClick={reset}>
                {f('Undo choice')}
              </button>
            )}
          </div>
        </>
      )}
    </fieldset>
  );
}
