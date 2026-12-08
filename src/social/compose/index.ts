// Social compose (s24): the /social/new screen. Registers no slot; it renders s27's `post.attach`.
export { ComposeScreen, PRIVACY_LINE, demoPath } from './ComposeScreen';
export { buildPost, attachKind, parseHttpsLink, MAX_TAGS } from './docs';
export type { PostFields } from './docs';
export { parseVideoUrl, VIDEO_ERROR } from './video';
export type { ParsedVideo } from './video';
