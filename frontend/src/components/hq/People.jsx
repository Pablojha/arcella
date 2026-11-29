import { useState } from 'react';
import { UserMinus, UserPlus, Users } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import { usePaged } from '../../hooks/usePaged';
import api from '../../lib/api';
import { HQ_LEVELS, HQ_PERMISSIONS } from '../../lib/constants';
import { formatDate } from '../../lib/format';
import Button from '../ui/Button';
import Chips from '../ui/Chips';
import EmptyState from '../ui/EmptyState';
import Field from '../ui/Field';
import LoadMore from '../ui/LoadMore';
import Sheet from '../ui/Sheet';
import UserChip from '../ui/UserChip';

const STATUSES = [
  { value: 'invited', label: 'Invited' },
  { value: 'offboarded', label: 'Offboarded' },
];
const levelLabel = (level) => HQ_LEVELS.find((each) => each.value === level).label;

function InviteForm({ departments, onDone }) {
  const toast = useToast();
  const [form, setForm] = useState({ email: '', title: '', department: departments[0].key, level: 'member' });
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    if (await toast.run(() => api.post('/hq/v1/employees/invite', form), `Invitation sent to ${form.email}`)) onDone();
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Their Arcella account's email" hint="They need an Arcella account first; they accept the invitation in HQ.">
        <input type="email" required value={form.email} onChange={set('email')} className="input" />
      </Field>
      <Field label="Job title">
        <input required minLength={2} maxLength={80} value={form.title} onChange={set('title')} className="input" placeholder="Trust and Safety analyst" />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Department">
          <select value={form.department} onChange={set('department')} className="input">
            {departments.map((department) => (
              <option key={department.key} value={department.key}>
                {department.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Level">
          <select value={form.level} onChange={set('level')} className="input">
            {HQ_LEVELS.map((level) => (
              <option key={level.value} value={level.value}>
                {level.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Button type="submit" className="w-full">
        Send invitation
      </Button>
    </form>
  );
}

/** One employee: their place in the company, and for people who manage employees, the controls to change it. */
function Employee({ id, departments, colleagues, onChanged }) {
  const toast = useToast();
  const { data: person, setData } = useApi(`/hq/v1/employees/${id}`);
  if (!person) return <p className="text-sm text-muted">Loading…</p>;
  const nameOf = (key) => departments.find((department) => department.key === key)?.name ?? key;
  const save = async (changes, message) => {
    const saved = await toast.run(() => api.patch(`/hq/v1/employees/${id}`, changes));
    if (!saved) return;
    setData((current) => ({ ...current, ...saved }));
    onChanged();
    toast.success(saved.approval?.status === 'pending' ? 'Sent for approval: that permission needs a second person' : message);
  };
  const togglePermission = (permission) => save({ permissions: person.permissions.includes(permission) ? person.permissions.filter((each) => each !== permission) : [...person.permissions, permission] }, 'Permissions saved');
  const offboard = async () => {
    const reason = window.prompt(`Why is ${person.user.name} leaving? This ends their HQ access and signs them out everywhere.`);
    if (reason && (await toast.run(() => api.post(`/hq/v1/employees/${id}/offboard`, { reason }), `${person.user.name} was offboarded`))) onChanged(true);
  };
  const active = person.status === 'active';

  return (
    <div className="space-y-5">
      <UserChip user={person.user} sub={person.title} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
        <dt className="text-muted">Status</dt>
        <dd>{person.status === 'offboarded' ? `Offboarded ${formatDate(person.endedAt)}` : person.status === 'invited' ? 'Invited' : `Since ${formatDate(person.startedAt ?? person.createdAt)}`}</dd>
        <dt className="text-muted">Departments</dt>
        <dd>{person.departments.map((each) => `${nameOf(each.department)} (${levelLabel(each.level)})`).join(', ')}</dd>
        <dt className="text-muted">Manager</dt>
        <dd>{person.manager?.user?.name ?? 'None'}</dd>
      </dl>
      {person.mayManage && active && (
        <>
          <Field label="Manager">
            <select value={person.manager?._id ?? ''} onChange={(event) => save({ manager: event.target.value }, 'Manager saved')} className="input">
              <option value="">None</option>
              {colleagues
                .filter((colleague) => colleague._id !== id)
                .map((colleague) => (
                  <option key={colleague._id} value={colleague._id}>
                    {colleague.user.name} · {colleague.title}
                  </option>
                ))}
            </select>
          </Field>
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium text-ink/80">HQ permissions, on top of their site role</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {HQ_PERMISSIONS.map((permission) => (
                <label key={permission.value} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={person.permissions.includes(permission.value)} onChange={() => togglePermission(permission.value)} />
                  {permission.label}
                </label>
              ))}
            </div>
          </fieldset>
          <Button variant="secondary" icon={UserMinus} onClick={offboard} className="text-accent">
            Offboard
          </Button>
        </>
      )}
      {person.activity && (
        <section>
          <h3 className="mb-2 text-sm font-semibold">Recent actions</h3>
          {person.activity.length ? (
            <ul className="space-y-1 text-sm">
              {person.activity.map((entry) => (
                <li key={entry._id} className="flex justify-between gap-3">
                  <code>{entry.action}</code>
                  <span className="text-muted">{formatDate(entry.createdAt)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No actions recorded yet.</p>
          )}
        </section>
      )}
    </div>
  );
}

/** The company directory. Anyone in HQ can read it; people who manage employees invite, change and offboard. */
export default function People({ me }) {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(null);
  const [inviting, setInviting] = useState(false);
  const list = usePaged('/hq/v1/employees', { status: status || 'active' });
  const { data: departments } = useApi('/hq/v1/departments');
  const { data: colleagues } = useApi('/hq/v1/employees', { limit: 50 });
  const manages = me.permissions.includes('employees:manage');
  if (!departments) return null;
  const nameOf = (key) => departments.items.find((department) => department.key === key)?.name ?? key;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Chips options={STATUSES} value={status} onChange={setStatus} allLabel="Active" bleed={false} />
        {manages && (
          <Button icon={UserPlus} onClick={() => setInviting(true)}>
            Invite
          </Button>
        )}
      </div>
      <ul className="card divide-y divide-line">
        {list.items.map((person) => (
          <li key={person._id}>
            <button type="button" onClick={() => setOpen(person._id)} className="flex w-full items-center justify-between gap-3 p-3 text-left transition hover:bg-ink/5">
              <UserChip user={person.user} sub={`${person.title} · ${person.departments.map((each) => nameOf(each.department)).join(', ')}`} link={false} />
            </button>
          </li>
        ))}
      </ul>
      {!list.loading && !list.items.length && <EmptyState icon={Users} title={status ? `Nobody ${status}` : 'Nobody on the team yet'} text={manages ? 'Invite people by their Arcella account’s email.' : undefined} />}
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
      <Sheet open={Boolean(open)} onClose={() => setOpen(null)} title="Employee">
        {open && (
          <Employee
            key={open}
            id={open}
            departments={departments.items}
            colleagues={colleagues?.items ?? []}
            onChanged={(gone) => {
              list.reload();
              if (gone) setOpen(null);
            }}
          />
        )}
      </Sheet>
      <Sheet open={inviting} onClose={() => setInviting(false)} title="Invite to the team">
        <InviteForm
          departments={departments.items}
          onDone={() => {
            setInviting(false);
            setStatus('invited');
          }}
        />
      </Sheet>
    </div>
  );
}
