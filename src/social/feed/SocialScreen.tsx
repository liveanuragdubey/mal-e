// Social at /social: a New post button, then members' posts, newest first, ten to a page.
import { useMemo, useState } from 'react';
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
    if (!last || loadingMore) return;
    setLoadingMore(true);
    try {
      const rows = await loadMorePosts(store, last);
      setMore((m) => [...m, ...rows.filter((r) => !m.some((x) => x.id === r.id))]);
      if (rows.length < LIMITS.feedPage) setEnded(true);
    } catch {
      toast.show('Could not load more posts. Try again in a moment.', { tone: 'error' });
    } finally {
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
        <Link className="ui-btn ui-btn--main ui-btn--block feed-new" to={demoPath('/social/new', demo)} data-testid="act-new-post">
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
          <Button variant="outline" block busy={loadingMore} onClick={() => void loadMore()} data-testid="act-more-posts">
            More posts
          </Button>
        ) : null}
      </div>
    </Screen>
  );
}
