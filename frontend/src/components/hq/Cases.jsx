import { useState } from 'react';
import { ClipboardList, Plus } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import { usePaged } from '../../hooks/usePaged';
import api from '../../lib/api';
import { ago, formatDate } from '../../lib/format';
import Button from '../ui/Button';
import Chips from '../ui/Chips';
import EmptyState from '../ui/EmptyState';
import Field from '../ui/Field';
import LoadMore from '../ui/LoadMore';
import Sheet from '../ui/Sheet';

const PRIORITIES = ['low', 'normal', 'high', 'urgent'];
const SCOPES = [
  { value: 'mine', label: 'Assigned to me' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'done', label: 'Finished' },
];
// Where the work on each kind of case is done; the case follows on its own when it is.
const WORK_IN = {
  support: ['/admin?tab=support', 'Answer in the support queue'],
  moderation: ['/admin?tab=reports', 'Decide in the report queue'],
  verification: ['/admin?tab=verifications', 'Review in the verification queue'],
  firm_verification: ['/admin?tab=firms', 'Verify in firm moderation'],
};
const words = (status) => status.replace('_', ' ');
const INPUT = { text: 'text', email: 'email', number: 'number', date: 'date' };
const shown = (field, value) => (field.type === 'date' ? formatDate(value) : field.type === 'number' ? Number(value).toLocaleString('en-IN') : value);

