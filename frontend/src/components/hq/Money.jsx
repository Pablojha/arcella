import { IndianRupee, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import { usePaged } from '../../hooks/usePaged';
import api from '../../lib/api';
import { formatDate, plural } from '../../lib/format';
import { indiaToday, moneyRanges, rupees } from '../../lib/money';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Field from '../ui/Field';
import LoadMore from '../ui/LoadMore';
import { ListSkeleton } from '../ui/Skeleton';
import Tabs from '../ui/Tabs';
import MoneyChart from './MoneyChart';

const percent = (share) => `${share >= 0.995 ? 100 : share < 0.01 && share > 0 ? '<1' : Math.round(share * 100)}%`;

/** One number with its label, for the row under the headline figure. */
function Tile({ label, value, note }) {
  return (
    <div className="card p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold text-ink">{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    </div>
  );
}

/** Parts of the income, largest first: a name, its amount and share, and a bar on one shared scale. */
function Ranked({ title, rows, empty }) {
  const largest = Math.max(1, ...rows.map((row) => row.amount));
  return (
    <section className="card p-4">
      <h3 className="mb-3 font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{empty}</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.key ?? row.name}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">{row.label ?? row.name}</span>
                <span className="shrink-0 tabular-nums">
                  <strong className="font-semibold">{rupees(row.amount)}</strong>
                  <span className="ml-1.5 text-xs text-muted">{percent(row.share)}</span>
                </span>
              </div>
              <div className="mt-1.5 h-2 rounded-r-full bg-ink/5" aria-hidden>
                <div className="h-2 rounded-r-full" style={{ width: `${Math.max(1, (row.amount / largest) * 100)}%`, background: 'var(--series-1)' }} />
              </div>
              <p className="mt-0.5 text-xs text-muted">{plural(row.entries, 'payment')}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const blank = () => ({ amount: '', source: '', payer: '', receivedOn: indiaToday(), method: 'bank_transfer', reference: '', note: '' });

/** Records money received. Mistakes are voided from the list below, never edited, so the books show what happened. */
function RecordIncome({ options, onRecorded, onClose }) {
  const toast = useToast();
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    const body = { ...form, amount: Number(form.amount), reference: form.reference || undefined, note: form.note || undefined };
    const saved = await toast.run(() => api.post('/hq/v1/finance/income', body), `${rupees(Math.round(Number(form.amount) * 100))} recorded`);
    setBusy(false);
    if (saved) {
      setForm(blank());
      onRecorded();
    }
  };
  return (
    <form onSubmit={submit} className="card space-y-3 p-4" aria-label="Record income">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Record income</h3>
        {onClose && (
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Amount (₹)">
          <input type="number" inputMode="decimal" min="0.01" step="0.01" value={form.amount} onChange={set('amount')} required className="input" />
        </Field>
        <Field label="Received on">
          <input type="date" value={form.receivedOn} max={indiaToday()} onChange={set('receivedOn')} required className="input" />
        </Field>
        <Field label="Where it came from">
          <select value={form.source} onChange={set('source')} required className="input">
            <option value="" disabled>
              Choose a source
            </option>
            {options.sources.map((source) => (
              <option key={source.key} value={source.key}>
                {source.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Paid by" hint="A firm, college, sponsor or person">
          <input value={form.payer} onChange={set('payer')} required minLength={2} maxLength={120} className="input" />
        </Field>
        <Field label="Paid with">
          <select value={form.method} onChange={set('method')} className="input">
            {options.methods.map((method) => (
              <option key={method.key} value={method.key}>
                {method.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Invoice or transaction ID (optional)">
          <input value={form.reference} onChange={set('reference')} maxLength={80} className="input" />
        </Field>
      </div>
      <Field label="Note (optional)">
        <input value={form.note} onChange={set('note')} maxLength={300} className="input" />
      </Field>
      <Button type="submit" loading={busy} icon={Plus}>
        Record income
      </Button>
    </form>
  );
}

/** Every entry, newest first; voided ones stay listed, crossed out, with who voided them and why. */
function Entries({ options, onChanged }) {
  const toast = useToast();
  const [source, setSource] = useState('');
  const list = usePaged('/hq/v1/finance/income', { source });
  const [voiding, setVoiding] = useState(null);
  const [reason, setReason] = useState('');
  const confirmVoid = async (event) => {
    event.preventDefault();
    if (await toast.run(() => api.post(`/hq/v1/finance/income/${voiding}/void`, { reason }), 'Entry voided')) {
      setVoiding(null);
      setReason('');
      list.reload();
      onChanged();
    }
  };
  return (
    <section className="card">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
        <h3 className="font-semibold">Income entries</h3>
        <select value={source} onChange={(event) => setSource(event.target.value)} aria-label="Show entries from" className="input h-9 w-auto py-0 text-sm">
          <option value="">Every source</option>
          {options.sources.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
      </div>
      {list.loading && !list.items.length && <ListSkeleton count={3} />}
      {!list.loading && !list.items.length && <p className="p-4 text-sm text-muted">No income recorded{source ? ' from this source' : ''} yet.</p>}
      <ul className="divide-y divide-line">
        {list.items.map((item) => (
          <li key={item._id} className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              {/* Voided entries are crossed out, not faded, so every line stays readable. */}
              <div className="min-w-0">
                <p className={`font-medium ${item.voided ? 'line-through decoration-2' : ''}`}>{item.payer}</p>
                <p className="text-xs text-muted">
                  {item.sourceLabel} · {item.methodLabel} · received {formatDate(`${item.receivedOn}T00:00:00+05:30`)}
                  {item.reference && ` · ${item.reference}`}
                </p>
                {item.note && <p className="mt-1 text-sm">{item.note}</p>}
                <p className="mt-1 text-xs text-muted">Recorded by {item.recordedBy?.name ?? 'a former team member'}</p>
                {item.voided && (
                  <p className="mt-1 text-xs text-accent">
                    Voided by {item.voided.by?.name ?? 'a former team member'} on {formatDate(item.voided.at)}: {item.voided.reason}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2">
                <strong className={`font-semibold tabular-nums ${item.voided ? 'line-through decoration-2' : ''}`}>{rupees(item.amount)}</strong>
                {item.voided && <span className="text-xs font-medium text-accent">Voided</span>}
                {!item.voided && voiding !== item._id && (
                  <Button size="sm" variant="danger" onClick={() => setVoiding(item._id)}>
                    Void
                  </Button>
                )}
              </div>
            </div>
            {voiding === item._id && (
              <form onSubmit={confirmVoid} className="mt-3 flex flex-wrap items-end gap-2">
                <Field label="Why is this entry wrong?" className="min-w-56 flex-1">
                  <input value={reason} onChange={(event) => setReason(event.target.value)} required minLength={3} maxLength={300} autoFocus className="input" />
                </Field>
                <Button type="submit" size="sm" variant="secondary">
                  Void entry
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setVoiding(null)}>
                  Cancel
                </Button>
              </form>
            )}
          </li>
        ))}
      </ul>
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
    </section>
  );
}

/**
 * HQ → Money (finance staff): how much income came in, from where and from whom, beside the expenses paid, for a
 * financial year, the last 12 months or all time. Income is what the team records here; expenses are the expense
 * cases marked paid in Workflows.
 */
export default function Money() {
  const ranges = useMemo(() => moneyRanges(), []);
  const [range, setRange] = useState('fy');
  const chosen = ranges.find((item) => item.value === range);
  const summary = useApi('/hq/v1/finance', chosen.from ? { from: chosen.from, to: chosen.to } : undefined);
  const { data: options } = useApi('/hq/v1/finance/options');
  const [recording, setRecording] = useState(false);
  const [changes, setChanges] = useState(0);
  const changed = () => {
    summary.reload();
    setChanges((count) => count + 1);
  };

  const data = summary.data;
  const nothingYet = data && data.allTime.income === 0 && data.totals.expenses === 0;
  const { totals } = data ?? {};

  return (
    <div className="space-y-4">
      <Tabs variant="pill" tabs={ranges} value={range} onChange={setRange} />
      {summary.error && <EmptyState icon={IndianRupee} title="Money didn't load" text={summary.error.message} />}
      {!data && summary.loading && <ListSkeleton count={3} />}
      {data && (
        // While another range loads, the previous one stays on screen, dimmed.
        <div className={`space-y-4 transition-opacity ${summary.loading ? 'opacity-60' : ''}`}>
          {nothingYet ? (
            <EmptyState
              icon={IndianRupee}
              title="No money recorded yet"
              text="Record income as it arrives, such as sponsorships, partnerships and job listings. It shows here by month, by source and by payer, beside the expenses marked paid in Workflows."
            />
          ) : (
            <>
              <section className="card p-5">
                <p className="text-sm text-muted">Income received · {chosen.label}</p>
                <p data-testid="income-total" className="mt-1 text-5xl font-semibold tracking-tight text-ink">
                  {rupees(totals.income)}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {plural(totals.entries, 'payment')} · {formatDate(`${data.from}T00:00:00+05:30`)} to {formatDate(`${data.to}T00:00:00+05:30`)}
                </p>
              </section>
              <div className="grid gap-3 sm:grid-cols-3">
                <Tile label="Expenses paid" value={rupees(totals.expenses)} note={plural(totals.expenseEntries, 'expense')} />
                <Tile label="Net (income minus expenses)" value={rupees(totals.net)} note={totals.net < 0 ? 'More went out than came in' : 'Kept after expenses'} />
                <Tile label="Income, all time" value={rupees(data.allTime.income)} note="Every entry not voided" />
              </div>
              <section className="card p-4">
                <h3 className="font-semibold">Money in and out</h3>
                <p className="mb-3 text-xs text-muted">By {data.granularity === 'year' ? 'financial year (April to March)' : 'month'} · expenses counted on the day they were paid</p>
                <MoneyChart periods={data.periods} granularity={data.granularity} />
              </section>
              <div className="grid gap-4 lg:grid-cols-2">
                <Ranked title="Where the income came from" rows={data.sources} empty="No income in this period." />
                <Ranked title="Who paid the most" rows={data.payers} empty="No income in this period." />
              </div>
            </>
          )}
        </div>
      )}
      {options &&
        (recording || nothingYet ? (
          <RecordIncome options={options} onRecorded={changed} onClose={nothingYet ? undefined : () => setRecording(false)} />
        ) : (
          <Button icon={Plus} onClick={() => setRecording(true)}>
            Record income
          </Button>
        ))}
      {options && <Entries key={changes} options={options} onChanged={changed} />}
    </div>
  );
}
