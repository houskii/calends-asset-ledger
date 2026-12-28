import { createContext, useContext, type ReactNode } from 'react';
import type { AppState, Asset, LedgerEntry, CashPlan } from '../../../../shared/types.ts';
import type { AssetKind, Treatment } from '../../../../shared/asset-ledger.ts';
import type { Movement } from '../../../../shared/cash-flow.ts';
import type { outlook, Series } from '../../../../shared/outlook.ts';
import type { portfolio, Position, AssetGroup } from '../../../../shared/valuation.ts';
import { href } from '../../router.ts';
import { Icon } from '../../components/icons.tsx';
import { f, modelName } from './words.ts';
import type { DevicePurchase, deviceInventory } from '../../../../shared/devices.ts';
import type { reviewDevices } from '../../../../shared/device-review.ts';

export const kinds: Record<AssetKind, string> = {
  cash: 'Cash',
  investment: 'Investments',
  property: 'Property',
  vehicle: 'Vehicle',
  digital: 'Devices',
  receivable: 'Receivables',
  other: 'Other',
  liability: 'Liabilities',
};
export const groups: Record<AssetGroup, string> = {
  cash: 'Cash',
  investment: 'Investments',
  fixed: 'Fixed assets',
  receivable: 'Receivables',
  liability: 'Liabilities',
};
export const issues = {
  'purchase-review': 'Check linked purchase',
  unpriced: 'Needs market value',
  missing: 'Unpriced',
  stale: 'Old baseline',
  ambiguous: 'Check balance',
  mixed: 'Currency mismatch',
  provisional: 'Confirm ownership',
  excluded: 'Excluded',
};
export const treatments: Record<Treatment, string> = {
  spend: 'Spending',
  income: 'Income',
  capital: 'Purchases',
  sale: 'Disposals',
  internal: 'Transfers',
  review: 'Unresolved',
  prepayment: 'Early repayment',
  adjustment: 'Adjustments',
  refund: 'Refunds',
};
export const seriesLabels = { fixed: 'Fixed commitments', routine: 'Routine', membership: 'Membership' };
export const statuses = { scheduled: 'Scheduled', allowance: 'Allowance', review: 'Review needed', historical: 'History', paused: 'Paused' };
export type Focus =
  | { type: 'salary' }
  | { type: 'option'; p?: Position }
  | { type: 'withdraw'; p: Position }
  | { type: 'set'; host?: string }
  | { type: 'holding'; p?: Position; kind?: AssetKind }
  | { type: 'device'; purchase?: DevicePurchase; p?: Position; payment?: Movement }
  | { type: 'entry'; row?: Movement }
  | { type: 'series'; s?: Series }
  | { type: 'activity'; rows: Movement[]; title: string };
export interface FinanceBook {
  state: AppState;
  day: string;
  latest?: string;
  currency: string;
  masked: boolean;
  hideAssets: boolean;
  switchCurrency: (code: string) => void;
  assetFmt: (cents?: number) => string;
  fmt: (cents?: number) => string;
  port: ReturnType<typeof portfolio>;
  inventory: ReturnType<typeof deviceInventory>;
  review: ReturnType<typeof reviewDevices>;
  budget: ReturnType<typeof outlook>;
  rows: Movement[];
  open: (item: Focus) => void;
  save: (
    body: {
      assets?: Asset[];
      entries?: LedgerEntry[];
      plans?: CashPlan[];
      membershipReviews?: AppState['membershipReviews'];
      salaryProfile?: AppState['salaryProfile'];
      review?: boolean;
    },
    rev?: number,
  ) => Promise<void>;
}
export const Finance = createContext<FinanceBook | null>(null);
export const useBook = () => useContext(Finance)!;
export const join = (...xs: (string | number | null | false | undefined)[]) => xs.filter((x) => !!x).join(' / ');
export const percent = (n?: number) => (n == null ? '—' : (n * 100).toFixed(1) + '%');
export function Head({ title, link, children, sub }: { title: string; link?: string; children?: ReactNode; sub?: string }) {
  return (
    <div className="fn-head">
      <div>
        <h2>{title}</h2>
        {sub && <small>{sub}</small>}
      </div>
      {link ? (
        <a className="fn-link" href={href(link)}>
          {f('See all')}
          <Icon name="right" />
        </a>
      ) : (
        children
      )}
    </div>
  );
}
export function Figure({ title, value, sub, emphasis = false }: { title: string; value: string; sub?: ReactNode; emphasis?: boolean }) {
  return (
    <div className={'fn-figure' + (emphasis ? ' primary' : '')}>
      <span>{title}</span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
    </div>
  );
}
export function Row({
  title,
  sub,
  value,
  aside,
  action,
  tone,
  lead,
}: {
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  aside?: ReactNode;
  action?: () => void;
  tone?: string;
  lead?: ReactNode;
}) {
  const content = (
    <>
      {lead}
      <span className="fn-line-title">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      <span className={'fn-line-total ' + (tone ?? '')}>
        <b>{value}</b>
        {aside && <small>{aside}</small>}
      </span>
      {action && <Icon name="right" />}
    </>
  );
  return action ? (
    <button type="button" className="fn-line" onClick={action}>
      {content}
    </button>
  ) : (
    <div className="fn-line">{content}</div>
  );
}
export function Chip({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return <span className={'fn-chip ' + tone}>{children}</span>;
}
export function Empty() {
  return <div className="fn-empty">{f('No entries')}</div>;
}
export function Activity({ rows, limit = 8 }: { rows: Movement[]; limit?: number }) {
  const { fmt, open, budget, masked } = useBook();
  const names = new Map(budget.series.map((s) => [s.id, s.name]));
  return (
    <div className="fn-lines">
      {!rows.length && <Empty />}
      {rows.slice(0, limit).map((m) => {
        const e = m.entry;
        const name = names.get(budget.owners.get(e.id) ?? '');
        const positive = ['income', 'sale', 'refund'].includes(m.treatment);
        return (
          <Row
            key={e.id}
            title={name || e.subcategory || e.category || e.sourceType || f(treatments[m.treatment])}
            sub={join(
              e.date,
              e.accountId,
              !masked && m.treatment !== 'adjustment' && e.note && e.note !== name ? e.note : '',
              e.deviceModel && modelName(e.deviceModel),
              !masked && e.deviceNote,
            )}
            value={(positive ? '+' : '') + fmt(Math.abs(m.cost))}
            aside={f(treatments[m.treatment])}
            tone={positive ? 'plus' : m.treatment === 'review' ? 'attention' : ''}
            action={() => open({ type: 'entry', row: m })}
          />
        );
      })}
    </div>
  );
}
