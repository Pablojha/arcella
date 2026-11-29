import { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { usePaged } from '../../hooks/usePaged';
import api from '../../lib/api';
import { ago, formatDate } from '../../lib/format';
import Button from '../ui/Button';
import Chips from '../ui/Chips';
import LoadMore from '../ui/LoadMore';

const STATUSES = [
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'expired', label: 'Expired' },
];

/** High-risk changes waiting for a second person, and the viewer's own requests. Nobody decides their own. */
export default function Approvals() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const list = usePaged('/hq/v1/approvals', { status: status || 'pending' });
  const decide = async (item, approve) => {
    const reason = window.prompt(approve ? 'Anything to note? (optional)' : 'Why not? (optional)') ?? undefined;
    if (await toast.run(() => api.post(`/hq/v1/approvals/${item._id}/decision`, { approve, reason: reason || undefined }), approve ? 'Approved and applied' : 'Rejected')) list.reload();
  };

  return (
    <div className="space-y-4">
      <Chips options={STATUSES} value={status} onChange={setStatus} allLabel="Waiting" bleed={false} />
      <ul className="card divide-y divide-line">
        {list.items.map((item) => (
          <li key={item._id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="font-medium">{item.summary}</p>
              <p className="text-xs text-muted">
                Asked by {item.requestedBy?.name} {ago(item.createdAt)}
                {item.status === 'pending' ? ` · expires ${formatDate(item.expiresAt)}` : ` · ${item.status}${item.decidedBy ? ` by ${item.decidedBy.name}` : ''}`}
                {item.sole && ' · nobody else could approve yet'}
                {item.reason && ` · “${item.reason}”`}
              </p>
            </div>
            {item.canDecide && (
              <div className="flex gap-2">
                <Button size="sm" onClick={() => decide(item, true)}>
                  Approve
                </Button>
                <Button size="sm" variant="secondary" onClick={() => decide(item, false)}>
                  Reject
                </Button>
              </div>
            )}
          </li>
        ))}
        {!list.loading && !list.items.length && <li className="p-4 text-sm text-muted">{status ? 'Nothing here.' : 'Nothing is waiting for approval.'}</li>}
      </ul>
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
    </div>
  );
}
