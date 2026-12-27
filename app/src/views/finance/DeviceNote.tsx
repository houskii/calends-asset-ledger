import { useState } from 'react';
import type { LedgerEntry } from '../../../../shared/asset-ledger.ts';
import { deviceLabel, deviceType, ownerFromNote } from '../../../../shared/device-evidence.ts';
import { categoryName, ownerName } from './DeviceChoices.tsx';
import { financeRevision } from './Forms.tsx';
import { join, useBook } from './context.tsx';
import { f } from './words.ts';

interface Props {
  entry: LedgerEntry;
  selectedModel?: string;
  receipt?: boolean;
  disabled?: boolean;
  onEditing?: (v: boolean) => void;
  onSaving?: () => void;
  // Registered holdings stage the change until the entire sheet is saved.
  stage?: (note: string, name: string, category?: string) => void;
}

export function DeviceNote({ entry, selectedModel = entry.deviceModel, receipt, disabled, onEditing, onSaving, stage }: Props) {
  const { state, save } = useBook();
  const [opened] = useState(state);
  const [editing, edit] = useState(false);
  const [text, write] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const original = entry.deviceNote ?? '';
  const next = text.trim();
  const name = deviceLabel({ ...entry, deviceNote: next, deviceModel: undefined });
  const category = next ? deviceType(name) : undefined;
  const hint = ownerFromNote(next);
  const label = f(receipt ? 'Receipt description' : 'Device description');
  const toggle = (v: boolean) => {
    write(original);
    edit(v);
    setError('');
    onEditing?.(v);
  };
  const commit = async () => {
    if (busy || disabled || next === original) return;
    setError('');
    if (stage) {
      stage(next, next && !selectedModel ? name : '', category);
      toggle(false);
      return;
    }
    setBusy(true);
    try {
      onSaving?.();
      await save({ review: true, entries: [{ ...entry, deviceNote: next }] }, financeRevision(opened, state));
      toggle(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : f('Check inputs'));
    } finally {
      setBusy(false);
    }
  };
  if (!editing)
    return (
      <div className="fn-device-note">
        {original && <small>{join(label, original)}</small>}
        <button type="button" className="fn-link" disabled={disabled} onClick={() => toggle(true)}>
          {f(original ? 'Edit description' : receipt ? 'Describe receipt' : 'Add device note')}
        </button>
      </div>
    );
  return (
    <div className="fn-device-note editing">
      <label>
        <b>{label}</b>
        <input
          className="fn-input"
          aria-label={label}
          value={text}
          maxLength={200}
          disabled={busy || disabled}
          placeholder={f(receipt ? 'Receipt example' : 'Device example')}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              void commit();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              toggle(false);
            }
          }}
        />
      </label>
      <small aria-live="polite">
        {selectedModel
          ? f('Model takes priority')
          : !next && original
            ? f('Clear description hint')
            : !next
              ? f('Local note hint')
              : join(
                  category ? join(f('Suggested type'), categoryName(category)) : f('No exact type'),
                  !receipt && hint && join(f('Hint from the note'), ownerName(hint)),
                )}
      </small>
      {entry.note && <small>{join(f('Source note'), entry.note)}</small>}
      <div className="fn-note-actions">
        <button className="btn primary" type="button" disabled={busy || disabled || original === next} onClick={() => void commit()}>
          {f(busy ? 'Saving' : stage ? 'Apply description' : next ? 'Save and recognize' : 'Clear description')}
        </button>
        <button className="btn" type="button" disabled={busy} onClick={() => toggle(false)}>
          {f('Cancel')}
        </button>
      </div>
      {error && (
        <div className="fn-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
