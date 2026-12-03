import { useState } from 'react';
import { Check, Flag, Newspaper, Pencil, Plus, Shield, ShieldMinus, Trash, UserCheck, UserMinus, UserPlus, UsersRound } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import CommunityForm from '../components/communities/CommunityForm';
import CreatePost from '../components/feed/CreatePost';
import PostCard from '../components/feed/PostCard';
import ReportSheet from '../components/ReportSheet';
import Button from '../components/ui/Button';
import Chips from '../components/ui/Chips';
import EmptyState from '../components/ui/EmptyState';
import FirmLogo from '../components/ui/FirmLogo';
import LoadMore from '../components/ui/LoadMore';
import MoreMenu from '../components/ui/MoreMenu';
import Sheet from '../components/ui/Sheet';
import { Skeleton } from '../components/ui/Skeleton';
import Tabs from '../components/ui/Tabs';
import UserChip from '../components/ui/UserChip';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useApi } from '../hooks/useApi';
import { usePaged } from '../hooks/usePaged';
import api from '../lib/api';
import { plural } from '../lib/format';

const ROLE_LABELS = { owner: 'Owner', moderator: 'Moderator', member: 'Member', banned: 'Removed' };

function CommunityPosts({ community }) {
  const posts = usePaged('/posts', { community: community._id });
  const [composing, setComposing] = useState(false);
  return (
    <div className="space-y-4">
      {community.joined && (
        <Button icon={Plus} variant="secondary" onClick={() => setComposing(true)}>
          Post in {community.name}
        </Button>
      )}
      {posts.items.map((post) => (
        <PostCard key={post._id} post={post} canModerate={community.moderates} onDeleted={(id) => posts.setItems((items) => items.filter((item) => item._id !== id))} />
      ))}
      {!posts.loading && !posts.items.length && <EmptyState icon={Newspaper} title="No posts yet" text={community.joined ? 'Start the conversation.' : 'Join to post here.'} />}
      <LoadMore hasMore={posts.hasMore} loading={posts.loading} onLoad={posts.loadMore} />
      {community.joined && <CreatePost open={composing} onClose={() => setComposing(false)} community={community} onCreated={(post) => posts.setItems((items) => [post, ...items])} />}
    </div>
  );
}

