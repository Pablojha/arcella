import { useState } from 'react';
import { Bookmark, Trash } from 'lucide-react';
import PostCard from '../components/feed/PostCard';
import Button from '../components/ui/Button';
import Chips from '../components/ui/Chips';
import EmptyState from '../components/ui/EmptyState';
import LoadMore from '../components/ui/LoadMore';
import PageHeader from '../components/ui/PageHeader';
import PullToRefresh from '../components/ui/PullToRefresh';
import Reveal from '../components/ui/Reveal';
import { PostSkeleton } from '../components/ui/Skeleton';
import { useToast } from '../context/ToastContext';
import { useApi } from '../hooks/useApi';
import { usePaged } from '../hooks/usePaged';
import { useTitle } from '../hooks/useTitle';
import api from '../lib/api';

/** Everything the member saved, or one of their collections (made from a post's ⋯ menu). */
export default function Saved() {
  const toast = useToast();
  const [collection, setCollection] = useState('');
  const { data: collections, reload } = useApi('/collections');
  const saved = usePaged('/posts', collection ? { collection } : { saved: 1 });
  const hide = (id) => saved.setItems((items) => items.filter((item) => item._id !== id));
  const current = collections?.items.find((item) => item._id === collection);
  useTitle('Saved');
  const remove = async () => {
    if (!window.confirm(`Delete the collection ${current.name}? The posts stay saved.`)) return;
    if (await toast.run(() => api.delete(`/collections/${collection}`), 'Collection deleted')) {
      setCollection('');
      reload();
    }
  };

  return (
    <PullToRefresh onRefresh={saved.reload}>
      <div className="mx-auto max-w-2xl space-y-4">
        <PageHeader title="Saved" subtitle="Only you can see what you save" />
        {collections?.items.length > 0 && <Chips options={collections.items.map((item) => ({ value: item._id, label: item.name }))} value={collection} onChange={setCollection} allLabel="All saved" />}
        {current && (
          <Button size="sm" variant="secondary" icon={Trash} onClick={remove}>
            Delete this collection
          </Button>
        )}
        {saved.items.map((post, index) => (
          <Reveal key={post._id} index={index}>
            <PostCard post={post} onDeleted={hide} onAuthorBlocked={(authorId) => saved.setItems((items) => items.filter((item) => item.author?._id !== authorId))} />
          </Reveal>
        ))}
        {saved.loading && !saved.items.length && <PostSkeleton />}
        {!saved.loading && !saved.items.length && <EmptyState icon={Bookmark} title={current ? 'This collection is empty' : 'Nothing saved yet'} text={current ? 'Add posts from their ⋯ menu.' : 'Tap the bookmark on any post to keep it here.'} />}
        <LoadMore hasMore={saved.hasMore} loading={saved.loading} onLoad={saved.loadMore} />
      </div>
    </PullToRefresh>
  );
}
