import { describe, expect, it } from 'vitest';
import { ANALYTICS_DEFAULT, APP_NAME, AUTH_EMAIL, LIMITS, TAGLINE, VISION_MODEL_DEFAULT } from './app';

describe('config', () => {
  it('holds the decided name, model and limits', () => {
    expect(APP_NAME).toBe('Mal-E');
    expect(TAGLINE.length).toBeGreaterThan(0);
    expect(VISION_MODEL_DEFAULT).toBe('claude-opus-5-5');
    expect(LIMITS).toEqual({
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
    });
  });

  it('email sign-in is off unless VITE_AUTH_EMAIL is 1; analytics starts on (D15, option 1)', () => {
    expect(AUTH_EMAIL).toBe(import.meta.env.VITE_AUTH_EMAIL === '1');
    expect(ANALYTICS_DEFAULT).toBe(true);
  });
});
