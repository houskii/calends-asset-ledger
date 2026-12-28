// In-container owner CLI. JSON comes from stdin over SSH. No server, key or login override.
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { previewQianji, importQianji } from '../shared/qianji-import.ts';
import { householdReport } from '../shared/household-report.ts';
import { todayIn } from '../shared/billing.ts';
import { openD1 } from './d1.mjs';
import { loadState, saveLedgerEdit } from '../worker/store.ts';

const dir = process.env.DATA_DIR || '/data';
const dbDir = join(dir, 'v3', 'd1', 'miniflare-D1DatabaseObject');
const dbs = readdirSync(dbDir).filter((n) => n.endsWith('.sqlite') && n !== 'metadata.sqlite');
if (dbs.length !== 1) throw new Error('Expected one initialized ledger');
const file = join(dbDir, dbs[0]);
const [mode = 'preview', currency] = process.argv.slice(2);
if (!['preview', 'apply', 'report'].includes(mode)) throw new Error('Expected preview, apply or report');
const input = [];
let size = 0;
if (mode !== 'report') {
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw new Error('Input too large');
    input.push(chunk);
  }
}
const env = { DB: openD1(file) };
try {
  const st = await loadState(env, false);
  if (!Number.isSafeInteger(st.rev)) throw new Error('Ledger revision unavailable');
  if (mode === 'report') {
    console.log(JSON.stringify(householdReport(st, todayIn(st.settings.timezone), currency || st.settings.baseCurrency)));
  } else {
    const body = JSON.parse(Buffer.concat(input).toString('utf8'));
    const existing = st.ledgerEntries ?? [];
    const diff = previewQianji(existing, body.entries);
    const accepted = body.accepted ?? [];
    if (!Array.isArray(accepted) || new Set(accepted).size !== accepted.length || accepted.some((id) => typeof id !== 'string'))
      throw new Error('Invalid correction list');
    if (accepted.length && mode !== 'apply') throw new Error('Corrections require apply');
    if ((accepted.length || body.expectedRev !== undefined) && body.expectedRev !== st.rev)
      throw new Error('Ledger changed. Preview again before making corrections.');
    const stats = {
      read: diff.read,
      new: diff.additions.length,
      unchanged: diff.identical,
      duplicates: diff.repeated,
      conflictsSkipped: diff.conflicts.length - accepted.length,
      ...(diff.conflicts.length
        ? { changes: diff.conflicts.map((c) => ({ id: c.incoming.id, fields: c.fields, accepted: accepted.includes(c.incoming.id) })) }
        : {}),
      corrected: 0,
      unmatchedRefunds: diff.unmatched.length,
      existing: existing.length,
      rev: st.rev,
      inserted: 0,
    };
    if (mode === 'apply' && (stats.new || accepted.length)) {
      const ledgerEntries = importQianji(existing, diff, accepted);
      process.umask(0o077);
      const dest = join(dir, 'qianji-backups');
      mkdirSync(dest, { recursive: true, mode: 0o700 });
      const filename = join(dest, 'before-' + Date.now() + '-' + st.rev + '.sqlite');
      if (existsSync(filename)) throw new Error('Backup exists');
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        await backup(db, filename);
      } finally {
        db.close();
      }
      const check = new DatabaseSync(filename, { readOnly: true });
      try {
        if (check.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Backup failed');
      } finally {
        check.close();
      }
      const { rev } = await saveLedgerEdit(env, { ledgerEntries }, [], [], st.rev);
      Object.assign(stats, { rev, inserted: stats.new, corrected: accepted.length, backup: filename });
    }
    console.log(JSON.stringify(stats));
  }
} finally {
  env.DB.close();
}
