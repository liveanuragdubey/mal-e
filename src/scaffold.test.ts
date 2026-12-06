import { describe, expect, it } from 'vitest';

describe('scaffold', () => {
  it('runs unit tests in jsdom', () => {
    expect(typeof document).toBe('object');
    expect(1 + 1).toBe(2);
  });
});
