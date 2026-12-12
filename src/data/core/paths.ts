// Path helpers for every collection and document in CLAUDE.md's Paths line.

export const paths = {
  // A person's own records.
  user: (uid: string) => `users/${uid}`,
  spaces: (uid: string) => `users/${uid}/spaces`,
  plants: (uid: string) => `users/${uid}/plants`,
  events: (uid: string) => `users/${uid}/events`,
  observations: (uid: string) => `users/${uid}/observations`,
  health: (uid: string) => `users/${uid}/health`,

  // Photos: slots `${uid}_${n}`, n from 0 to 59.
  photos: 'photos',
  photo: (photoId: string) => `photos/${photoId}`,
  photoSlot: (uid: string, n: number) => `${uid}_${n}`,

  // Membership and admin.
  members: 'members',
  member: (uid: string) => `members/${uid}`,
  // s44: the marker Delete my account leaves for the day's photo count (admin-only read).
  left: 'left',
  leaver: (uid: string) => `left/${uid}`,
  invites: 'invites',
  invite: (code: string) => `invites/${code}`,
  admins: 'admins',
  admin: (uid: string) => `admins/${uid}`,

  // Daily photo-help meters.
  meterDays: (uid: string) => `meters/${uid}/days`,
  meterDay: (uid: string, epochDay: number) => `meters/${uid}/days/${epochDay}`,
  meterAllDays: 'meters/_all/days',
  meterAllDay: (epochDay: number) => `meters/_all/days/${epochDay}`,

  // Catalogue and moderation.
  plantRequests: 'plantRequests',
  catalogExtra: 'catalogExtra',
  reports: 'reports',

  // Social.
  posts: 'posts',
  post: (postId: string) => `posts/${postId}`,
  likes: (postId: string) => `posts/${postId}/likes`,
  like: (postId: string, uid: string) => `posts/${postId}/likes/${uid}`,
  comments: (postId: string) => `posts/${postId}/comments`,

  // Counts the admin may read.
  stats: 'stats',
  stat: (uid: string) => `stats/${uid}`,

  // Shop.
  sellers: 'sellers',
  seller: (uid: string) => `sellers/${uid}`,
  listings: 'listings',
  enquiries: 'enquiries',
  taps: 'taps',
  tapId: (postId: string, by: string, epochDay: number) => `${postId}_${by}_${epochDay}`,

  // Feedback (Settings, Write to us): a message, its file chunks `${file}-${chunk}`, the sender's count.
  feedback: 'feedback',
  feedbackMessage: (id: string) => `feedback/${id}`,
  feedbackFiles: (id: string) => `feedback/${id}/files`,
  feedbackRate: (uid: string) => `feedbackRate/${uid}`,

  // App state.
  appStateVision: 'appState/vision',
} as const;

/** The collection a document path sits in. */
export function parentOf(docPath: string): string {
  const i = docPath.lastIndexOf('/');
  return i < 0 ? '' : docPath.slice(0, i);
}

/** The last part of a path: a document's id. */
export function idOf(docPath: string): string {
  const i = docPath.lastIndexOf('/');
  return i < 0 ? docPath : docPath.slice(i + 1);
}
