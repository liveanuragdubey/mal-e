// The figures the server function needs from src/config/app.ts, copied here on purpose.
// src/config/app.ts reads `import.meta.env`, which is undefined once esbuild bundles this
// function for Node, so importing it would throw when the module loads. config.test.ts
// checks that every value below still equals the one in src/config/app.ts.

export const VISION_MODEL_DEFAULT = 'claude-opus-5-5';

export const VISION_LIMITS = {
  photoPerUserDay: 8,
  photoAllDay: 60,
  visionMaxBase64: 1_500_000,
} as const;

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORTS)[number];
export const VISION_EFFORT_DEFAULT: Effort = 'medium';

/** The model ids that take server-side fallbacks. Haiku has none: a fallbacks field there is refused or a 400. */
export const FALLBACK_MODELS: readonly string[] = ['claude-opus-5-5', 'claude-sonnet-5-5'];
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export const MAX_TOKENS = 16000;

export type VisionEnv = {
  ANTHROPIC_API_KEY?: string;
  VISION_MODEL?: string;
  VISION_EFFORT?: string;
  FIREBASE_PROJECT_ID?: string;
};

export function modelFrom(env: VisionEnv): string {
  const m = (env.VISION_MODEL ?? '').trim();
  return m || VISION_MODEL_DEFAULT;
}

export function effortFrom(env: VisionEnv): Effort {
  const e = (env.VISION_EFFORT ?? '').trim().toLowerCase();
  return (EFFORTS as readonly string[]).includes(e) ? (e as Effort) : VISION_EFFORT_DEFAULT;
}

export function hasKey(env: VisionEnv): boolean {
  return Boolean((env.ANTHROPIC_API_KEY ?? '').trim());
}
