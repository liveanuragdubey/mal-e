// The demo's Send: no network call. The message is kept in the demo's own store on this phone, in the
// shape the function stores (FeedbackMessage), with no files.

import type { Services } from '../data/core/services';
import { paths } from '../data/core/paths';
import { MAX_APP_VERSION, MAX_DOC_JSON, MAX_STORED_TEXT, MAX_USER_AGENT, type FeedbackMessage } from './core';
import { docToPlain } from './PlainEditor';
import type { FeedbackMeta } from './send';

export const DEMO_SENT_LINE = 'This is the demo: the message stayed on this phone.';

type DemoServices = Pick<Services, 'store' | 'auth' | 'clock' | 'uid' | 'profile'>;

/** The message as the demo keeps it at feedback/{id}. */
export function demoMessage(s: DemoServices, input: { id: string; subject: string; doc: unknown; meta: FeedbackMeta }): FeedbackMessage {
  const user = s.auth.user();
  const docJson = JSON.stringify(input.doc ?? null);
  return {
    id: input.id,
    senderUid: s.uid ?? user?.uid ?? '',
    senderName: user?.displayName ?? s.profile?.displayName ?? '',
    senderEmail: '',
    senderEmailVerified: false,
    sentAt: s.clock.now(),
    subject: input.subject,
    text: docToPlain(input.doc).slice(0, MAX_STORED_TEXT),
    docJson: docJson.length <= MAX_DOC_JSON ? docJson : '',
    appVersion: input.meta.appVersion.slice(0, MAX_APP_VERSION),
    userAgent: input.meta.userAgent.slice(0, MAX_USER_AGENT),
    files: [],
    schema: 1,
  };
}

/** Keeps the message in the demo store. A retry of one draft lands on the same document. */
export async function keepInDemo(s: DemoServices, input: { id: string; subject: string; doc: unknown; meta: FeedbackMeta }): Promise<void> {
  await s.store.set(paths.feedbackMessage(input.id), demoMessage(s, input));
}
