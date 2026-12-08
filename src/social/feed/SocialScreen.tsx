// Social at /social: a New post button, then members' posts, newest first, ten to a page.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { LIMITS } from '../../config/app';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { Post } from '../../domain/types';
import { Button, EmptyState, HeaderBand, Screen, Spinner, savedText, useToast } from '../../ui';
import { deletePost, feedQuery, loadMorePosts, minePostsQuery } from './actions';
import { mergePosts } from './docs';
import { PostCard } from './PostCard';
import { demoPath } from './shared';
import './feed.css';

export function SocialScreen() {
  const services = useServices();
  const { store, uid, demo } = services;
  const toast = useToast();
  // Built inside the component: app/routes -> social/feed -> actions -> analytics/core -> app/routes is a cycle,
  // so a module-level call can run before actions.ts has finished loading.
  const firstPage = useMemo(() => feedQuery(), []);
  const first = useCol<Post>(paths.posts, firstPage);
  const mineQuery = useMemo(() => (uid ? minePostsQuery(uid) : undefined), [uid]);
  const mine = useCol<Post>(uid ? paths.posts : null, mineQuery);
  const [more, setMore] = useState<Post[]>([]);
  const [ended, setEnded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [gone, setGone] = useState<Set<string>>(() => new Set());
  // s52: every read of the later pages takes a number; an answer whose number is no longer the latest is dropped.
  const seq = useRef(0);
  const [syncing, setSyncing] = useState(false);
  const moreRef = useRef(more);
  const loadingRef = useRef(false);
  useEffect(() => {
    moreRef.current = more;
  }, [more]);

  // s52: the first page is live and holds ten posts. When it changes after More posts (a new post pushed one
  // down, or the admin hid one), the later pages are read again from the first page's new last post, with
  // room for one more page, so a post at the seam moves down a place and stays on screen. A More
  // in flight is dropped: the re-read covers its page.
  const firstKey = first.rows.map((p) => p.id).join(',');
  const seenKey = useRef<string | null>(null);
  useEffect(() => {
    if (first.loading) return;
    const before = seenKey.current;
    seenKey.current = firstKey;
    if (before === null || before === firstKey) return;
    const shown = moreRef.current.length;
    const last = first.rows[first.rows.length - 1];
    if (!shown && !loadingRef.current) return;
    const n = ++seq.current;
    if (!last || first.rows.length < LIMITS.feedPage) {
      setMore([]);
      setEnded(true);
      return;
    }
    const limit = shown + LIMITS.feedPage;
    setSyncing(true);
    store
      .list<Post>(paths.posts, { ...feedQuery(last.createdAt), limit })
      .then(
        (rows) => {
          if (n !== seq.current) return;
          setMore(rows);
          setEnded(rows.length < limit);
        },
        () => {
          // The rows already shown stay; the next change or More tries again.
        },
      )
      .finally(() => {
        if (n === seq.current) setSyncing(false);
      });
    // first.rows changes with firstKey: the effect runs on the ids only.
  }, [firstKey, first.loading, store]);

  const feed = useMemo(() => {
    const visible = [...first.rows, ...more];
    const done = ended || first.rows.length < LIMITS.feedPage;
    const oldest = visible.length ? Math.min(...visible.map((p) => p.createdAt)) : -Infinity;
    // The author's own hidden posts, marked for them, within the stretch of time already loaded.
    const ownHidden = mine.rows.filter((p) => p.by === uid && p.hidden && (done || p.createdAt >= oldest));
    return mergePosts(visible, ownHidden).filter((p) => !gone.has(p.id) && (!p.hidden || p.by === uid));
  }, [first.rows, more, ended, mine.rows, uid, gone]);

  const canMore = !ended && first.rows.length >= LIMITS.feedPage;

  async function loadMore() {
    const last = more.length ? more[more.length - 1] : first.rows[first.rows.length - 1];
    if (!last || loadingMore || syncing) return;
    const n = ++seq.current;
    setLoadingMore(true);
    loadingRef.current = true;
    try {
      const rows = await loadMorePosts(store, last);
      if (n !== seq.current) return; // a re-read of the later pages started meanwhile and covers this page
      setMore((m) => [...m, ...rows.filter((r) => !m.some((x) => x.id === r.id))]);
      if (rows.length < LIMITS.feedPage) setEnded(true);
    } catch {
      if (n === seq.current) toast.show('Could not load more posts. Try again in a moment.', { tone: 'error' });
    } finally {
      loadingRef.current = false;
      setLoadingMore(false);
    }
  }

  async function remove(post: Post) {
    await deletePost(services, post);
    setGone((g) => new Set(g).add(post.id));
    toast.show(savedText(store, 'Post deleted.'));
  }

  return (
    <Screen name="social">
      <HeaderBand title="Social" line="Videos and tips from other members. Share what worked on your balcony." />
      <div className="ui-body feed-page">
        {/* state from: 'social' (s54): after Post, New post goes back here, so one Back from Social leaves it. */}
        <Link className="ui-btn ui-btn--main ui-btn--block feed-new" to={demoPath('/social/new', demo)} state={{ from: 'social' }} data-testid="act-new-post">
          New post
        </Link>
        {first.loading ? (
          <Spinner />
        ) : feed.length === 0 ? (
          <EmptyState title="No posts yet" body="Share a video of your plants, or a tip that saved one. Tap New post to start." testId="feed-empty" />
        ) : (
          <div className="feed-list" data-testid="feed-list">
            {feed.map((p) => (
              <PostCard key={p.id} post={p} onDelete={remove} />
            ))}
          </div>
        )}
        {!first.loading && canMore ? (
          <Button variant="outline" block busy={loadingMore || syncing} onClick={() => void loadMore()} data-testid="act-more-posts">
            More posts
          </Button>
        ) : null}
      </div>
    </Screen>
  );
}
