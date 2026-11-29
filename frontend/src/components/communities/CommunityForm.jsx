import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import api from '../../lib/api';
import { COMMUNITY_TOPICS } from '../../lib/constants';
import Button, { IconButton } from '../ui/Button';
import Field from '../ui/Field';

const MAX_RULES = 10;

/** Creates a community, or edits one: its owner changes everything, moderators the description and rules. */
export default function CommunityForm({ community, isOwner = true, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: community?.name ?? '', topic: community?.topic ?? COMMUNITY_TOPICS[0], about: community?.about ?? '' });
  const [rules, setRules] = useState(community?.rules ?? []);
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const setRule = (index, key) => (event) => setRules((list) => list.map((rule, at) => (at === index ? { ...rule, [key]: event.target.value } : rule)));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    const body = { ...(isOwner ? form : { about: form.about }), rules: rules.filter((rule) => rule.title.trim()) };
    const saved = await toast.run(() => (community ? api.patch(`/communities/${community._id}`, body) : api.post('/communities', body)), community ? 'Community updated' : 'Community created');
    setBusy(false);
    if (saved) onSaved(saved);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Name">
        <input value={form.name} onChange={set('name')} required minLength={3} maxLength={60} disabled={!isOwner} className="input" placeholder="Brutalism lovers" />
      </Field>
      <Field label="Topic">
        <select value={form.topic} onChange={set('topic')} disabled={!isOwner} className="input">
          {COMMUNITY_TOPICS.map((topic) => (
            <option key={topic}>{topic}</option>
          ))}
        </select>
      </Field>
      <Field label="About">
        <textarea value={form.about} onChange={set('about')} rows={3} maxLength={2000} className="input resize-none" placeholder="What the community is for" />
      </Field>
      <Field as="div" label="Rules" hint="Members see these on the About tab. Moderators can remove posts that break them.">
        <ol className="space-y-3">
          {rules.map((rule, index) => (
            <li key={index} className="flex gap-2">
              <div className="min-w-0 flex-1 space-y-2">
                <input value={rule.title} onChange={setRule(index, 'title')} maxLength={100} className="input" aria-label={`Rule ${index + 1}`} placeholder={`Rule ${index + 1}`} />
                <input value={rule.detail ?? ''} onChange={setRule(index, 'detail')} maxLength={500} className="input" aria-label={`Rule ${index + 1} details`} placeholder="Details (optional)" />
              </div>
              <IconButton icon={X} label={`Remove rule ${index + 1}`} onClick={() => setRules((list) => list.filter((_, at) => at !== index))} />
            </li>
          ))}
        </ol>
        {rules.length < MAX_RULES && (
          <Button variant="secondary" size="sm" icon={Plus} className="mt-3" onClick={() => setRules((list) => [...list, { title: '', detail: '' }])}>
            Add a rule
          </Button>
        )}
      </Field>
      <Button type="submit" loading={busy} className="w-full">
        {community ? 'Save changes' : 'Create community'}
      </Button>
    </form>
  );
}
