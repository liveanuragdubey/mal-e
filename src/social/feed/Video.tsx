// A post's video. YouTube: a drawn play tile until the tap (no request to YouTube before it), then the
// youtube-nocookie player. Instagram: a link out in a new tab. Anything else: the address as text.
import { useState } from 'react';
import type { Post } from '../../domain/types';
import { videoView } from './docs';

/**
 * Never 'no-referrer': the site header sends `Referrer-Policy: same-origin`, and YouTube's player
 * refuses an embed that arrives with no referrer (Error 153). This sets the policy for the one request.
 */
export const PLAYER_REFERRER_POLICY = 'strict-origin-when-cross-origin' as const;
export const PLAYER_ALLOW = 'encrypted-media; picture-in-picture';

export function Video({ postId, video }: { postId: string; video: Post['video'] }) {
  const [playing, setPlaying] = useState(false);
  const view = videoView(video);

  if (view.kind === 'none') return null;
  if (view.kind === 'text') {
    return (
      <p className="feed-video-text" data-testid={`video-text-${postId}`}>
        Video: <span className="feed-video-text__url">{view.text}</span>
      </p>
    );
  }
  if (view.kind === 'instagram') {
    return (
      <a className="feed-insta" href={view.url} target="_blank" rel="noopener noreferrer" data-testid={`video-insta-${postId}`}>
        <span className="feed-insta__play" aria-hidden="true" />
        <span>Watch on Instagram</span>
      </a>
    );
  }

  const frame = view.short ? 'feed-frame feed-frame--short' : 'feed-frame';
  if (!playing) {
    return (
      <div className={frame}>
        <button type="button" className="feed-tile" onClick={() => setPlaying(true)} aria-label="Play the video" data-testid={`act-play-${postId}`}>
          <span className="feed-tile__play" aria-hidden="true" />
          <span className="feed-tile__label">{view.short ? 'Play the Short' : 'Play the video'}</span>
        </button>
      </div>
    );
  }
  return (
    <div className={frame}>
      <iframe
        className="feed-player"
        src={view.embed}
        title="Video"
        allow={PLAYER_ALLOW}
        referrerPolicy={PLAYER_REFERRER_POLICY}
        allowFullScreen
        data-testid={`player-${postId}`}
      />
    </div>
  );
}