function About({ community }) {
  const { stats } = community;
  const tiles = stats && [
    ['Members', stats.members],
    ['Posts', stats.posts],
    ['Posts this week', stats.postsThisWeek],
    ['Posting this week', stats.postersThisWeek],
    ['Removed members', stats.banned],
  ];
  return (
    <div className="space-y-4">
      {tiles && (
        <div className="card p-4">
          <h2 className="mb-3 text-sm font-semibold text-muted">Insights · only moderators see this</h2>
          <dl className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {tiles.map(([label, value]) => (
              <div key={label}>
                <dd className="font-display text-2xl font-bold tabular-nums">{value}</dd>
                <dt className="text-xs text-muted">{label}</dt>
              </div>
            ))}
          </dl>
        </div>
      )}
      <div className="card p-5">
        <p className="whitespace-pre-line wrap-anywhere leading-relaxed">{community.about || 'No description yet.'}</p>
      </div>
      <section className="card p-5">
        <h2 className="mb-3 font-semibold">Rules</h2>
        {community.rules.length ? (
          <ol className="list-decimal space-y-2 pl-5">
            {community.rules.map((rule) => (
              <li key={rule.title}>
                <p className="font-medium">{rule.title}</p>
                {rule.detail && <p className="text-sm text-muted">{rule.detail}</p>}
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted">No rules yet. Arcella's Community Guidelines apply everywhere.</p>
        )}
      </section>
      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Run by</h2>
        <UserChip user={community.owner} sub="Owner" />
        {community.moderators.map((moderator) => (
          <UserChip key={moderator._id} user={moderator} sub="Moderator" />
        ))}
      </section>
    </div>
  );
}

/** Members with their role. Moderators remove members and let them back in; the owner chooses moderators. */
function Members({ community, onChange }) {
  const toast = useToast();
  const [banned, setBanned] = useState('');
  const list = usePaged(`/communities/${community._id}/members`, { banned: Boolean(banned) });
  const drop = (person) => list.setItems((items) => items.filter((item) => item._id !== person._id));
  const act = (method, path, person, message, update) =>
    toast.run(async () => {
      const result = await api[method](`/communities/${community._id}/${path}/${person._id}`);
      update(result);
      onChange();
    }, message);

  const actions = (person) =>
    [
      community.isOwner && person.role === 'member' && { label: 'Make moderator', icon: Shield, onClick: () => act('put', 'moderators', person, `${person.name} is now a moderator`, () => list.setItems((items) => items.map((item) => (item._id === person._id ? { ...item, role: 'moderator' } : item)))) },
      community.isOwner && person.role === 'moderator' && { label: 'Remove as moderator', icon: ShieldMinus, onClick: () => act('delete', 'moderators', person, `${person.name} is no longer a moderator`, () => list.setItems((items) => items.map((item) => (item._id === person._id ? { ...item, role: 'member' } : item)))) },
      community.moderates && (person.role === 'member' || (community.isOwner && person.role === 'moderator')) && { label: 'Remove from community', icon: UserMinus, danger: true, onClick: () => window.confirm(`Remove ${person.name}? They won't be able to rejoin, post or comment here.`) && act('put', 'bans', person, `${person.name} was removed`, () => drop(person)) },
      person.role === 'banned' && { label: 'Let back in', icon: UserCheck, onClick: () => act('delete', 'bans', person, `${person.name} can join again`, () => drop(person)) },
    ].filter(Boolean);

  return (
    <div className="space-y-3">
      {community.moderates && <Chips options={[{ value: 'banned', label: 'Removed' }]} value={banned} onChange={setBanned} allLabel="Members" bleed={false} />}
      <ul className="card divide-y divide-line">
        {list.items.map((person) => (
          <li key={person._id} className="flex items-center justify-between gap-3 p-3">
            <UserChip user={person} sub={ROLE_LABELS[person.role]} />
            {actions(person).length > 0 && <MoreMenu label={`Options for ${person.name}`} items={actions(person)} />}
          </li>
        ))}
        {!list.loading && !list.items.length && <li className="p-4 text-sm text-muted">{banned ? 'Nobody has been removed.' : 'No members yet.'}</li>}
      </ul>
      <LoadMore hasMore={list.hasMore} loading={list.loading} onLoad={list.loadMore} />
    </div>
  );
}

export default function CommunityDetail() {
  const { slug } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data: community, setData, loading, error, reload } = useApi(`/communities/${slug}`);
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(null);
  const tab = params.get('tab') || 'posts';

  if (loading) return <Skeleton className="h-56 w-full rounded-3xl" />;
  if (error) return <EmptyState icon={UsersRound} title="Community not found" text={error.message} />;

  const toggleJoin = () =>
    toast.run(async () => {
      const result = await api.post(`/communities/${community._id}/join`);
      setData((current) => ({ ...current, ...result }));
    }, community.joined ? `You left ${community.name}` : `You joined ${community.name}`);

  const remove = async () => {
    if (!window.confirm(`Delete ${community.name} and every post in it? This can't be undone.`)) return;
    if (await toast.run(() => api.delete(`/communities/${community._id}`), 'Community deleted')) navigate('/communities');
  };

  const tabs = [
    { value: 'posts', label: 'Posts' },
    { value: 'about', label: 'About' },
    { value: 'members', label: `Members · ${community.membersCount}` },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <section className="card flex flex-wrap items-center gap-4 p-4 md:p-6">
        <FirmLogo name={community.name} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-2xl font-bold tracking-tight md:text-3xl">{community.name}</h1>
          <p className="text-sm text-muted">
            {community.topic} · {plural(community.membersCount, 'member')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {community.moderates && (
            <Button variant="secondary" icon={Pencil} onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          {!community.isOwner &&
            (community.banned ? (
              <p className="text-sm text-muted">Moderators removed you from this community</p>
            ) : (
              <Button variant={community.joined ? 'secondary' : 'primary'} icon={community.joined ? Check : UserPlus} onClick={toggleJoin}>
                {community.joined ? 'Joined' : 'Join'}
              </Button>
            ))}
          <MoreMenu
            label="Community options"
            items={[
              !community.isOwner && { label: 'Report community', icon: Flag, onClick: () => setReporting({ type: 'community', id: community._id, label: 'community' }) },
              (community.isOwner || user.isAdmin) && { label: 'Delete community', icon: Trash, danger: true, onClick: remove },
            ]}
          />
        </div>
      </section>

      <Tabs tabs={tabs} value={tab} onChange={(value) => setParams({ tab: value }, { replace: true })} />
      {tab === 'posts' && <CommunityPosts community={community} />}
      {tab === 'about' && <About community={community} />}
      {tab === 'members' && <Members community={community} onChange={reload} />}

      <Sheet open={editing} onClose={() => setEditing(false)} title="Edit community">
        <CommunityForm
          community={community}
          isOwner={community.isOwner || user.isAdmin}
          onSaved={(saved) => {
            setEditing(false);
            setData((current) => ({ ...current, name: saved.name, topic: saved.topic, about: saved.about, rules: saved.rules }));
          }}
        />
      </Sheet>
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </div>
  );
}
