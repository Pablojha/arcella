import { useState } from 'react';
import { ArrowLeft, Building2, Plus, X } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import api from '../../lib/api';
import { HQ_LEVELS } from '../../lib/constants';
import Button, { IconButton } from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { Metrics } from './Overview';
import { ListSkeleton } from '../ui/Skeleton';
import UserChip from '../ui/UserChip';

const levelLabel = (level) => HQ_LEVELS.find((each) => each.value === level).label;
const blank = { title: '', metric: '', target: '', due: '', done: false };

/** A department's objectives; its heads (and people who manage every department) edit them. */
function Objectives({ department, onSaved }) {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const editing = rows !== null;
  const set = (index, key, value) => setRows((list) => list.map((row, at) => (at === index ? { ...row, [key]: value } : row)));
  const save = async () => {
    const objectives = rows.filter((row) => row.title.trim()).map(({ _id, ...row }) => ({ ...row, due: row.due || undefined }));
    const saved = await toast.run(() => api.put(`/hq/v1/departments/${department.key}/objectives`, { objectives }), 'Objectives saved');
    if (saved) {
      onSaved(saved.objectives);
      setRows(null);
    }
  };

  return (
    <section className="card space-y-3 p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">Objectives</h2>
        {department.canEdit && !editing && (
          <Button variant="secondary" size="sm" onClick={() => setRows(department.objectives.map((row) => ({ ...row, due: row.due?.slice(0, 10) ?? '' })))}>
            Edit
          </Button>
        )}
      </div>
      {editing ? (
        <div className="space-y-3">
          {rows.map((row, index) => (
            <div key={index} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_auto]">
              <div className="grid gap-2 sm:grid-cols-2">
                <input value={row.title} onChange={(event) => set(index, 'title', event.target.value)} maxLength={120} className="input sm:col-span-2" aria-label={`Objective ${index + 1}`} placeholder="Objective" />
                <input value={row.metric ?? ''} onChange={(event) => set(index, 'metric', event.target.value)} maxLength={120} className="input" aria-label={`Objective ${index + 1} measure`} placeholder="Measured by" />
                <input value={row.target ?? ''} onChange={(event) => set(index, 'target', event.target.value)} maxLength={60} className="input" aria-label={`Objective ${index + 1} target`} placeholder="Target" />
                <input type="date" value={row.due} onChange={(event) => set(index, 'due', event.target.value)} className="input" aria-label={`Objective ${index + 1} due date`} />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={row.done} onChange={(event) => set(index, 'done', event.target.checked)} /> Done
                </label>
              </div>
              <IconButton icon={X} label={`Remove objective ${index + 1}`} onClick={() => setRows((list) => list.filter((_, at) => at !== index))} />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {rows.length < 20 && (
              <Button variant="secondary" size="sm" icon={Plus} onClick={() => setRows((list) => [...list, blank])}>
                Add an objective
              </Button>
            )}
            <Button size="sm" onClick={save}>
              Save objectives
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setRows(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : department.objectives.length ? (
        <ul className="space-y-2">
          {department.objectives.map((row) => (
            <li key={row._id} className={row.done ? 'text-muted line-through' : ''}>
              <p className="font-medium">{row.title}</p>
              <p className="text-sm text-muted">{[row.metric, row.target && `target ${row.target}`, row.due && `due ${new Date(row.due).toLocaleDateString('en-IN')}`].filter(Boolean).join(' · ')}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No objectives set yet.</p>
      )}
    </section>
  );
}

function Department({ departmentKey, onBack }) {
  const { data, setData, error } = useApi(`/hq/v1/departments/${departmentKey}`);
  if (error) return <EmptyState icon={Building2} title="Can't show the department" text={error.message} />;
  if (!data) return <ListSkeleton count={2} />;
  return (
    <div className="space-y-4">
      <Button variant="secondary" size="sm" icon={ArrowLeft} onClick={onBack}>
        All departments
      </Button>
      <div>
        <h2 className="font-display text-xl font-semibold">{data.name}</h2>
        <p className="text-sm text-muted">{data.responsibilities}</p>
      </div>
      {data.metrics && <Metrics metrics={data.metrics} />}
      <Objectives department={data} onSaved={(objectives) => setData((current) => ({ ...current, objectives }))} />
      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Team</h2>
        {data.members.length ? data.members.map((member) => <UserChip key={member._id} user={member.user} sub={`${levelLabel(member.level)} · ${member.title}`} />) : <p className="text-sm text-muted">Nobody on the team yet.</p>}
      </section>
    </div>
  );
}

/** The ten departments with their heads and size; one opens with its team and objectives. */
export default function Departments() {
  const [params, setParams] = useSearchParams();
  const { data, error } = useApi('/hq/v1/departments');
  const open = params.get('department');
  const show = (key) => setParams(key ? { tab: 'departments', department: key } : { tab: 'departments' }, { replace: true });
  if (open) return <Department departmentKey={open} onBack={() => show(null)} />;
  if (error) return <EmptyState icon={Building2} title="Can't show the departments" text={error.message} />;
  if (!data) return <ListSkeleton count={4} />;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {data.items.map((department) => (
        <li key={department.key}>
          <button type="button" onClick={() => show(department.key)} className="card flex h-full w-full flex-col gap-3 p-4 text-left transition hover:border-ink/25">
            <span>
              <span className="block font-semibold">{department.name}</span>
              <span className="mt-1 block text-sm text-muted">{department.responsibilities}</span>
            </span>
            {department.heads.map((head) => (
              <UserChip key={head._id} user={head} sub={`Head · ${head.title}`} size={32} link={false} />
            ))}
            <span className="mt-auto text-xs text-muted">{department.size ? `${department.size} on the team` : 'Nobody on the team yet'}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
