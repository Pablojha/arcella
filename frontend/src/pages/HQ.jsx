import { Building2, ShieldCheck } from 'lucide-react';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import { ListSkeleton } from '../components/ui/Skeleton';
import UserChip from '../components/ui/UserChip';
import { useApi } from '../hooks/useApi';
import NotFound from './NotFound';

function Departments() {
  const { data, error } = useApi('/hq/v1/departments');
  if (error) return <EmptyState icon={Building2} title="Can't show the departments" text={error.message} />;
  if (!data) return <ListSkeleton count={4} />;
  return (
    <section aria-labelledby="departments">
      <h2 id="departments" className="mb-3 font-display text-lg font-semibold">Departments</h2>
      <ul className="grid gap-3 md:grid-cols-2">
        {data.items.map((department) => (
          <li key={department.key} className="card flex flex-col gap-3 p-4">
            <div>
              <h3 className="font-semibold">{department.name}</h3>
              <p className="mt-1 text-sm text-muted">{department.responsibilities}</p>
            </div>
            {department.heads.map((head) => <UserChip key={head._id} user={head} sub={`Head · ${head.title}`} size={32} />)}
            <p className="mt-auto text-xs text-muted">{department.size ? `${department.size} on the team` : 'Nobody on the team yet'}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Arcella HQ, the company's own workspace. The API decides who gets in; this page only follows its answer. */
export default function HQ() {
  const { data: me, error, loading } = useApi('/hq/v1/me');
  if (error?.status === 403) return <NotFound />;
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Arcella HQ" subtitle={me?.employee.title ? `${me.employee.title} · the company workspace` : 'The company workspace'} />
      {loading && <ListSkeleton count={4} />}
      {error && <EmptyState icon={Building2} title="HQ didn't load" text={error.message} />}
      {me && !me.twoFactor && (
        <EmptyState
          icon={ShieldCheck}
          title="Turn on two-factor sign-in first"
          text="HQ holds company and member records, so every team account needs a code from an authenticator app at sign-in."
          action={<Button to="/settings?section=security">Open security settings</Button>}
        />
      )}
      {me?.twoFactor && <Departments />}
    </div>
  );
}
