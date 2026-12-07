// The server function: `export default { fetch }`, the web-standard shape Vercel's Node runtime
// accepts. scripts/postbuild.mjs bundles this file to dist/api/vision.mjs.
import { createAskClaude, type AskClaude } from './claude';
import type { VisionEnv } from './config';
import { handle, type LogLine } from './handle';

function env(): VisionEnv {
  const e = process.env;
  return {
    ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY,
    VISION_MODEL: e.VISION_MODEL,
    VISION_EFFORT: e.VISION_EFFORT,
    FIREBASE_PROJECT_ID: e.FIREBASE_PROJECT_ID,
  };
}

// One Anthropic client per warm instance, made on the first live photo.
let ask: AskClaude | null = null;
const askClaude: AskClaude = (input) => {
  ask ??= createAskClaude((process.env.ANTHROPIC_API_KEY ?? '').trim());
  return ask(input);
};

/** One JSON line per request; LogLine holds only the task, mode, status, counts and token numbers. */
function log(line: LogLine): void {
  console.log(JSON.stringify({ fn: 'vision', ...line }));
}

export default {
  fetch(request: Request): Promise<Response> {
    return handle(request, { env: env(), fetch: (input, init) => fetch(input, init), now: () => Date.now(), log, askClaude });
  },
};