/** A type's own fields, drawn from the form the API declares and checks. */
function FieldInputs({ form, values, onChange }) {
  return form.map((field) => (
    <Field key={field.key} label={`${field.label}${field.required ? '' : ' (optional)'}`}>
      {field.type === 'select' ? (
        <select value={values[field.key] ?? ''} onChange={(event) => onChange(field.key, event.target.value)} required={field.required} className="input">
          <option value="">Choose…</option>
          {field.options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      ) : (
        <input type={INPUT[field.type]} value={values[field.key] ?? ''} onChange={(event) => onChange(field.key, event.target.value)} required={field.required} min={field.type === 'number' ? 0 : undefined} className="input" />
      )}
    </Field>
  ));
}

function NewCase({ types, onCreated }) {
  const toast = useToast();
  const [type, setType] = useState(types[0]);
  const [form, setForm] = useState({ title: '', priority: 'normal', fields: {} });
  const submit = async (event) => {
    event.preventDefault();
    const created = await toast.run(() => api.post('/hq/v1/cases', { type: type.value, ...form }), `${type.label} opened`);
    if (created) onCreated(created);
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Type of case">
        <select value={type.value} onChange={(event) => {
            setType(types.find((each) => each.value === event.target.value));
            setForm((current) => ({ ...current, fields: {} }));
          }} className="input">
          {types.map((each) => (
            <option key={each.value} value={each.value}>
              {each.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Title">
        <input value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} required minLength={3} maxLength={160} className="input" />
      </Field>
      <FieldInputs form={type.form} values={form.fields} onChange={(key, value) => setForm((current) => ({ ...current, fields: { ...current.fields, [key]: value } }))} />
      <Button type="submit" className="w-full">
        Open {type.label.toLowerCase()}
      </Button>
    </form>
  );
}

function CaseDetail({ id, colleagues, onChanged }) {
  const toast = useToast();
  const { data: item, setData } = useApi(`/hq/v1/cases/${id}`);
  const [note, setNote] = useState('');
  const [moveNote, setMoveNote] = useState('');
  const [details, setDetails] = useState(null);
  if (!item) return <p className="text-sm text-muted">Loading…</p>;
  const act = (request, message) =>
    toast.run(async () => {
      setData(await request());
      onChanged();
      return true;
    }, message);
  const patch = (changes, message) => act(() => api.patch(`/hq/v1/cases/${id}`, changes), message);
  const work = WORK_IN[item.type];
  const live = item.canWork && !item.closedAt;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs text-muted">{item.label}</p>
        <h3 className="font-semibold">{item.title}</h3>
        <p className="text-sm text-muted">
          {words(item.status)} · {item.priority} priority · due {formatDate(item.due)}
          {item.overdue && <span className="font-medium text-accent"> · overdue</span>}
        </p>
        {item.resolution && <p className="mt-1 text-sm">Outcome: {item.resolution}</p>}
      </div>
      {item.type === 'appeal' && (
        <blockquote className="rounded-xl border border-line p-3 text-sm">
          <p className="text-muted">
            Removed {item.fields.contentType} ({item.fields.reason}). The member writes:
          </p>
          <p className="mt-1 whitespace-pre-line">{item.fields.text}</p>
        </blockquote>
      )}
      {item.form && (
        <section className="space-y-2">
          {details ? (
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                if (await patch({ fields: details }, 'Details saved')) setDetails(null);
              }}
              className="space-y-3"
            >
              <FieldInputs form={item.form} values={details} onChange={(key, value) => setDetails((current) => ({ ...current, [key]: value }))} />
              <Button type="submit" size="sm">
                Save details
              </Button>
            </form>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
              {item.form
                .filter((field) => item.fields[field.key] != null)
                .flatMap((field) => [
                  <dt key={`${field.key}-label`} className="text-muted">
                    {field.label}
                  </dt>,
                  <dd key={field.key}>{shown(field, item.fields[field.key])}</dd>,
                ])}
            </dl>
          )}
          {live && !details && (
            <Button size="sm" variant="secondary" onClick={() => setDetails(Object.fromEntries(item.form.map((field) => [field.key, field.type === 'date' && item.fields[field.key] ? item.fields[field.key].slice(0, 10) : (item.fields[field.key] ?? '')])))}>
              Edit details
            </Button>
          )}
        </section>
      )}
      {work && live && (
        <Button to={work[0]} variant="secondary">
          {work[1]}
        </Button>
      )}
      {live && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Assigned to">
            <select value={item.assignee?._id ?? ''} onChange={(event) => event.target.value && patch({ assignee: event.target.value }, 'Assigned')} className="input">
              <option value="">Nobody yet</option>
              {colleagues.map((colleague) => (
                <option key={colleague._id} value={colleague.user._id}>
                  {colleague.user.name} · {colleague.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={item.priority} onChange={(event) => patch({ priority: event.target.value }, 'Priority saved')} className="input">
              {PRIORITIES.map((priority) => (
                <option key={priority}>{priority}</option>
              ))}
            </select>
          </Field>
        </div>
      )}
      {live && item.moves.length > 0 && (
        <div className="space-y-2">
          <Field label="Note for the move (optional)">
            <input value={moveNote} onChange={(event) => setMoveNote(event.target.value)} maxLength={1000} className="input" />
          </Field>
          <div className="flex flex-wrap gap-2">
            {item.moves.map((to) => (
              <Button key={to} variant="secondary" onClick={() => act(() => api.post(`/hq/v1/cases/${id}/transition`, { to, note: moveNote || undefined }), `Moved to ${words(to)}`)}>
                Move to {words(to)}
              </Button>
            ))}
          </div>
        </div>
      )}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Internal notes · never shown to members</h3>
        {item.notes.map((entry) => (
          <p key={entry.at} className="rounded-xl bg-ink/5 p-2.5 text-sm">
            <span className="font-medium">{entry.author?.name}:</span> {entry.text}
          </p>
        ))}
        {item.canWork && (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (await act(() => api.post(`/hq/v1/cases/${id}/notes`, { text: note }), 'Note added')) setNote('');
            }}
            className="flex gap-2"
          >
            <input value={note} onChange={(event) => setNote(event.target.value)} required maxLength={2000} className="input" aria-label="Add a note" placeholder="Add a note" />
            <Button type="submit" variant="secondary">
              Add
            </Button>
          </form>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-sm font-semibold">History</h3>
        <ol className="space-y-1 text-sm">
          {item.history.map((entry) => (
            <li key={entry.at + entry.action} className="flex justify-between gap-3">
              <span>
                {entry.action}
                {entry.to && ` → ${words(entry.to)}`}
                {entry.note && <span className="text-muted"> · {entry.note}</span>}
                <span className="text-muted"> · {entry.actor?.name ?? 'Arcella'}</span>
              </span>
              <span className="shrink-0 text-muted">{ago(entry.at)}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}

/** Every case the viewer's permissions or departments cover: open first by due time, with filters. */
export default function Cases() {
  const [params, setParams] = useSearchParams();
  const [type, setType] = useState('');
  const [scope, setScope] = useState('');
  const [creating, setCreating] = useState(false);
  const list = usePaged('/hq/v1/cases', { type, mine: scope === 'mine', overdue: scope === 'overdue', done: scope === 'done' });
  const { data: kinds } = useApi('/hq/v1/cases', { limit: 1 });
  const { data: colleagues } = useApi('/hq/v1/employees', { limit: 50 });
  const open = params.get('case');
  const show = (id) => setParams(id ? { tab: 'cases', case: id } : { tab: 'cases' }, { replace: true });
  const creatable = kinds?.types.filter((each) => each.canCreate) ?? [];
  if (kinds && !kinds.types.length) return <EmptyState icon={ClipboardList} title="No workflows for your role yet" text="Cases appear here once your permissions or departments cover a kind of work." />;

  return (
    <div className="space-y-4">
      {creatable.length > 0 && (
        <Button icon={Plus} onClick={() => setCreating(true)}>
          New case
        </Button>
      )}
      <Chips options={kinds?.types ?? []} value={type} onChange={setType} allLabel="All kinds" bleed={false} />
      <Chips options={SCOPES} value={scope} onChange={setScope} allLabel="Open" bleed={false} />
      <ul className="card divide-y divide-line">
        {list.items.map((item) => (
          <li key={item._id}>
            <button type="button" onClick={() => show(item._id)} className="flex w-full items-center justify-between gap-3 p-3 text-left transition hover:bg-ink/5">
              <span className="min-w-0">
                <span className="block truncate font-medium">{item.title}</span>
                <span className="block truncate text-xs text-muted">
                  {item.label} · {words(item.status)} · {item.assignee?.name ?? 'unassigned'}
                </span>
              </span>
              <span className={`shrink-0 text-xs font-medium ${item.overdue || item.priority === 'urgent' ? 'text-accent' : 'text-muted'}`}>{item.overdue ? 'Overdue' : item.closedAt ? 'Finished' : `Due ${formatDate(item.due)}`}</span>
            </button>
          </li>
        ))}
        {!list.loading && !list.items.length && <li className="p-4 text-sm text-muted">Nothing here.</li>}
      </ul>
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
      <Sheet open={creating} onClose={() => setCreating(false)} title="New case">
        {creating && (
          <NewCase
            types={creatable}
            onCreated={(created) => {
              setCreating(false);
              list.reload();
              show(created._id);
            }}
          />
        )}
      </Sheet>
      <Sheet open={Boolean(open)} onClose={() => show(null)} title="Case">
        {open && <CaseDetail key={open} id={open} colleagues={colleagues?.items ?? []} onChanged={list.reload} />}
      </Sheet>
    </div>
  );
}
