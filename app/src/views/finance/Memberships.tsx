import { useMemo, useState, useRef } from 'react';
import type { CashPlan, LedgerEntry } from '../../../../shared/asset-ledger.ts';
import { money } from '../../../../shared/format.ts';
import { forecastStart, planEstimate, reserveAnchor, reserveInterval, shiftMonth, upcomingMonth } from '../../../../shared/plan-cycles.ts';
import {
  membershipInbox,
  normalizeService,
  reviewCost,
  type MembershipCase,
  type MembershipReview,
  type MembershipDecision,
} from '../../../../shared/membership-review.ts';
import type { ReviewBucket } from '../../../../shared/membership-discovery.ts';
import { href } from '../../router.ts';
import { Chip, Figure, Head, join, useBook } from './context.tsx';
import { Choice, Field, financeRevision, translated } from './Forms.tsx';
import { commonIntervals, cycleLabel } from './CycleLabel.ts';
import { f } from './words.ts';
import './membership.css';

const buckets = { service: 'Named services', anonymous: 'Unnamed receipts', possible: 'Check purpose', reference: 'Other clues' };
const states = {
  pending: 'Not reviewed',
  active: 'Still using',
  ended: 'No longer using',
  once: 'One-off payment',
  other: 'Not a membership',
  unsure: 'Check later',
};
const lines = {
  software: 'Tools and AI',
  network: 'Network services',
  entertainment: 'Reading and media',
  shopping: 'Shopping and dining',
  offline: 'In-person benefits',
  unknown: 'Other services',
  usage: 'Usage credits',
  conflict: 'Possible misclassification',
};
const reasons = {
  service: 'Named in source',
  unknown: 'No product on receipt',
  merchant: 'Merchant only',
  card: 'Card clue',
  prepaid: 'Prepaid clue',
  usage: 'Top-up clue',
  goods: 'Purchase clue',
  misc: 'Other category clue',
  phone: 'Telecom clue',
  refund: 'Reimbursement clue',
  legacy: 'Named in source',
  plan: 'Owner plan clue',
  native: 'Subscription center',
};
export const serviceNames = [
  'ChatGPT',
  'Claude',
  'Cursor',
  'Trae',
  'Gemini',
  'GitHub Copilot',
  'DeepSeek',
  'Midjourney',
  'Apple One',
  'iCloud',
  'Google One',
  'Microsoft 365',
  'YouTube Premium',
  'Netflix',
  'Spotify',
  '88VIP',
  '京东 PLUS',
  '微信读书',
  'QQ 音乐',
  '哔哩哔哩',
  '百度网盘',
  '麦当劳会员',
  'WestData',
];
const receipt = (e: LedgerEntry) => join(e.date, e.book, e.category, e.subcategory, e.accountId);
const stamp = (x: MembershipCase) => join(x.latest?.date, x.latest?.note ?? x.latest?.subcategory);
const price = (x: MembershipCase) => x.latest?.amount ?? x.plan?.amount ?? x.native?.price;
const period = (p: CashPlan) => (p.mode === 'allowance' ? reserveInterval(p) : p.intervalMonths);
const status = (x: MembershipCase) => (x.newCharge ? f('New charge to review') : f(states[x.state]));
const isReference = (x: MembershipCase) => x.bucket === 'reference' && !x.review;
const format = (amount: number | undefined, currency: string) => (amount == null ? '—' : money(amount, currency));

export function ReviewMembershipsLink({ compact = false }: { compact?: boolean }) {
  const { state, day } = useBook();
  const remaining = useMemo(
    () =>
      membershipInbox(state.ledgerEntries ?? [], state.cashPlans ?? [], state.subscriptions, state.membershipReviews ?? [], day).items.filter(
        (x) => !isReference(x) && x.state === 'pending',
      ).length,
    [state.ledgerEntries, state.cashPlans, state.subscriptions, state.membershipReviews, day],
  );
  return (
    <div className={'fn-review-link' + (compact ? ' compact' : '')}>
      <div>
        <b>{f('Review memberships')}</b>
        <small>{join(remaining + ' ' + f('Not reviewed'), f('Across books'))}</small>
      </div>
      <a className="btn" href={href('plans?view=memberships')}>
        {f('Review one by one')}
      </a>
    </div>
  );
}

