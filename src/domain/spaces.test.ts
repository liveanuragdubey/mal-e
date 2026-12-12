import { beforeEach, describe, expect, it } from 'vitest';
import { defaultOpenness, rememberSpace, rememberedSpace } from './spaces';

describe('defaultOpenness', () => {
  it('starts a balcony as covered and a terrace as open', () => {
    expect(defaultOpenness('balcony')).toBe('covered');
    expect(defaultOpenness('terrace')).toBe('open');
    expect(defaultOpenness('window')).toBe('window');
    expect(defaultOpenness('room')).toBe('inside');
    expect(defaultOpenness('other')).toBe('covered');
  });
});

describe('the remembered space', () => {
  beforeEach(() => rememberSpace(null));
  it('keeps the last chosen space and forgets it on null', () => {
    expect(rememberedSpace()).toBeNull();
    rememberSpace('s1');
    expect(rememberedSpace()).toBe('s1');
    rememberSpace(null);
    expect(rememberedSpace()).toBeNull();
  });
});
