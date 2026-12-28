import { Picker } from '../../components/Picker.tsx';
import { NumInput } from '../../components/inputs.tsx';
import { DatePicker } from '../../components/DatePicker.tsx';
import { useState, type ReactNode } from 'react';
import { Sheet } from '../../components/overlays.tsx';
import { useBook } from './context.tsx';
import { f } from './words.ts';
import type { AppState } from '../../../../shared/types.ts';

// An automatic exchange rate update alone does not invalidate a financial edit.
export function financeRevision(opened: AppState, state: AppState) {
  const unchanged =
    opened.rev === state.rev ||
    (['ledgerEntries', 'assets', 'cashPlans', 'membershipReviews', 'subscriptions', 'salaryProfile'] as const).every(
      (k) => opened[k] === state[k] || JSON.stringify(opened[k] ?? []) === JSON.stringify(state[k] ?? []),
    );
  return unchanged ? state.rev : opened.rev;
}

export function Editor({
  title,
  close,
  children,
  body,
  submitLabel = 'Save',
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  submitLabel?: string;
  body: () => Parameters<ReturnType<typeof useBook>['save']>[0];
}) {
  const { save, state } = useBook();
  const [opened] = useState(state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <Sheet
      title={title}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form
        className="fn-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError('');
          try {
            await save(body(), financeRevision(opened, state));
          } catch (err) {
            setError(err instanceof Error ? err.message : f('Check inputs'));
            setBusy(false);
          }
        }}
      >
        {children}
        {error && (
          <div className="fn-error" role="alert">
            {error}
          </div>
        )}
        <div className="fn-buttons sheet-actions">
          <button className="btn" type="button" disabled={busy} onClick={close}>
            {f('Cancel')}
          </button>
          <button className="btn primary" type="submit" disabled={busy}>
            {f(busy ? 'Saving' : submitLabel)}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
export function Choice({
  label,
  value,
  on,
  options,
  search,
}: {
  label: string;
  value: string;
  on: (v: string) => void;
  options: Record<string, string> | string[];
  search?: boolean;
}) {
  return (
    <Picker
      ariaLabel={label}
      variant="btn"
      search={search}
      value={value}
      onChange={on}
      options={Array.isArray(options) ? options.map((v) => ({ value: v, label: v })) : Object.entries(options).map(([k, v]) => ({ value: k, label: v }))}
    />
  );
}
export function Field({
  label,
  value,
  on,
  control = 'text',
  options,
  required = false,
  min,
  max,
}: {
  label: string;
  value?: string | number;
  on: (v: string) => void;
  control?: 'amount' | 'day' | 'text';
  options?: Record<string, string>;
  required?: boolean;
  min?: number | string;
  max?: number | string;
}) {
  return (
    <div className="fn-field">
      <span>{label}</span>
      {options ? (
        <Choice label={label} value={String(value ?? '')} options={options} on={on} />
      ) : control === 'day' ? (
        <DatePicker
          ariaLabel={label}
          compact
          clearable={!required}
          min={min as string}
          max={max as string}
          value={value ? String(value) : undefined}
          onChange={(v) => on(v ?? '')}
        />
      ) : control === 'amount' ? (
        <NumInput
          aria-label={label}
          className="fn-input"
          value={value == null || value === '' ? undefined : Number(value)}
          onValue={(v) => on(v === undefined ? '' : String(v))}
          required={required}
          min={min}
          max={max}
        />
      ) : (
        <input aria-label={label} className="fn-input" value={value ?? ''} maxLength={300} required={required} onChange={(e) => on(e.target.value)} />
      )}
    </div>
  );
}
export const translated = (map: Record<string, string>) => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, f(v)]));
export const numberOrBlank = (s: string) => (s === '' ? undefined : Number(s));
