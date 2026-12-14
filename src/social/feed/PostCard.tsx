// One post in the feed: author and day, text, video, photo, plant chips, the attachment, then Like,
// Comment, Report (and Delete for the author).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Slot } from '../../app/slots';
import { getPlant } from '../../catalog/core';
import { useServices } from '../../data/core/services';
import { paths } from '../../data/core/paths';
import type { PhotoSquare, Post } from '../../domain/types';
import { recordTap } from '../../shop/referrals/taps';
import { Avatar, Badge, Button, Card, ConfirmDialog, PhotoViewer, SQUARE_CHANGED, WholePhoto, formatDay, usePhotoUrl, useToast } from '../../ui';
import { DELETE_POST_NEEDS_CONNECTION, PostDeleteNeedsConnection, readCounts, readLiked, reportPost, setLiked } from './actions';
import { CommentsSheet } from './CommentsSheet';
import { safeLink } from './docs';
import { ReportSheet } from './ReportForm';
import { demoPath } from './shared';
import { Video } from './Video';

export const HIDDEN_MARK = 'Hidden by the admin';

function PlantChips({ ids, demo }: { ids: string[]; demo: boolean }) {
  if (!ids.length) return null;
  return (
    <div className="feed-plants">
      {ids.map((id) => (
        <Link key={id} className="ui-chip feed-plant" to={demoPath(`/plants/${id}`, demo)} data-testid={`plant-${id}`}>
          {getPlant(id)?.english ?? id}
        </Link>
      ))}
    </div>
  );
}

/**
 * s52: a click counts as a referral tap only when it lands on the card's link or button, outside a card
 * that is still loading or says the listing is no longer available. Those open nothing, so they count nothing.
 */
export function opensListing(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest('[data-state="gone"], [aria-busy="true"]')) return false;
  return target.closest('a[href], button') !== null;
}

/** s52: only a picture stored inside the post is drawn; any other address would make readers' phones fetch it. */
export function isDataImage(v: unknown): v is string {
  return typeof v === 'string' && v.startsWith('data:image/');
}

function Attachment({ post }: { post: Post }) {
  const services = useServices();
  const a = post.attach;
  if (!a) return null;
  const tap = (target: 'listing' | 'link') => {
    void recordTap(services, { postId: post.id, author: post.by, target });
  };
  if (a.type === 'listing') {
    return (
      <div className="feed-attach" data-testid={`attach-${post.id}`} onClickCapture={(e) => opensListing(e.target) && tap('listing')}>
        <Slot name="listing.card" listingId={a.listingId} via={{ postId: post.id, by: post.by }} />
      </div>
    );
  }
  const link = safeLink(a.url);
  if (!link) return null;
  return (
    <div className="feed-attach" data-testid={`attach-${post.id}`}>
      <a className="ui-chip feed-link" href={link.url} target="_blank" rel="noopener noreferrer" onClick={() => tap('link')}>
        <span aria-hidden="true">↗</span> {link.host}
      </a>
    </div>
  );
}

/**
 * s62: the post's photo whole within a height limit; the full picture loads, the small one stands in
 * until it does. A tap opens it full screen; the author may change the square its small picture shows,
 * which saves a new `thumb` on the post (the rules let the author update it).
 */
function Photo({ post, mine }: { post: Post; mine: boolean }) {
  const { photos, store } = useServices();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [thumbNow, setThumbNow] = useState<string | null>(null);
  // The full photo loads once the post comes within about a screen of view (or the viewer opens), so
  // opening the feed on mobile data fetches the photos in sight, never a whole page of them.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const near = useNearScreen(box);
  const url = usePhotoUrl(photos, isDataImage(post.thumb) ? post.photoId : null, near || open);
  if (!isDataImage(post.thumb)) return null;
  const thumb = thumbNow ?? post.thumb;
  const changeSquare =
    mine && post.photoId && photos.rethumb
      ? async (square: PhotoSquare) => {
          const next = await photos.rethumb!(post.photoId!, square);
          await store.patch(paths.post(post.id), { thumb: next });
          setThumbNow(next);
          toast.show(SQUARE_CHANGED);
        }
      : undefined;
  return (
    <div className="feed-photo" ref={setBox}>
      <WholePhoto src={url} placeholder={thumb} alt="" onOpen={() => setOpen(true)} testId={`photo-${post.id}`} />
      <PhotoViewer open={open} src={post.photoId ? url : thumb} alt="Photo" onClose={() => setOpen(false)} onChangeSquare={changeSquare} />
    </div>
  );
}