export function Memberships({ missing = false }: { missing?: boolean }) {
  const { state, day, masked } = useBook();
  const [filter, filterBy] = useState(missing ? 'missing' : 'pending');
  const [bucket, setBucket] = useState<ReviewBucket | 'all'>('service');
  const [key, pick] = useState('');
  const [query, search] = useState('');
  const [message, tell] = useState('');
  const [busy, working] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const { items, source } = useMemo(
    () => membershipInbox(state.ledgerEntries ?? [], state.cashPlans ?? [], state.subscriptions, state.membershipReviews ?? [], day),
    [state.ledgerEntries, state.cashPlans, state.subscriptions, state.membershipReviews, day],
  );
  const main = items.filter((x) => !isReference(x));
  const q = query.trim().toLowerCase();
  const matches = items.filter(
    (x) =>
      (filter === 'all' ||
        (filter === 'missing' && x.state === 'pending' && x.latest && x.latest.date.slice(0, 4) < day.slice(0, 4)) ||
        (filter === 'terms'
          ? x.state === 'active' && !x.native && (!x.plan || x.plan.mode === 'paused' || (x.plan.end && x.plan.end <= day))
          : filter === x.state)) &&
      (!q || [x.name, x.currency, ...x.rows.map((e) => join(receipt(e), e.note, e.amount))].some((v) => v.toLowerCase().includes(q))),
  );
  const effectiveBucket =
    (filter === 'pending' || filter === 'missing') && bucket === 'service' && !matches.some((x) => x.bucket === 'service')
      ? (matches.find((x) => !isReference(x))?.bucket ?? bucket)
      : bucket;
  const scope = matches.filter((x) => effectiveBucket === 'all' || x.bucket === effectiveBucket);
  const selected = scope.find((s) => s.id === key) ?? scope[0];
  const at = selected ? scope.indexOf(selected) : -1;
  const navigate = (id: string) => {
    pick(id);
    tell('');
    if (window.matchMedia('(max-width: 840px)').matches) anchor.current?.scrollIntoView({ block: 'start' });
  };
  const total = (s: string) => main.filter((x) => x.state === s).length;
  const pending = total('pending');

  const choose = (v: string) => {
    filterBy(v);
    setBucket(v === 'missing' ? 'service' : v === 'pending' ? (items.find((x) => x.state === 'pending' && !isReference(x))?.bucket ?? 'service') : 'all');
    pick('');
    search('');
    tell('');
  };
  const advance = (done: string) => {
    const next = scope[at + 1] ?? scope.find((s) => s.id !== selected?.id);
    if (next) pick(next.id);
    else {
      const rest = matches.find((s) => s.id !== selected?.id && !isReference(s));
      if (rest) {
        pick(rest.id);
        setBucket(rest.bucket);
      } else pick('');
    }
    tell(done);
  };
  if (masked)
    return (
      <section className="fn-panel">
        <Head title={f('Review memberships')} sub={f('Reveal before reviewing')} />
        <a className="fn-link" href={href('plans')}>
          {f('Spending plans')}
        </a>
      </section>
    );
  return (
    <div className="fn-memberships">
      <section className="fn-panel fn-member-top">
        <div className="fn-member-progress">
          <div>
            <b>{join(pending + ' ' + f('Not reviewed'), total('active') + ' ' + f('Still using'))}</b>
            <small>{join(f('All currencies'), (state.ledgerEntries ?? []).length + ' ' + f('Records'), source.size + ' ' + f('Source clues'))}</small>
          </div>
          <a className="fn-link" href={href('plans')}>
            {f('Back to budgets')}
          </a>
        </div>
        <div
          className="fn-member-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuenow={main.length - pending}
          aria-valuemax={main.length || 1}
          aria-label={f('Review progress')}
        >
          <span style={{ width: ((main.length - pending) / (main.length || 1)) * 100 + '%' }} />
        </div>
        <div className="fn-tools">
          <div className="fn-filters">
            <button type="button" disabled={busy} className={filter === 'missing' ? 'selected' : ''} onClick={() => choose('missing')}>
              {f('Not logged this year')}
            </button>
            <button type="button" disabled={busy} className={filter === 'active' ? 'selected' : ''} onClick={() => choose('active')}>
              {f('Still using')}
            </button>
            <button type="button" disabled={busy} className={filter === 'terms' ? 'selected' : ''} onClick={() => choose('terms')}>
              {f('Need price or cycle')}
            </button>
          </div>
          <Choice
            label={f('Review state')}
            options={{ ...translated(states), missing: f('Not logged this year'), all: f('All'), terms: f('Need price or cycle') }}
            value={filter}
            on={(v) => {
              if (!busy) choose(v);
            }}
          />
          <input
            className="fn-input"
            type="search"
            disabled={busy}
            aria-label={f('Find a service')}
            placeholder={f('Find a service')}
            value={query}
            onChange={(e) => {
              search(e.target.value);
              setBucket('all');
              filterBy('all');
              pick('');
              tell('');
            }}
          />
        </div>
        {filter === 'missing' && <small>{f('Missing charge hint')}</small>}
        <div className="fn-filters fn-member-tabs">
          {(Object.keys(buckets) as ReviewBucket[]).map((k) => (
            <button
              type="button"
              disabled={busy}
              className={effectiveBucket === k ? 'selected' : ''}
              key={k}
              aria-pressed={effectiveBucket === k}
              onClick={() => {
                setBucket(k);
                pick('');
                tell('');
              }}
            >
              {f(buckets[k])} {matches.filter((x) => x.bucket === k).length}
            </button>
          ))}
          {bucket !== 'all' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBucket('all');
                pick('');
              }}
            >
              {f('All groups')}
            </button>
          )}
        </div>
      </section>
      {message && (
        <div className="fn-member-result" role="status">
          {message}
        </div>
      )}
      {selected ? (
        <div className="fn-member-work">
          <div className="fn-panel fn-member-queue">
            <Head title={f('Select a record')} sub={join(at + 1, scope.length)} />
            <div className="fn-member-scroll">
              {scope.map((x) => (
                <button
                  type="button"
                  key={x.id}
                  disabled={busy}
                  aria-current={x.id === selected.id ? 'true' : undefined}
                  className="fn-member-item"
                  onClick={() => navigate(x.id)}
                >
                  <span>
                    <b>{x.name}</b>
                    <small>{stamp(x) || f('Owner plan clue')}</small>
                  </span>
                  <span>
                    <b>{format(price(x), x.currency)}</b>
                    <small>{status(x)}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div className="fn-member-focus" ref={anchor}>
            <MembershipCard
              key={selected.id + '-' + (selected.review?.updatedAt ?? '')}
              item={selected}
              items={items}
              busy={busy}
              working={working}
              saved={advance}
              skip={scope.length > 1 ? () => navigate(scope[(at + 1) % scope.length].id) : undefined}
            />
          </div>
        </div>
      ) : (
        <section className="fn-panel">
          <Head title={f('Queue finished')} sub={f('Other queues hint')} />
          <div className="fn-filters">
            {(Object.keys(buckets) as ReviewBucket[])
              .filter((k) => matches.some((x) => x.bucket === k))
              .map((k) => (
                <button type="button" key={k} onClick={() => setBucket(k)}>
                  {f(buckets[k])}
                </button>
              ))}
            <button type="button" onClick={() => choose('all')}>
              {f('All')}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
type CardProps = {
  item: MembershipCase;
  items: MembershipCase[];
  busy: boolean;
  working: (next: boolean) => void;
  saved: (result: string) => void;
  skip?: () => void;
};
function MembershipCard({ item: x, items, busy, working, saved, skip }: CardProps) {
  const { day, state, save } = useBook();
  const [opened] = useState(state);
  const [decision, decide] = useState<MembershipDecision | ''>(x.state === 'pending' ? '' : x.state);
  const [name, setName] = useState(x.name);
  const [target, setTarget] = useState('');
  const [error, err] = useState('');
  const plan = x.plan;
  const current = plan && plan.mode !== 'paused' && (!plan.end || plan.end > day);
  const first = forecastStart(day);
  const [step, setStep] = useState(current ? -1 : 0);
  const [amount, setPrice] = useState(plan?.amount ?? price(x) ?? 0);
  const [month, setMonth] = useState(first.slice(0, 7));
  const candidates = items.filter(
    (c) =>
      c.id !== x.id &&
      !c.native &&
      c.currency === x.currency &&
      c.bucket !== 'reference' &&
      (c.bucket === 'service' || c.state === 'active' || c.review?.label),
  );
  const canLink = !!x.latest && !plan && !x.native && !x.linked.length && candidates.length > 0;
  const linked = candidates.find((c) => c.id === target);
  const existing = candidates.find((c) => normalizeService(c.name) === normalizeService(name));
  const samePrice =
    x.latest && x.bucket === 'anonymous'
      ? candidates.filter((c) => c.rows.filter((r) => r.kind === 'expense' && r.amount === x.latest!.amount).length >= 2).slice(0, 3)
      : [];
  const duplicate = decision === 'active' && name !== x.name && !!existing;
  const proposed: CashPlan | undefined =
    decision === 'active' && step > 0
      ? {
          id: x.id,
          name,
          currency: x.currency,
          amount,
          group: plan?.group ?? 'membership',
          mode: 'allowance',
          intervalMonths: step,
          reserveStart: month,
          ...(step === 12 ? { reserveMonth: Number(month.slice(-2)) } : {}),
        }
      : undefined;
  const example = proposed ? planEstimate(proposed, day) : undefined;
  const stopping = !!current && ['once', 'other', 'ended'].includes(decision);
  const next = (n: number) => {
    setStep(n);
    if (n > 0) setMonth(upcomingMonth(first, n, current && plan ? reserveAnchor(plan, first) : x.latest?.date));
  };
  const submit = async () => {
    if (!decision || busy || x.native || (decision === 'linked' && !linked)) return;
    working(true);
    err('');
    try {
      if (duplicate || (proposed && (!Number.isFinite(amount) || amount <= 0))) throw new Error(f('Check inputs'));
      const result: MembershipReview = {
        id: x.id,
        decision,
        lastEntry: x.latest?.id,
        ...(name !== x.name || x.review?.label ? { label: name } : {}),
        ...(decision === 'linked' ? { target } : {}),
      };
      const adjusted = proposed ?? (stopping && plan ? { ...plan, mode: 'paused' as const, reserveMonth: undefined } : undefined);
      await save({ review: true, membershipReviews: [result], ...(adjusted ? { plans: [adjusted] } : {}) }, financeRevision(opened, state));
      saved(join(name, decision === 'linked' ? join(f('Linked to service'), linked?.name) : f(states[decision]), proposed ? cycleLabel(step) : undefined));
    } catch (e) {
      err(e instanceof Error ? e.message : f('Check inputs'));
    } finally {
      working(false);
    }
  };
  const recent = x.latest;
  const knownCharge = price(x);
  const choices = Object.fromEntries([...new Set([x.name, ...serviceNames])].map((v) => [v, v]));
  const sources = x.rows.filter((r) => r.kind === 'expense');
  return (
    <section className="fn-panel fn-member-card">
      <Head title={x.name} sub={join(f(lines[x.lane]), x.currency, f(reasons[x.why]))}>
        <Chip tone={x.state === 'active' ? 'ok' : x.newCharge ? 'warn' : ''}>{status(x)}</Chip>
      </Head>
      <div className="fn-member-proof">
        <div className="fn-stats">
          <Figure title={f(recent ? 'Last payment' : 'Per payment')} value={format(knownCharge, x.currency)} sub={recent?.date ?? f('No original entry')} />
          {!!sources.length && (
            <Figure
              title={f('All payments')}
              value={format(reviewCost(x) / 100, x.currency)}
              sub={join(sources.length + ' ' + f('Occurrences'), x.rows.at(-1)?.date)}
            />
          )}
          {!sources.length && <Figure title={f('Frequency')} value={plan ? cycleLabel(period(plan)) : '—'} />}
        </div>
        {recent && (
          <div className="fn-member-note">
            <b>{recent.note || f('Blank note')}</b>
            <small>{join(recent.book, recent.category, recent.subcategory, recent.accountId)}</small>
          </div>
        )}
        {x.rows.length > 1 && (
          <details>
            <summary>{join(f('See source records'), x.rows.length)}</summary>
            <div className="fn-member-scroll">
              {x.rows.map((e) => (
                <div className="fn-member-source" key={e.id}>
                  <span>
                    <b>{e.note || e.subcategory || e.category || f('Blank note')}</b>
                    <small>{receipt(e)}</small>
                  </span>
                  <b>
                    {e.kind !== 'expense' ? '+' : ''}
                    {format(e.amount, e.currency)}
                  </b>
                </div>
              ))}
            </div>
          </details>
        )}
        {current && plan && <small>{join(f('Already budgeted'), cycleLabel(period(plan)), format(plan.amount, x.currency), f('Per payment'))}</small>}
        {!!x.linked.length && (
          <details>
            <summary>{join(x.linked.length, f('Linked receipts'))}</summary>
            {x.linked.map((id) => {
              const link = state.membershipReviews?.find((r) => r.id === id);
              const entry = x.rows.find((e) => e.id === link?.lastEntry);
              return (
                <div key={id} className="fn-member-source">
                  <span>{entry ? join(entry.date, entry.note || entry.subcategory, format(entry.amount, x.currency)) : f('Manual link')}</span>
                  <button
                    className="fn-link"
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      working(true);
                      err('');
                      try {
                        await save(
                          { review: true, membershipReviews: [{ id, decision: 'unsure', lastEntry: link?.lastEntry }] },
                          financeRevision(opened, state),
                        );
                        saved(f('Review unlinked'));
                      } catch (e) {
                        err(e instanceof Error ? e.message : f('Check inputs'));
                      } finally {
                        working(false);
                      }
                    }}
                  >
                    {f('Detach receipt')}
                  </button>
                </div>
              );
            })}
          </details>
        )}
        {x.bucket === 'reference' && <small>{f('Check before adding')}</small>}
        {x.newCharge && <small>{f('Recheck after payment')}</small>}
      </div>
      {x.native ? (
        <a className="btn" href={href('list')}>
          {f('Subscription center')}
        </a>
      ) : (
        <>
          <fieldset className="fn-member-options" disabled={busy}>
            <legend>{f('Do you still use this?')}</legend>
            <div className="fn-filters">
              {(['active', 'ended', 'once', 'other', 'unsure'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  className={decision === k ? 'selected' : ''}
                  aria-pressed={decision === k}
                  onClick={() => {
                    err('');
                    decide(k);
                  }}
                >
                  {f(states[k])}
                </button>
              ))}
            </div>
            {canLink && (
              <button
                type="button"
                className="fn-link"
                aria-pressed={decision === 'linked'}
                onClick={() => {
                  decide('linked');
                  err('');
                }}
              >
                {f('Assign to existing service')}
              </button>
            )}
          </fieldset>
          {canLink && samePrice.length > 0 && decision !== 'linked' && (
            <div className="fn-filters">
              <small>{f('Same price hint')}</small>
              {samePrice.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  onClick={() => {
                    decide('linked');
                    setTarget(c.id);
                  }}
                >
                  {c.name}
                </button>
              ))}
            </div>
          )}
          {decision === 'linked' && (
            <div className="fn-member-terms">
              <Field
                label={f('Existing service')}
                value={target}
                on={setTarget}
                options={{
                  '': f('Choose service'),
                  ...Object.fromEntries(candidates.map((c) => [c.id, join(c.name, c.latest?.date, c.plan ? f('Already budgeted') : undefined)])),
                }}
              />
              <small>{f('Assignment hint')}</small>
            </div>
          )}
          {decision === 'active' && (
            <div className="fn-member-terms">
              {!plan && x.bucket !== 'service' && <Field label={f('Identify service')} options={choices} value={name} on={setName} />}
              {duplicate && existing ? (
                <div>
                  <p>{f('Found same service')}</p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      decide('linked');
                      setTarget(existing.id);
                    }}
                  >
                    {join(f('Assign to existing service'), existing.name)}
                  </button>
                </div>
              ) : (
                <>
                  <div className="fn-filters">
                    <button type="button" aria-pressed={step <= 0} className={step <= 0 ? 'selected' : ''} onClick={() => next(current ? -1 : 0)}>
                      {f(current ? 'Keep existing terms' : 'Confirm usage only')}
                    </button>
                    {commonIntervals.map((n) => (
                      <button key={n} type="button" aria-pressed={step === n} className={step === n ? 'selected' : ''} onClick={() => next(n)}>
                        {cycleLabel(n)}
                      </button>
                    ))}
                    <Choice
                      label={f('Other period')}
                      options={{
                        '0': f('Other period'),
                        ...Object.fromEntries(
                          Array.from({ length: 120 }, (_, i) => i + 1)
                            .filter((i) => !commonIntervals.includes(i))
                            .map((n) => [n, cycleLabel(n)]),
                        ),
                      }}
                      value={step > 0 && !commonIntervals.includes(step) ? String(step) : '0'}
                      on={(v) => {
                        if (Number(v)) next(Number(v));
                      }}
                    />
                  </div>
                  {proposed && example ? (
                    <>
                      <div className="fn-formgrid">
                        <Field label={f('Per payment') + ' / ' + x.currency} control="amount" value={amount || ''} min={0.01} on={(v) => setPrice(Number(v))} />
                        <Field
                          label={f('Next reserve month')}
                          value={month}
                          on={setMonth}
                          options={Object.fromEntries(Array.from({ length: Math.max(step, 12) }, (_, i) => shiftMonth(first, i)).map((d) => [d, d]))}
                        />
                      </div>
                      <small>
                        {join(
                          f('Next twelve months'),
                          format(example.annual / 100, x.currency),
                          f('Monthly average'),
                          format(example.monthly / 100, x.currency),
                        )}
                      </small>
                      {current && <small>{f('Replace budget hint')}</small>}
                    </>
                  ) : (
                    <small>{f(current ? 'Keep budget hint' : 'Status only hint')}</small>
                  )}
                </>
              )}
            </div>
          )}
          {decision === 'unsure' && <small>{f('Uncertain result')}</small>}
          {stopping && <p className="fn-help">{f('Stop budget hint')}</p>}
          {!!error && (
            <div role="alert" className="fn-error">
              {error}
            </div>
          )}
          <div className="fn-buttons sheet-actions">
            {skip && (
              <button type="button" className="btn" disabled={busy} onClick={skip}>
                {f('Skip for now')}
              </button>
            )}
            <button
              type="button"
              className="btn primary"
              disabled={busy || !decision || duplicate || (decision === 'linked' && !linked) || (!!proposed && !(amount > 0))}
              onClick={() => void submit()}
            >
              {f(busy ? 'Saving' : 'Save and next service')}
            </button>
          </div>
        </>
      )}
    </section>
  );
}
