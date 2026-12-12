// The feedback function: `export default { fetch }`, the web-standard shape Vercel's Node runtime accepts,
// as api-src/vision.ts. scripts/postbuild.mjs bundles this file to dist/api/feedback.mjs.
// GET answers whether a message can be stored; POST stores one message with the sender's own ID token and
// then mails a copy when RESEND_API_KEY and FEEDBACK_TO are set. Any other method is 405.
// docs/feedback.md lists the settings and the limits.
import { DailyLimiter } from '../src/feedback/core';
import { createFeedback, type Env, type LogLine } from './feedback/handler';
import { googleKeySource } from './feedback/token';

function env(): Env {
  const e = process.env;
  return {
    RESEND_API_KEY: e.RESEND_API_KEY,
    FEEDBACK_TO: e.FEEDBACK_TO,
    FEEDBACK_FROM: e.FEEDBACK_FROM,
    FIREBASE_PROJECT_ID: e.FIREBASE_PROJECT_ID,
  };
}

/** One JSON line per POST; LogLine holds only the status, counts and flags. */
function log(line: LogLine): void {
  console.log(JSON.stringify({ fn: 'feedback', ...line }));
}

// One key cache and one limiter per warm instance.
const feedback = createFeedback({
  env,
  keys: googleKeySource((input, init) => fetch(input, init)),
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  limiter: new DailyLimiter(),
  log,
});

export default {
  fetch(request: Request): Promise<Response> {
    return feedback.handle(request);
  },
};
