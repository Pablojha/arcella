import { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { useApi } from '../../hooks/useApi';
import api from '../../lib/api';
import Button from '../ui/Button';
import Sheet from '../ui/Sheet';

/** Puts a post in (or takes it out of) the member's collections, which only they see. */
export default function CollectionSheet({ post, open, onClose }) {
  const toast = useToast();
  const { data, setData } = useApi(open ? '/collections' : null);
  const [name, setName] = useState('');
  const replace = (saved) => setData((current) => ({ items: current.items.map((item) => (item._id === saved._id ? saved : item)) }));
  const toggle = async (collection) => {
    const result = await toast.run(() => api.put(`/collections/${collection._id}/posts/${post._id}`));
    if (!result) return;
    replace(result.collection);
    toast.success(result.inCollection ? `Saved to ${collection.name}` : `Taken out of ${collection.name}`);
  };
  const create = async (event) => {
    event.preventDefault();
    const created = await toast.run(() => api.post('/collections', { name }), 'Collection created');
    if (!created) return;
    setData((current) => ({ items: [...(current?.items ?? []), created] }));
    setName('');
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add to a collection">
      <ul className="mb-4 space-y-2">
        {data?.items.map((collection) => (
          <li key={collection._id}>
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" checked={collection.posts.includes(post._id)} onChange={() => toggle(collection)} />
              {collection.name}
            </label>
          </li>
        ))}
        {data && !data.items.length && <li className="text-sm text-muted">No collections yet. Start one below.</li>}
      </ul>
      <form onSubmit={create} className="flex gap-2">
        <input value={name} onChange={(event) => setName(event.target.value)} required maxLength={40} aria-label="New collection" placeholder="New collection, e.g. Sections" className="input min-w-0 flex-1" />
        <Button type="submit" variant="secondary">
          Create
        </Button>
      </form>
    </Sheet>
  );
}
