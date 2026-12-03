import { useState } from 'react';
import { Quote } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import api from '../../lib/api';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Field from '../ui/Field';
import UserChip from '../ui/UserChip';

const STATUS = { pending: 'Waiting for you', hidden: 'Hidden from your profile' };

/** Recommendations from connections. They show once the profile's owner approves them; the author can take theirs back. */
export default function Recommendations({ person, own, connected }) {
  const { user: me } = useAuth();
  const toast = useToast();
  const { data, reload } = useApi(`/users/${person._id}/recommendations`);
  const [form, setForm] = useState({ relationship: '', text: '' });
  const act = (request, message) =>
    toast.run(async () => {
      await request();
      reload();
      return true;
    }, message);
  const send = async (event) => {
    event.preventDefault();
    if (await act(() => api.post(`/users/${person._id}/recommendations`, form), `Sent to ${person.name.split(' ')[0]} to approve`)) setForm({ relationship: '', text: '' });
  };

  return (
    <div className="space-y-4">
      {data?.items.map((item) => (
        <article key={item._id} className="card space-y-2 p-4">
          <UserChip user={item.author} sub={item.relationship} />
          <p className="whitespace-pre-line wrap-anywhere">{item.text}</p>
          {own && (
            <div className="flex flex-wrap items-center gap-2">
              {STATUS[item.status] && <span className="text-xs text-muted">{STATUS[item.status]}</span>}
              {item.status !== 'shown' && (
                <Button size="sm" onClick={() => act(() => api.patch(`/recommendations/${item._id}`, { status: 'shown' }), 'Shown on your profile')}>
                  Show on my profile
                </Button>
              )}
              {item.status !== 'hidden' && (
                <Button size="sm" variant="secondary" onClick={() => act(() => api.patch(`/recommendations/${item._id}`, { status: 'hidden' }), 'Hidden')}>
                  Hide
                </Button>
              )}
            </div>
          )}
          {item.author._id === me._id && (
            <Button size="sm" variant="secondary" onClick={() => act(() => api.delete(`/recommendations/${item._id}`), 'Recommendation deleted')}>
              Delete mine
            </Button>
          )}
        </article>
      ))}
      {data && !data.items.length && <EmptyState icon={Quote} title="No recommendations yet" text={own ? 'Connections can write one for you; it shows once you approve it.' : undefined} />}
      {connected && (
        <form onSubmit={send} className="card space-y-3 p-4">
          <h2 className="font-semibold">Recommend {person.name.split(' ')[0]}</h2>
          <Field label="How you know them">
            <input value={form.relationship} onChange={(event) => setForm((current) => ({ ...current, relationship: event.target.value }))} required minLength={2} maxLength={80} className="input" placeholder="Studio partner, 2025" />
          </Field>
          <Field label="Your recommendation">
            <textarea value={form.text} onChange={(event) => setForm((current) => ({ ...current, text: event.target.value }))} required minLength={20} maxLength={2000} rows={4} className="input resize-none" />
          </Field>
          <Button type="submit">Send for approval</Button>
        </form>
      )}
    </div>
  );
}
