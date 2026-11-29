import { useState } from 'react';
import { Plus, UsersRound } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import CommunityCard from '../components/communities/CommunityCard';
import CommunityForm from '../components/communities/CommunityForm';
import Button from '../components/ui/Button';
import Chips from '../components/ui/Chips';
import EmptyState from '../components/ui/EmptyState';
import LoadMore from '../components/ui/LoadMore';
import PageHeader from '../components/ui/PageHeader';
import SearchInput from '../components/ui/SearchInput';
import Sheet from '../components/ui/Sheet';
import { ListSkeleton } from '../components/ui/Skeleton';
import Tabs from '../components/ui/Tabs';
import { useDebounce } from '../hooks/useDebounce';
import { usePaged } from '../hooks/usePaged';
import { COMMUNITY_TOPICS } from '../lib/constants';

const TABS = [
  { value: 'discover', label: 'Discover' },
  { value: 'joined', label: 'Joined' },
];

export default function Communities() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'joined' ? 'joined' : 'discover';
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('');
  const [creating, setCreating] = useState(false);
  const list = usePaged('/communities', { q: useDebounce(query), topic, mine: tab === 'joined' });

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Communities"
        subtitle="Topic groups anyone can read and members post in"
        action={
          <Button icon={Plus} onClick={() => setCreating(true)}>
            Create
          </Button>
        }
      />
      <Tabs tabs={TABS} value={tab} onChange={(value) => setParams({ tab: value }, { replace: true })} className="mb-4" />
      <SearchInput value={query} onChange={setQuery} placeholder="Search communities" className="mb-3 md:max-w-md" />
      <Chips options={COMMUNITY_TOPICS} value={topic} onChange={setTopic} allLabel="All topics" />
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {list.items.map((community) => (
          <CommunityCard key={community._id} community={community} />
        ))}
      </div>
      {list.loading && <ListSkeleton count={2} lines={0} />}
      {list.error && <EmptyState icon={UsersRound} title="Can't show communities" text={list.error.message} />}
      {!list.loading && !list.error && !list.items.length && (
        <EmptyState
          icon={UsersRound}
          title={tab === 'joined' ? "You haven't joined a community yet" : 'No communities found'}
          text={tab === 'joined' ? 'Join one from Discover, and its posts reach your My network feed.' : 'Start one for the topic you care about.'}
        />
      )}
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
      <Sheet open={creating} onClose={() => setCreating(false)} title="Create a community">
        <CommunityForm onSaved={(community) => navigate(`/c/${community.slug}`)} />
      </Sheet>
    </div>
  );
}
