// POST /api/vision and GET /api/vision, with every outside effect injected so tests call nobody.
import { epochDay } from '../src/domain/dates';
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';
import type { AskClaude, VisionImage } from './claude';
import { VISION_LIMITS, effortFrom, hasKey, modelFrom, type VisionEnv } from './config';
import { meterPhoto, uidFromToken, type Fetch } from './meter';
import type { Task, VisionContext } from './prompts';
import { sampleFor } from './samples';
import { tidy } from './tidy';

/** The only fields a log line may hold: no token, key, image or model text. */
export type LogLine = {
  task: Task | null;
  mode: 'sample' | 'live';
  status: number;
  user?: number;
  all?: number;
  inputTokens?: number;
  outputTokens?: number;
  refusal?: string | null;
  /** Identify only: how many care guides the answer carried after the checks. */
  guides?: number;
  /** Identify only: true when the fuller question (names and care) was refused or cut and the plain one answered. */
  lean?: boolean;
};

export type Deps = {
  env: VisionEnv;
  fetch: Fetch;            // Firestore REST only
  now: () => number;
  log: (line: LogLine) => void;
  askClaude: AskClaude;    // the only way to Claude
};

const MEDIA_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const CONTEXT_KEYS = ['plantName', 'botanical', 'city', 'season', 'note'] as const;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

type Parsed =
  | { ok: true; task: Task; image: VisionImage; context?: VisionContext }
  | { ok: false; status: 400 | 413 };

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseBody(raw: unknown): Parsed {
  if (!isObj(raw)) return { ok: false, status: 400 };
  const image = raw.image;
  // The size check comes first, before anything else is looked at.
  if (isObj(image) && typeof image.data === 'string' && image.data.length > VISION_LIMITS.visionMaxBase64) {
    return { ok: false, status: 413 };
  }
  const task = raw.task;
  if (task !== 'identify' && task !== 'diagnose') return { ok: false, status: 400 };
  if (!isObj(image)) return { ok: false, status: 400 };
  const mediaType = image.mediaType;
  if (typeof mediaType !== 'string' || !(MEDIA_TYPES as readonly string[]).includes(mediaType)) return { ok: false, status: 400 };
  const data = image.data;
  if (typeof data !== 'string' || data.length === 0 || !BASE64.test(data)) return { ok: false, status: 400 };
  let context: VisionContext | undefined;
  if (raw.context !== undefined && raw.context !== null) {
    if (!isObj(raw.context)) return { ok: false, status: 400 };
    context = {};
    for (const k of CONTEXT_KEYS) {
      const v = raw.context[k];
      if (v === undefined || v === null) continue;
      if (typeof v !== 'string') return { ok: false, status: 400 };
      context[k] = v;
    }
  }
  return { ok: true, task, image: { mediaType: mediaType as VisionImage['mediaType'], data }, context };
}

function bearer(request: Request): string | null {
  const h = request.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h.trim());
  return m ? m[1]! : null;
}

export async function handle(request: Request, deps: Deps): Promise<Response> {
  const live = hasKey(deps.env);
  const mode = live ? 'live' : 'sample';

  if (request.method === 'GET') return json(200, { ok: true, mode });
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method' }), { status: 405, headers: { Allow: 'GET, POST', 'Content-Type': 'application/json' } });
  }

  let raw: unknown;
  try {
    raw = JSON.parse(await request.text());
  } catch {
    deps.log({ task: null, mode, status: 400 });
    return json(400, { error: 'bad-request' });
  }
  const body = parseBody(raw);
  if (!body.ok) {
    deps.log({ task: null, mode, status: body.status });
    return json(body.status, { error: body.status === 413 ? 'too-large' : 'bad-request' });
  }
  const { task, image, context } = body;

  // b. No key: labelled samples, no token needed, nobody called.
  if (!live) {
    deps.log({ task, mode: 'sample', status: 200 });
    return json(200, { mode: 'sample', task, result: sampleFor(task, image.data.length) });
  }

  // c. The caller's token: decoded only to learn the uid; Firestore verifies it next.
  const token = bearer(request);
  const uid = token ? uidFromToken(token) : null;
  if (!token || !uid) {
    deps.log({ task, mode, status: 401 });
    return json(401, { error: 'sign-in' });
  }
  const projectId = (deps.env.FIREBASE_PROJECT_ID ?? '').trim();
  if (!projectId) {
    // 502 on purpose: a 503 would make the client record a paused state for everyone.
    deps.log({ task, mode, status: 502 });
    return json(502, { error: 'not-configured' });
  }

  // d, e. Both meters, then one commit; Claude only after the commit succeeds.
  const meter = await meterPhoto(deps.fetch, token, uid, projectId, epochDay(deps.now()));
  if (meter.kind === 'status') {
    deps.log({ task, mode, status: meter.status });
    return json(meter.status, { error: meter.status === 401 ? 'sign-in' : meter.status === 403 ? 'not-member' : 'meter' });
  }
  if (meter.kind === 'limit') {
    deps.log({ task, mode, status: 429 });
    return json(429, { error: 'limit', scope: meter.scope });
  }
  const counts = { user: meter.user, all: meter.all };

  // f. From here the photo is counted. A failed, cut or refused call does not give the count
  // back: the rules accept only +1 steps, and the call may already have cost credits.
  const answer = await deps.askClaude({ task, image, context, model: modelFrom(deps.env), effort: effortFrom(deps.env) });
  const tokens = 'usage' in answer && answer.usage ? { inputTokens: answer.usage.input_tokens, outputTokens: answer.usage.output_tokens } : {};

  // g. Map the answer.
  switch (answer.kind) {
    case 'ok': {
      const result = tidy(task, answer.result, answer.guides);
      const care = task === 'identify' ? { guides: (result as IdentifyResult).candidates.filter((c) => c.care).length, ...(answer.lean ? { lean: true } : {}) } : {};
      deps.log({ task, mode, status: 200, ...counts, ...tokens, ...care });
      const remaining = {
        user: Math.max(0, VISION_LIMITS.photoPerUserDay - meter.user),
        all: Math.max(0, VISION_LIMITS.photoAllDay - meter.all),
      };
      return json(200, { mode: 'live', task, result, remaining });
    }
    case 'refused':
      deps.log({ task, mode, status: 422, ...counts, ...tokens, refusal: answer.category });
      return json(422, { error: 'refused' });
    case 'paused':
      deps.log({ task, mode, status: 503, ...counts });
      return json(503, { error: 'paused', reason: answer.reason });
    case 'busy':
      // 502 on purpose, never 503: an older copy of the app on a phone records a 503 as a pause for everyone.
      deps.log({ task, mode, status: 502, ...counts });
      return json(502, { error: 'busy' });
    case 'quota':
      deps.log({ task, mode, status: 429, ...counts });
      return json(429, { error: 'quota' });
    case 'cut':
    case 'failed':
    default:
      deps.log({ task, mode, status: 502, ...counts, ...tokens });
      return json(502, { error: 'no-answer' });
  }
}
