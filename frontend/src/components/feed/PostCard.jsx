import { useState } from 'react';
import { Ban, Flag, FolderPlus, Lock, Pencil, Repeat2, Trash, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useBlock } from '../../hooks/useBlock';
import { usePostActions } from '../../hooks/usePostActions';
import api from '../../lib/api';
import { formatDate, longAgo, plural } from '../../lib/format';
import ReportSheet from '../ReportSheet';
import Button from '../ui/Button';
import MoreMenu from '../ui/MoreMenu';
import RichText from '../ui/RichText';
import Sheet from '../ui/Sheet';
import FirmLogo from '../ui/FirmLogo';
import UserChip from '../ui/UserChip';
import CollectionSheet from './CollectionSheet';
import CommentsSheet from './CommentsSheet';
import MediaCarousel from './MediaCarousel';
import PostActions from './PostActions';
import QuotedPost from './QuotedPost';
import ReelVideo from './ReelVideo';

// A caption under photos shows two lines before "… more"; a post that is only text shows more of itself.
const CAPTION = { lines: 2, chars: 125 };
const BODY = { lines: 6, chars: 320 };

/** The start of a long text (its first lines, up to a length), or null when it is short enough to show whole. */
function shorten(text, { lines, chars }) {
  const start = text.split('\n').slice(0, lines).join('\n').slice(0, chars);
  return start.length < text.length ? start.trimEnd() : null;
}

/** Text cut short with "… more", which reveals the rest. `children` lead the text (the author's name on captions). */
function MoreText({ text, mentions, limit, className, children }) {
  const [expanded, setExpanded] = useState(false);
  const short = expanded ? null : shorten(text, limit);
  return (
    <p className={`whitespace-pre-line wrap-anywhere ${className}`}>
      {children}
      <RichText text={short ?? text} mentions={mentions} />
      {short && (
        <button type="button" onClick={() => setExpanded(true)} className="text-muted hover:text-ink">
          … more
        </button>
      )}
    </p>
  );
}

/** "Liked by Asha and 12 others": the person named is a connection when one liked it, else "you" or just a count. */
function LikedBy({ likedBy, like }) {
  if (!like.count) return null;
  const lead = likedBy ? (
    <Link to={`/u/${likedBy.username}`} className="font-semibold hover:underline">
      {likedBy.name}
    </Link>
  ) : (
    like.active && <span className="font-semibold">you</span>
  );
  if (!lead) return <p className="px-3 text-sm font-semibold">{plural(like.count, 'like')}</p>;
  return (
    <p className="px-3 text-sm">
      Liked by {lead}
      {like.count > 1 && (
        <>
          {' '}
          and <span className="font-semibold">{plural(like.count - 1, 'other')}</span>
        </>
      )}
    </p>
  );
}

/** A plain repost (no words of its own) shows the original under a "reposted" line, and every action acts on the original. */
export default function PostCard({ post, ...props }) {
  if (post.repostOf !== undefined && !post.text) return post.repostOf && <PostBody post={post.repostOf} repost={post} {...props} />;
  return <PostBody post={post} {...props} />;
}

/**
 * A post laid out like Instagram, with no card: author, full-width photos or reel, the action row, who liked it,
 * the caption, a link to the comments and the time. Text-only posts show their words where the photo would be.
 */
