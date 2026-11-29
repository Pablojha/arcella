import { Gauge } from 'lucide-react';
import { useApi } from '../../hooks/useApi';
import { formatDate } from '../../lib/format';
import EmptyState from '../ui/EmptyState';
import { ListSkeleton } from '../ui/Skeleton';

/** Figures as cards, each with how it's counted, or why it isn't available yet. Never a made-up number. */
export function Metrics({ metrics }) {
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {metrics.map((metric) => (
        <li key={metric.key} className="card p-4">
          <p className="text-sm text-muted">{metric.label}</p>
          <p className={`mt-1 font-display text-3xl font-bold tabular-nums ${metric.urgent && metric.value > 0 ? 'text-accent' : ''}`}>{metric.unavailable ? '—' : `${metric.value.toLocaleString('en-IN')}${metric.unit ?? ''}`}</p>
          <p className="mt-1 text-xs text-muted">{metric.unavailable ?? metric.window}</p>
          <details className="mt-2 text-xs text-muted">
            <summary className="cursor-pointer">How it's counted</summary>
            <p className="mt-1">
              {metric.formula}. Source: <code>{metric.source}</code>.
            </p>
          </details>
        </li>
      ))}
    </ul>
  );
}

/** The command centre: company-wide figures counted live from the database. */
export default function Overview() {
  const { data, error } = useApi('/hq/v1/overview');
  if (error) return <EmptyState icon={Gauge} title="Can't show the figures" text={error.message} />;
  if (!data) return <ListSkeleton count={3} />;
  const groups = [...new Set(data.metrics.map((metric) => metric.group))];
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">Counted live from Arcella's database. Activity has been counted since {data.countingSince ? formatDate(data.countingSince) : 'today'}. Each department's own figures are on its page.</p>
      {groups.map((group) => (
        <section key={group} aria-label={group}>
          <h2 className="mb-3 font-display text-lg font-semibold">{group}</h2>
          <Metrics metrics={data.metrics.filter((metric) => metric.group === group)} />
        </section>
      ))}
    </div>
  );
}