/**
 * True once `el` has come within about a screen of the viewport, and true from then on. Where the
 * browser has no IntersectionObserver (tests, old browsers) it is true at once.
 */
function useNearScreen(el: Element | null): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { rootMargin: '600px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [el, near]);
  return near;
}

export function PostCard({ post, onDelete }: { post: Post; onDelete: (post: Post) => Promise<void> }) {
  const services = useServices();
  const { store, uid, demo } = services;
  const toast = useToast();
  const mine = !!uid && post.by === uid;
  const [counts, setCounts] = useState<{ likes: number; comments: number } | null>(null);
  const [liked, setLikedState] = useState<boolean | null>(null);
  const [liking, setLiking] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const refreshCounts = useCallback(() => {
    readCounts(store, post.id).then(setCounts, () => setCounts(null));
  }, [store, post.id]);

  useEffect(() => {
    let live = true;
    readCounts(store, post.id).then(
      (c) => live && setCounts(c),
      () => live && setCounts(null),
    );
    readLiked(store, post.id, uid).then(
      (l) => live && setLikedState(l),
      () => live && setLikedState(false),
    );
    return () => {
      live = false;
    };
  }, [store, post.id, uid]);

  async function toggleLike() {
    if (liking || liked === null || !uid) return;
    setLiking(true);
    try {
      setLikedState(await setLiked(services, post.id, !liked));
      refreshCounts();
    } catch {
      toast.show('That did not save. Try again in a moment.', { tone: 'error' });
      readLiked(store, post.id, uid).then(setLikedState, () => {});
    } finally {
      setLiking(false);
    }
  }

  async function confirmDelete() {
    setConfirming(false);
    setDeleting(true);
    try {
      await onDelete(post);
    } catch (e) {
      toast.show(e instanceof PostDeleteNeedsConnection ? DELETE_POST_NEEDS_CONNECTION : 'That did not delete. Try again in a moment.', { tone: 'error' });
      setDeleting(false);
    }
  }

  return (
    <Card className={post.hidden ? 'feed-post feed-post--hidden' : 'feed-post'} data-testid={`post-${post.id}`}>
      <div className="feed-post__head">
        <Avatar name={post.byName || 'A member'} size={36} />
        <p className="feed-post__who">
          <span className="feed-post__name">{post.byName || 'A member'}</span>
          <span className="feed-post__day">{formatDay(post.createdAt)}</span>
        </p>
        {post.hidden && mine ? <Badge tone="pink">{HIDDEN_MARK}</Badge> : null}
      </div>
      {post.text ? <p className="feed-post__text">{post.text}</p> : null}
      <Video postId={post.id} video={post.video} />
      <Photo post={post} mine={mine} />
      <PlantChips ids={post.plantIds ?? []} demo={demo} />
      <Attachment post={post} />
      <div className="feed-post__acts">
        <Button
          variant="outline"
          onClick={() => void toggleLike()}
          disabled={liked === null || liking || !uid}
          aria-pressed={liked === true}
          className={liked ? 'feed-like feed-like--on' : 'feed-like'}
          data-testid={`act-like-${post.id}`}
        >
          {liked ? '♥' : '♡'} <span data-testid={`likes-${post.id}`}>{counts ? counts.likes : '·'}</span>
          <span className="feed-sr">{liked ? ' Liked' : ' Like'}</span>
        </Button>
        <Button variant="outline" onClick={() => setCommentsOpen(true)} data-testid={`act-comments-${post.id}`}>
          Comments <span data-testid={`comments-count-${post.id}`}>{counts ? counts.comments : '·'}</span>
        </Button>
        {!mine && uid ? (
          <Button variant="plain" onClick={() => setReporting(true)} data-testid={`act-report-post-${post.id}`}>
            Report
          </Button>
        ) : null}
        {mine ? (
          <Button variant="plain" busy={deleting} onClick={() => setConfirming(true)} data-testid={`act-delete-post-${post.id}`}>
            Delete
          </Button>
        ) : null}
      </div>
      <CommentsSheet post={post} open={commentsOpen} onClose={() => setCommentsOpen(false)} onChanged={refreshCounts} />
      <ReportSheet open={reporting} onClose={() => setReporting(false)} title="Report this post" send={(reason) => reportPost(services, post.id, reason)} />
      <ConfirmDialog
        open={confirming}
        title="Delete this post?"
        body="Its comments and likes go with it."
        confirmLabel="Delete"
        danger
        onConfirm={() => void confirmDelete()}
        onCancel={() => setConfirming(false)}
      />
    </Card>
  );
}
