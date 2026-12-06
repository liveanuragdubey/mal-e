// The app's name, limits and model id. The name appears nowhere else in code.

export const APP_NAME = 'Mal-E';
export const TAGLINE = 'Keep your plants alive. Advice that fits your balcony.';

/** The Claude model the server function uses when VISION_MODEL is not set (owner's D7). */
export const VISION_MODEL_DEFAULT = 'claude-opus-5-5';

export const LIMITS = {
  photoPerUserDay: 8,
  photoAllDay: 60,
  photosPerUser: 60,
  photoMaxBytes: 300_000,
  photoMaxEdge: 1280,
  thumbEdge: 160,
  thumbMaxBytes: 12_000,
  visionMaxEdge: 1568,
  visionMaxBase64: 1_500_000,
  postText: 500,
  commentText: 300,
  feedPage: 10,
} as const;

/** The email and password sign-in fallback: off unless the build sets VITE_AUTH_EMAIL=1. */
export const AUTH_EMAIL: boolean = import.meta.env.VITE_AUTH_EMAIL === '1';

/** The analytics switch's starting position on the consent screen (owner's open decision D15; option 1 = on). */
export const ANALYTICS_DEFAULT: boolean = true;
