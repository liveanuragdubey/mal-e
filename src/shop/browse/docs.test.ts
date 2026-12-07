import { describe, expect, it } from 'vitest';
import { epochDay } from '../../domain/dates';
import { buildEnquiry, buildListingReport, contactLink, enquiryId, parseRef, tenDigits, whatsappMessage } from './docs';
import { demoPath, listingPath, searchListings, shopQuery } from './shared';
import { listing, NOW } from './testkit';

describe('enquiry builder', () => {
  it('one id per buyer, listing and UTC day', () => {
    expect(enquiryId('l1', 'u1', NOW)).toBe(`l1_u1_${epochDay(NOW)}`);
    expect(enquiryId('l1', 'u1', NOW + 3600_000)).toBe(enquiryId('l1', 'u1', NOW));
    expect(enquiryId('l1', 'u1', NOW + 86_400_000)).not.toBe(enquiryId('l1', 'u1', NOW));
  });

  it('has only the rules keys, and no ref key at all without a ref', () => {
    const e = buildEnquiry({ listing: { id: 'l1', seller: 's1' }, buyer: 'u1', buyerName: 'Tara Menon', now: NOW });
    expect(e).toEqual({ id: `l1_u1_${epochDay(NOW)}`, listingId: 'l1', seller: 's1', buyer: 'u1', buyerName: 'Tara Menon', at: NOW });
    expect('ref' in e).toBe(false);
    const r = buildEnquiry({ listing: { id: 'l1', seller: 's1' }, buyer: 'u1', buyerName: 'Tara Menon', now: NOW, ref: { postId: 'p1', by: 'a1' } });
    expect(r.ref).toEqual({ postId: 'p1', by: 'a1' });
    expect(Object.keys(r).sort()).toEqual(['at', 'buyer', 'buyerName', 'id', 'listingId', 'ref', 'seller']);
  });

  it('a listing report has only the rules keys', () => {
    const r = buildListingReport({ id: 'r1', by: 'u1', listingId: 'l1', reason: '  Wrong price  ', now: NOW });
    expect(r).toEqual({ id: 'r1', by: 'u1', targetType: 'listing', targetId: 'l1', reason: 'Wrong price', status: 'open', createdAt: NOW });
    expect(buildListingReport({ id: 'r1', by: 'u1', listingId: 'l1', reason: 'x'.repeat(2000), now: NOW }).reason).toHaveLength(1500);
  });
});

describe('links', () => {
  it('parses ?ref=<postId>.<by> and refuses anything else', () => {
    expect(parseRef('p1.a1')).toEqual({ postId: 'p1', by: 'a1' });
    for (const bad of [null, '', 'p1', 'p1.', '.a1', 'p1.a1.x']) expect(parseRef(bad)).toBeNull();
  });

  it('WhatsApp first from the last 10 digits, then a call, then nothing', () => {
    const msg = whatsappMessage('Terracotta pot', 'Rs 120', 'Mal-E');
    expect(msg).toBe('Hi, I saw your Terracotta pot (Rs 120) on Mal-E. Is it available?');
    expect(contactLink({ whatsapp: '+910000000000', phone: '+911111111111' }, msg)).toEqual({
      method: 'whatsapp',
      href: `https://wa.me/910000000000?text=${encodeURIComponent(msg)}`,
    });
    expect(contactLink({ whatsapp: '0 98765 43210' }, msg)?.href).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
    expect(contactLink({ phone: '+91 98765 43210' }, msg)).toEqual({ method: 'call', href: 'tel:+919876543210' });
    expect(contactLink({ whatsapp: '12345' }, msg)).toBeNull();
    expect(contactLink({}, msg)).toBeNull();
    expect(tenDigits(undefined)).toBeNull();
  });

  it('keeps ?demo=1 and joins it with & after a ref', () => {
    expect(demoPath('/shop', true)).toBe('/shop?demo=1');
    expect(listingPath('l1', { postId: 'p1', by: 'a1' }, true)).toBe('/shop/l1?ref=p1.a1&demo=1');
    expect(listingPath('l1', null, false)).toBe('/shop/l1');
  });
});

describe('query and search', () => {
  it('uses the rules query: hidden, status, then city, then category', () => {
    expect(shopQuery(null, null)).toEqual({ where: [['hidden', '==', false], ['status', '==', 'active']], orderBy: ['createdAt', 'desc'] });
    expect(shopQuery('pune', 'pot').where).toEqual([
      ['hidden', '==', false],
      ['status', '==', 'active'],
      ['cityId', '==', 'pune'],
      ['category', '==', 'pot'],
    ]);
  });

  it('matches the title and the linked plant’s names', () => {
    const rows = [listing('a', { title: 'Terracotta pot' }), listing('b', { title: 'Rama sapling', category: 'plant', catalogId: 'tulsi' })];
    expect(searchListings(rows, 'terracotta').map((l) => l.id)).toEqual(['a']);
    expect(searchListings(rows, 'tulsi').map((l) => l.id)).toEqual(['b']);
    expect(searchListings(rows, 'holy basil').map((l) => l.id)).toEqual(['b']);
    expect(searchListings(rows, 'तुलसी').map((l) => l.id)).toEqual(['b']);
    expect(searchListings(rows, '').map((l) => l.id)).toEqual(['a', 'b']);
    expect(searchListings(rows, 'cactus')).toEqual([]);
  });
});
