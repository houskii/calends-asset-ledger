import { useState } from 'react';
import type { LedgerEntry } from '../../../../shared/asset-ledger.ts';
import { previewQianji, type ImportPreview } from '../../../../shared/qianji-import.ts';
import { api, boot, toast } from '../../store.ts';
import { Sheet } from '../../components/overlays.tsx';
import { Figure, Head, join, useBook } from './context.tsx';
import { f } from './words.ts';

export function Import({ close }: { close: () => void }) {
  const { state } = useBook();
  const [busy, setBusy] = useState(false);
  const [received, set] = useState<{ entries: LedgerEntry[]; preview: ImportPreview; rev?: number }>();
  const [error, fail] = useState('');
  const [accepted, select] = useState<string[]>([]);
  const preview = received?.preview;
  const count = (preview?.additions.length ?? 0) + accepted.length;
  async function read(file?: File) {
    if (!file) return;
    setBusy(true);
    fail('');
    select([]);
    set(undefined);
    try {
      const { parseQianjiXlsx } = await import('./qianji-xlsx.ts');
      if (file.size > 32 * 1024 * 1024) throw new Error('XLSX exceeds 32 MiB');
      const entries = parseQianjiXlsx(new Uint8Array(await file.arrayBuffer()));
      const preview = previewQianji(state.ledgerEntries ?? [], entries);
      set({ entries, preview, rev: state.rev });
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    if (!received || !count || busy) return;
    setBusy(true);
    fail('');
    try {
      if (received.rev !== state.rev) throw new Error(f('Reopen the export after a ledger change'));
      const selected = received.preview.conflicts.filter((c) => accepted.includes(c.incoming.id)).map((c) => c.incoming);
      const result = await api<{ applied: boolean }>('/api/asset-ledger/qianji', {
        method: 'POST',
        body: JSON.stringify({
          entries: [...received.preview.additions, ...selected],
          accepted,
          expectedRev: received.rev,
          apply: true,
        }),
      });
      if (!result.applied) throw new Error(f('Reopen the export after a ledger change'));
      await boot();
      toast(f('Imported rows') + ' ' + count);
      close();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Sheet
      title={f('Import QianJi Excel')}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <div className="fn-form">
        <p className="fn-help">{f('Import guide')}</p>
        <input
          type="file"
          accept=".xlsx"
          aria-label={f('Choose export')}
          disabled={busy}
          onChange={(e) => {
            void read(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        {error && (
          <div className="fn-error" role="alert">
            {error}
          </div>
        )}
        {preview && (
          <>
            <div className="fn-stats three">
              <Figure title={f('New records')} value={String(preview.additions.length)} />
              <Figure title={f('Unchanged')} value={String(preview.identical + preview.repeated)} />
              <Figure title={f('Changed records')} value={String(preview.conflicts.length)} />
            </div>
            {!!preview.unmatched.length && (
              <small>
                {f('Missing original purchase')} {preview.unmatched.length}
              </small>
            )}
            {!!preview.additions.length && (
              <div className="fn-inset">
                <Head title={f('New records')} sub={f('First ten')} />
                {preview.additions.slice(0, 10).map((e) => (
                  <div key={e.id} className="fn-caption">
                    <span>{join(e.date, e.sourceType, e.subcategory || e.category, e.note)}</span>
                    <b>
                      {e.currency} {e.amount}
                    </b>
                  </div>
                ))}
              </div>
            )}
            {!!preview.conflicts.length && (
              <section>
                <Head title={f('Changed records')} sub={f('Opt in to each correction')} />
                {preview.conflicts.map(({ prior, incoming, fields }) => (
                  <label className="fn-line" key={prior.id}>
                    <input
                      type="checkbox"
                      disabled={prior.source !== 'qianji' && prior.source !== 'withdrawal'}
                      checked={accepted.includes(incoming.id)}
                      onChange={(e) => select(e.target.checked ? [...accepted, incoming.id] : accepted.filter((k) => k !== incoming.id))}
                    />
                    <span className="fn-line-title">
                      <b>{join(prior.date, prior.category, prior.subcategory, prior.id)}</b>
                      {prior.source === 'withdrawal' ? (
                        <small>{join(f('Possible withdrawal'), prior.accountId, prior.toAccountId, prior.currency, String(prior.amount))}</small>
                      ) : (
                        fields.map((k) => (
                          <small key={k}>
                            {k}　{String(prior[k as keyof LedgerEntry] ?? '—')} → {String(incoming[k as keyof LedgerEntry] ?? '—')}
                          </small>
                        ))
                      )}
                    </span>
                  </label>
                ))}
              </section>
            )}
            {!count && <small>{f('Nothing to write')}</small>}
          </>
        )}
        <div className="fn-buttons sheet-actions">
          <button className="btn" type="button" onClick={close}>
            {f('Cancel')}
          </button>
          <button className="btn primary" type="button" disabled={busy || !count} onClick={() => void apply()}>
            {busy ? f('Saving') : f('Import selected') + ' (' + count + ')'}
          </button>
        </div>
      </div>
    </Sheet>
  );
}
