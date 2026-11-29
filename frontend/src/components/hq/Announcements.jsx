import { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { usePaged } from '../../hooks/usePaged';
import api from '../../lib/api';
import { formatDate } from '../../lib/format';
import Button from '../ui/Button';
import Field from '../ui/Field';
import LoadMore from '../ui/LoadMore';

const inAWeek = () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** Messages to every member: a banner on Home until the end date, and a notification each. */
export default function Announcements() {
  const toast = useToast();
  const list = usePaged('/hq/v1/announcements');
  const [form, setForm] = useState({ title: '', body: '', link: '', until: inAWeek() });
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const send = async (event) => {
    event.preventDefault();
    if (!window.confirm('Send this to every member? Each one gets a notification.')) return;
    const body = { ...form, body: form.body || undefined, link: form.link || undefined, until: new Date(`${form.until}T23:59:59`).toISOString() };
    if (await toast.run(() => api.post('/hq/v1/announcements', body), 'Announcement sent')) {
      setForm({ title: '', body: '', link: '', until: inAWeek() });
      list.reload();
    }
  };
  const end = async (item) => (await toast.run(() => api.post(`/hq/v1/announcements/${item._id}/end`), 'Announcement ended')) && list.reload();

  return (
    <div className="space-y-4">
      <form onSubmit={send} className="card space-y-3 p-4">
        <Field label="Headline">
          <input value={form.title} onChange={set('title')} required minLength={3} maxLength={120} className="input" />
        </Field>
        <Field label="Details (optional)">
          <textarea value={form.body} onChange={set('body')} maxLength={600} rows={2} className="input resize-none" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Link inside Arcella (optional)" hint="For example /communities">
            <input value={form.link} onChange={set('link')} maxLength={200} pattern="/.*" className="input" />
          </Field>
          <Field label="Show until">
            <input type="date" value={form.until} onChange={set('until')} required className="input" />
          </Field>
        </div>
        <Button type="submit">Send to every member</Button>
      </form>
      <ul className="card divide-y divide-line">
        {list.items.map((item) => (
          <li key={item._id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <div className="min-w-0">
              <p className="font-medium">{item.title}</p>
              <p className="text-xs text-muted">
                By {item.author?.name} · {new Date(item.until) > new Date() ? `showing until ${formatDate(item.until)}` : `ended ${formatDate(item.until)}`}
              </p>
            </div>
            {new Date(item.until) > new Date() && (
              <Button size="sm" variant="secondary" onClick={() => end(item)}>
                End now
              </Button>
            )}
          </li>
        ))}
        {!list.loading && !list.items.length && <li className="p-4 text-sm text-muted">No announcements yet.</li>}
      </ul>
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
    </div>
  );
}
