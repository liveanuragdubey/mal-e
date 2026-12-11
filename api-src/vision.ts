// The server function: `export default { fetch }`, the web-standard shape Vercel's Node runtime
// accepts. scripts/postbuild.mjs bundles this file to dist/api/vision.mjs.
import { createAskClaude, type AskClaude } from './claude';
import { providerFrom, type VisionEnv } from './config';
import { createAskGemini } from './gemini';
import { handle, type LogLine } from './handle';

function env(): VisionEnv {
  const e = process.env;
  return {
    GEMINI_API_KEY: e.GEMINI_API_KEY,
    GEMINI_MODEL: e.GEMINI_MODEL,
    ANTHROPIC_API_KEY: e.ANTHROPIC_API_KEY,
    VISION_MODEL: e.VISION_MODEL,
    VISION_EFFORT: e.VISION_EFFORT,
    FIREBASE_PROJECT_ID: e.FIREBASE_PROJECT_ID,
  };
}

// One client per warm instance, made on the first live photo: Gemini when GEMINI_API_KEY is set,
// else Claude.
let ask: AskClaude | null = null;
const askClaude: AskClaude = (input) => {
  ask ??=
    providerFrom(env()) === 'gemini'
      ? createAskGemini((process.env.GEMINI_API_KEY ?? '').trim(), (u, i) => fetch(u, i))
      : createAskClaude((process.env.ANTHROPIC_API_KEY ?? '').trim());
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