function PostBody({ post, repost, onDeleted, onAuthorBlocked, showComments = false, canModerate = false }) {
  const { user } = useAuth();
  const toast = useToast();
  const toggleBlock = useBlock();
  const actions = usePostActions(post);
  const [commentsOpen, setCommentsOpen] = useState(showComments);
  const [commentsCount, setCommentsCount] = useState(post.commentsCount);
  const [slide, setSlide] = useState(0);
  const [reporting, setReporting] = useState(null);
  const [collecting, setCollecting] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saved, setSaved] = useState(null);
  // The post as last saved here (an edit replaces its words, hashtags and mentions).
  const shown = saved ? { ...post, ...saved } : post;
  const { author } = post;
  const own = author?._id === user._id;
  const canDelete = own || user.isAdmin || canModerate;
  const hasMedia = post.images.length > 0 || Boolean(post.video);

  const likeByDoubleTap = () => {
    if (!actions.like.active) actions.toggleLike();
  };

  const blockAuthor = async () => {
    if (await toggleBlock(author)) onAuthorBlocked?.(author._id);
  };

  const remove = async () => {
    if (!window.confirm('Delete this post?')) return;
    await toast.run(async () => {
      await api.delete(`/posts/${post._id}`);
      toast.success('Post deleted');
      onDeleted?.(post._id);
      if (repost) onDeleted?.(repost._id);
    });
  };

  const saveEdit = async (event) => {
    event.preventDefault();
    await toast.run(async () => {
      const { text, mentions, editedAt } = await api.patch(`/posts/${post._id}`, { text: editing });
      setSaved({ text, mentions, editedAt });
      setEditing(null);
    }, 'Post updated');
  };

  return (
    <article className={`post-column pb-2 ${post.important ? 'bg-alert/[0.06] sm:overflow-hidden sm:rounded-2xl' : ''}`}>
      {post.important && (
        <p className="flex items-center gap-1.5 bg-alert px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-on-alert">
          <TriangleAlert size={14} /> Important
        </p>
      )}
      {repost && (
        <p className="flex items-center gap-1.5 px-3 pt-2 text-[13px] text-muted">
          <Repeat2 size={15} className="shrink-0" />
          <span className="truncate">
            <Link to={`/u/${repost.author?.username}`} className="font-medium text-ink hover:underline">
              {repost.author?.name}
            </Link>{' '}
            reposted
          </span>
        </p>
      )}
      {post.audience === 'connections' && (
        <p className="flex items-center gap-1 px-3 pt-2 text-[13px] text-muted">
          <Lock size={12} /> Connections only
        </p>
      )}
      {post.community && (
        <p className="truncate px-3 pt-2 text-[13px] text-muted">
          in{' '}
          <Link to={`/c/${post.community.slug}`} className="font-medium text-ink hover:underline">
            {post.community.name}
          </Link>
        </p>
      )}
      <header className="flex items-center justify-between gap-3 px-3 py-2.5">
        {post.firm ? (
          <Link to={`/firms/${post.firm.slug}`} className="flex min-w-0 items-center gap-2.5 hover:opacity-80">
            <FirmLogo logo={post.firm.logo} name={post.firm.name} size={36} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{post.firm.name}</span>
              <span className="block truncate text-xs text-muted">Posted by {author?.name ?? 'a team member'}</span>
            </span>
          </Link>
        ) : (
          <UserChip user={author} size={36} />
        )}
        <MoreMenu
          label="Post options"
          items={[
            own && { label: 'Edit post', icon: Pencil, onClick: () => setEditing(shown.text ?? '') },
            canDelete && { label: 'Delete post', icon: Trash, onClick: remove, danger: true },
            { label: 'Add to a collection', icon: FolderPlus, onClick: () => setCollecting(true) },
            !own && { label: 'Report post', icon: Flag, onClick: () => setReporting({ type: 'post', id: post._id, label: 'post' }) },
            !own && author && { label: `Block ${author.name.split(' ')[0]}`, icon: Ban, onClick: blockAuthor },
          ]}
        />
      </header>

      {post.images.length > 0 && <MediaCarousel images={post.images} aspect={post.aspect} onDoubleTap={likeByDoubleTap} onSlide={setSlide} />}
      {post.video && <ReelVideo post={post} onDoubleTap={likeByDoubleTap} />}
      {!hasMedia && shown.text && <MoreText text={shown.text} mentions={shown.mentions} limit={BODY} className="px-3 pb-1 text-[15px] leading-relaxed" />}
      {post.repostOf !== undefined && (
        <div className="px-3 pt-1">
          <QuotedPost post={post.repostOf} />
        </div>
      )}

      <PostActions
        post={post}
        actions={actions}
        slides={post.images.length > 1 ? { count: post.images.length, index: slide } : null}
        onComments={() => setCommentsOpen(true)}
        onUnreposted={() => repost?.author?._id === user._id && onDeleted?.(repost._id)}
      />
      <div className="space-y-1">
        <LikedBy likedBy={post.likedBy} like={actions.like} />
        {hasMedia && shown.text && (
          <MoreText text={shown.text} mentions={shown.mentions} limit={CAPTION} className="px-3 text-sm">
            <Link to={`/u/${author?.username}`} className="font-semibold hover:underline">
              {author?.name}
            </Link>{' '}
          </MoreText>
        )}
        {commentsCount > 0 && (
          <button type="button" onClick={() => setCommentsOpen(true)} className="block px-3 py-0.5 text-sm text-muted hover:text-ink">
            {commentsCount === 1 ? 'View 1 comment' : `View all ${commentsCount} comments`}
          </button>
        )}
        <time dateTime={post.createdAt} title={formatDate(post.createdAt)} className="block px-3 text-xs text-muted">
          {longAgo(post.createdAt)}
          {shown.editedAt && ' · edited'}
        </time>
      </div>

      <CommentsSheet
        post={post}
        open={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        canModerate={canModerate}
        onCount={(change) => setCommentsCount((count) => count + change)}
        onReport={setReporting}
      />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
      <CollectionSheet post={post} open={collecting} onClose={() => setCollecting(false)} />
      <Sheet open={editing !== null} onClose={() => setEditing(null)} title="Edit post">
        <form onSubmit={saveEdit} className="space-y-4">
          <textarea value={editing ?? ''} onChange={(event) => setEditing(event.target.value)} rows={6} maxLength={3000} aria-label="Post text" className="input resize-none" />
          <p className="text-xs text-muted">Use #hashtags to join a topic and @username to mention someone.</p>
          <Button type="submit" size="lg" className="w-full">
            Save
          </Button>
        </form>
      </Sheet>
    </article>
  );
}
