import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import { usePaged } from '../../hooks/usePaged';
import api from '../../lib/api';
import { ago, formatDate } from '../../lib/format';
import Button from '../ui/Button';
import Chips from '../ui/Chips';
import Field from '../ui/Field';
import LoadMore from '../ui/LoadMore';
import Sheet from '../ui/Sheet';

const SEVERITIES = ['SEV-1', 'SEV-2', 'SEV-3', 'SEV-4'];
const CATEGORIES = ['infrastructure', 'application', 'security', 'data', 'community', 'privacy', 'business', 'operations'];
const STAGES = ['detected', 'classified', 'assigned', 'contained', 'recovered', 'resolved', 'reviewed'];
const KINDS = [
  { value: 'update', label: 'Update' },
  { value: 'action', label: 'Action taken' },
  { value: 'communication', label: 'Communication' },
];

function OpenForm({ onOpened }) {
  const toast = useToast();
  const [form, setForm] = useState({ title: '', severity: 'SEV-3', category: 'application', services: '', affected: '' });
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    const services = form.services.split(',').map((service) => service.trim()).filter(Boolean);
    const created = await toast.run(() => api.post('/hq/v1/incidents', { ...form, services, affected: form.affected || undefined }), 'Incident opened');
    if (created) onOpened(created);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="What's happening">
        <input value={form.title} onChange={set('title')} required minLength={3} maxLength={160} className="input" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Severity" hint="SEV-1: outage, compromise or data exposure. SEV-4: minor.">
          <select value={form.severity} onChange={set('severity')} className="input">
            {SEVERITIES.map((severity) => (
              <option key={severity}>{severity}</option>
            ))}
          </select>
        </Field>
        <Field label="Category">
          <select value={form.category} onChange={set('category')} className="input">
            {CATEGORIES.map((category) => (
              <option key={category}>{category}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Affected services" hint="Separated by commas, for example: feed, media">
        <input value={form.services} onChange={set('services')} className="input" />
      </Field>
      <Field label="Who is affected">
        <input value={form.affected} onChange={set('affected')} maxLength={200} className="input" placeholder="Everyone posting photos" />
      </Field>
      <Button type="submit" className="w-full">
        Open incident
      </Button>
    </form>
  );
}

/** One incident: its stage moves forward only, and every change lands on the timeline. */
function Incident({ id, canManage, colleagues, onChanged }) {
  const toast = useToast();
  const { data: item, setData } = useApi(`/hq/v1/incidents/${id}`);
  const [entry, setEntry] = useState({ kind: 'update', text: '' });
  const [review, setReview] = useState(null);
  if (!item) return <p className="text-sm text-muted">Loading…</p>;
  const act = (request, message) =>
    toast.run(async () => {
      setData(await request());
      onChanged();
      return true;
    }, message);
  const change = (changes, message) => act(() => api.patch(`/hq/v1/incidents/${id}`, changes), message);
  const later = STAGES.slice(STAGES.indexOf(item.status) + 1);
  const person = (field, label) => (
    <Field label={label}>
      <select value={item[field]?._id ?? ''} disabled={!canManage} onChange={(event) => event.target.value && change({ [field]: event.target.value }, `${label} saved`)} className="input">
        <option value="">Nobody yet</option>
        {colleagues.map((colleague) => (
          <option key={colleague._id} value={colleague.user._id}>
            {colleague.user.name}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs text-muted">
          INC-{item.number} · {item.severity} · {item.category}
        </p>
        <h3 className="font-semibold">{item.title}</h3>
        <p className="text-sm text-muted">
          {item.status} · detected {formatDate(item.detectedAt)}
          {item.services.length > 0 && ` · ${item.services.join(', ')}`}
          {item.affected && ` · ${item.affected}`}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {person('commander', 'Incident commander')}
        {person('owner', 'Technical owner')}
      </div>
      {canManage && later.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {later.slice(0, 3).map((stage) => (
            <Button key={stage} size="sm" variant="secondary" onClick={() => (stage === 'reviewed' ? setReview({ rootCause: item.rootCause ?? '', preventive: item.preventive.join('\n') }) : change({ status: stage }, `Moved to ${stage}`))}>
              Move to {stage}
            </Button>
          ))}
        </div>
      )}
      {(review || item.rootCause) && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Post-incident review</h3>
          {review ? (
            <>
              <Field label="Root cause">
                <textarea value={review.rootCause} onChange={(event) => setReview((current) => ({ ...current, rootCause: event.target.value }))} rows={3} maxLength={3000} className="input resize-none" />
              </Field>
              <Field label="Preventive actions, one per line">
                <textarea value={review.preventive} onChange={(event) => setReview((current) => ({ ...current, preventive: event.target.value }))} rows={3} className="input resize-none" />
              </Field>
              <Button
                size="sm"
                onClick={async () => {
                  const preventive = review.preventive.split('\n').map((line) => line.trim()).filter(Boolean);
                  if (await change({ status: 'reviewed', rootCause: review.rootCause, preventive }, 'Review recorded')) setReview(null);
                }}
              >
                Record the review
              </Button>
            </>
          ) : (
            <>
              <p className="text-sm">{item.rootCause}</p>
              <ul className="list-disc pl-5 text-sm">{item.preventive.map((action) => <li key={action}>{action}</li>)}</ul>
            </>
          )}
        </section>
      )}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Timeline</h3>
        {canManage && (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (await act(() => api.post(`/hq/v1/incidents/${id}/timeline`, entry), 'Added to the timeline')) setEntry((current) => ({ ...current, text: '' }));
            }}
            className="flex flex-wrap gap-2"
          >
            <select value={entry.kind} onChange={(event) => setEntry((current) => ({ ...current, kind: event.target.value }))} className="input w-auto" aria-label="Kind of entry">
              {KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
            <input value={entry.text} onChange={(event) => setEntry((current) => ({ ...current, text: event.target.value }))} required maxLength={2000} className="input min-w-0 flex-1" aria-label="Timeline entry" />
            <Button type="submit" variant="secondary">
              Add
            </Button>
          </form>
        )}
        <ol className="space-y-1 text-sm">
          {[...item.timeline].reverse().map((line) => (
            <li key={line.at + line.text} className="flex justify-between gap-3">
              <span>
                <span className="text-muted">{line.kind} · </span>
                {line.text}
                <span className="text-muted"> · {line.actor?.name}</span>
              </span>
              <span className="shrink-0 text-muted">{ago(line.at)}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

export default function Incidents({ me }) {
  const [params, setParams] = useSearchParams();
  const [all, setAll] = useState('');
  const [opening, setOpening] = useState(false);
  const list = usePaged('/hq/v1/incidents', { open: !all });
  const { data: colleagues } = useApi('/hq/v1/employees', { limit: 50 });
  const canManage = me.permissions.includes('incidents:manage');
  const open = params.get('incident');
  const show = (id) => setParams(id ? { tab: 'incidents', incident: id } : { tab: 'incidents' }, { replace: true });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips options={[{ value: 'all', label: 'All, with resolved' }]} value={all} onChange={setAll} allLabel="Open" bleed={false} />
        {canManage && (
          <Button icon={Plus} onClick={() => setOpening(true)}>
            Open an incident
          </Button>
        )}
      </div>
      <ul className="card divide-y divide-line">
        {list.items.map((item) => (
          <li key={item._id}>
            <button type="button" onClick={() => show(item._id)} className="flex w-full items-center justify-between gap-3 p-3 text-left transition hover:bg-ink/5">
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  INC-{item.number} · {item.title}
                </span>
                <span className="block truncate text-xs text-muted">
                  {item.category} · {item.status} · commander {item.commander?.name ?? 'not set'}
                </span>
              </span>
              <span className={`shrink-0 text-xs font-semibold ${['SEV-1', 'SEV-2'].includes(item.severity) && !item.resolvedAt ? 'text-accent' : 'text-muted'}`}>{item.severity}</span>
            </button>
          </li>
        ))}
        {!list.loading && !list.items.length && <li className="p-4 text-sm text-muted">{all ? 'No incidents recorded.' : 'No open incidents.'}</li>}
      </ul>
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
      <Sheet open={opening} onClose={() => setOpening(false)} title="Open an incident">
        <OpenForm
          onOpened={(created) => {
            setOpening(false);
            list.reload();
            show(created._id);
          }}
        />
      </Sheet>
      <Sheet open={Boolean(open)} onClose={() => show(null)} title="Incident">
        {open && <Incident key={open} id={open} canManage={canManage} colleagues={colleagues?.items ?? []} onChanged={list.reload} />}
      </Sheet>
    </div>
  );
}
