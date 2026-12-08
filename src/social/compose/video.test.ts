import { describe, expect, it } from 'vitest';
import { attachKind, buildPost, hostOf, MAX_TAGS, parseHttpsLink } from './docs';
import { parseVideoUrl } from './video';

describe('parseVideoUrl', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
    ['https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s', 'youtube', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=abc_DEF-123', 'youtube', 'abc_DEF-123'],
    ['https://youtu.be/dQw4w9WgXcQ', 'youtube', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=xyz', 'youtube', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/shorts/Ab12Cd34Ef5', 'youtube', 'Ab12Cd34Ef5'],
    ['https://m.youtube.com/shorts/Ab12Cd34Ef5', 'youtube', 'Ab12Cd34Ef5'],
    ['https://www.instagram.com/reel/C1a2B3c4D5e/', 'instagram', 'C1a2B3c4D5e'],
    ['https://instagram.com/reel/C1a2B3c4D5e?igsh=abc', 'instagram', 'C1a2B3c4D5e'],
    ['https://www.instagram.com/p/C1a2B3c4D5e/', 'instagram', 'C1a2B3c4D5e'],
  ])('%s gives %s %s, with the url stored as pasted', (url, provider, videoId) => {
    expect(parseVideoUrl(url)).toEqual({ provider, url, videoId });
  });

  it('trims the pasted text and keeps a Short url unchanged', () => {
    expect(parseVideoUrl('  https://www.youtube.com/shorts/Ab12Cd34Ef5  ')?.url).toBe('https://www.youtube.com/shorts/Ab12Cd34Ef5');
  });

  it.each([
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ',
    'https://notyoutube.com/watch?v=dQw4w9WgXcQ',
    'https://youtu.be.evil.example/dQw4w9WgXcQ',
    'https://instagram.com.evil.example/reel/C1a2B3c4D5e',
    'https://www.youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
    'https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'http://youtu.be/dQw4w9WgXcQ',
    'http://www.instagram.com/reel/C1a2B3c4D5e',
    'javascript:alert(1)//youtu.be/dQw4w9WgXcQ',
    'youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=has%20space1',
    'https://www.youtube.com/watch?v=waytoolongidwaytoolong',
    'https://www.youtube.com/watch',
    'https://www.youtube.com/channel/UCabcdefgh',
    'https://www.instagram.com/someone/',
    'https://www.instagram.com/reel/',
    '',
    'just some words',
  ])('rejects %s', (url) => {
    expect(parseVideoUrl(url)).toBeNull();
  });

  it('rejects a link over 500 characters', () => {
    expect(parseVideoUrl(`https://youtu.be/dQw4w9WgXcQ?x=${'a'.repeat(500)}`)).toBeNull();
  });
});

describe('parseHttpsLink', () => {
  it('takes an https link and gives its host', () => {
    expect(parseHttpsLink(' https://pots.example.in/terracotta ')).toEqual({ url: 'https://pots.example.in/terracotta', host: 'pots.example.in' });
    expect(hostOf('https://seeds.example.com/a?b=c')).toBe('seeds.example.com');
  });
  it.each(['http://pots.example.in', 'javascript:alert(1)', 'data:text/html,hi', 'HTTPS://pots.example.in', 'https://pots example.in', 'pots.example.in', `https://x.example/${'a'.repeat(500)}`])('refuses %s', (t) => {
    expect(parseHttpsLink(t)).toBeNull();
  });
});

describe('buildPost', () => {
  const base = { id: 'p1', by: 'u-asha', byName: 'Asha Rao', now: 1_765_022_400_000 };

  it('text only: just the required keys, nothing undefined', () => {
    const p = buildPost({ ...base, text: '  Neem khali every month.  ' });
    expect(p).toEqual({ id: 'p1', by: 'u-asha', byName: 'Asha Rao', text: 'Neem khali every month.', plantIds: [], hidden: false, createdAt: base.now });
    expect(Object.values(p).some((v) => v === undefined)).toBe(false);
  });

  it('carries the video, the photo id and thumb, the tags (at most 5, no repeats) and the attach', () => {
    const video = parseVideoUrl('https://youtu.be/dQw4w9WgXcQ')!;
    const p = buildPost({
      ...base,
      text: '',
      video,
      photo: { photoId: 'u-asha_0', thumb: 'data:image/jpeg;base64,AAA' },
      plantIds: ['a', 'b', 'a', 'c', 'd', 'e', 'f'],
      attach: { type: 'link', url: 'https://pots.example.in' },
    });
    expect(p.video).toEqual({ provider: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ', videoId: 'dQw4w9WgXcQ' });
    expect(p.photoId).toBe('u-asha_0');
    expect(p.thumb).toBe('data:image/jpeg;base64,AAA');
    expect(p.plantIds).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(p.plantIds.length).toBe(MAX_TAGS);
    expect(p.attach).toEqual({ type: 'link', url: 'https://pots.example.in' });
    expect(Object.keys(p).sort()).toEqual(['attach', 'by', 'byName', 'createdAt', 'hidden', 'id', 'photoId', 'plantIds', 'text', 'thumb', 'video']);
  });

  it('attachKind names none, listing or link', () => {
    expect(attachKind(undefined)).toBe('none');
    expect(attachKind({ type: 'listing', listingId: 'l1' })).toBe('listing');
    expect(attachKind({ type: 'link', url: 'https://x.example' })).toBe('link');
  });
});
