import { Server } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import api from '../../lib/api';
import { ago } from '../../lib/format';
import EmptyState from '../ui/EmptyState';
import { ListSkeleton } from '../ui/Skeleton';
import Toggle from '../ui/Toggle';

const Unavailable = ({ reason }) => <p className="text-sm text-muted">{reason}</p>;

/** Switches the team can flip without a release; sensitive ones wait for a second person. */
function Flags({ canChange }) {
  const toast = useToast();
  const { data, reload } = useApi('/hq/v1/flags');
  const flip = async (flag) => {
    const result = await toast.run(() => api.put(`/hq/v1/flags/${flag.key}`, { enabled: !flag.enabled }));
    if (!result) return;
    toast.success(result.approval?.status === 'pending' ? 'Sent for approval: someone else has to agree' : `${flag.label}: ${flag.enabled ? 'off' : 'on'}`);
    reload();
  };
  return (
    <section className="card space-y-3 p-4">
      <h2 className="font-semibold">Switches</h2>
      {data?.items.map((flag) => (
        <Toggle
          key={flag.key}
          checked={flag.enabled}
          onChange={() => flip(flag)}
          disabled={!canChange}
          label={flag.label}
          hint={`${flag.description}${flag.sensitive ? ' Needs a second person’s approval.' : ''}${flag.updatedBy ? ` Last changed by ${flag.updatedBy.name} ${ago(flag.updatedAt)}.` : ''}`}
        />
      ))}
    </section>
  );
}

/** What can be measured from here: this server, its database, background events and the deploys on GitHub. */
export default function Engineering({ me }) {
  const { data, error } = useApi('/hq/v1/engineering');
  if (error) return <EmptyState icon={Server} title="Can't reach the health checks" text={error.message} />;
  if (!data) return <ListSkeleton count={3} />;
  const { api: server, database, events, github, errorTracking } = data;
  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['API up for', `${Math.floor(server.uptimeSeconds / 3600)} h ${Math.floor((server.uptimeSeconds % 3600) / 60)} min`],
          ['Memory', `${server.memoryMb} MB`],
          ['Database', `${database.state} · ${database.pingMs} ms`],
          ['Events', `${events.done ?? 0} done · ${events.pending ?? 0} waiting · ${events.failed ?? 0} failed`],
        ].map(([label, value]) => (
          <li key={label} className="card p-4">
            <p className="text-sm text-muted">{label}</p>
            <p className="mt-1 font-medium">{value}</p>
          </li>
        ))}
      </ul>
      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">Deploys on main</h2>
        {github.unavailable ? (
          <Unavailable reason={github.unavailable} />
        ) : (
          <>
            <p className="text-sm text-muted">Checks on the latest: {github.checks.map((check) => `${check.name} ${check.conclusion ?? check.status}`).join(' · ') || 'none'}</p>
            <ul className="space-y-1 text-sm">
              {github.deploys.map((deploy) => (
                <li key={deploy.sha} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">
                    <code>{deploy.sha}</code> {deploy.message}
                  </span>
                  <span className="shrink-0 text-muted">{ago(deploy.at)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <section className="card space-y-1 p-4">
        <h2 className="font-semibold">Errors</h2>
        <Unavailable reason={errorTracking.unavailable} />
      </section>
      <Flags canChange={me.permissions.includes('flags:manage')} />
    </div>
  );
}
