// s55 (harm-r2-1): a stored listing thumb that is an outside address never becomes an <img src>, on the
// Shop list or on the listing page; a data:image thumb held in the document still draws.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ListingScreen } from './ListingScreen';
import { ShopScreen } from './ShopScreen';
import { Harness, listing, makeShop, routes } from './testkit';

const OUT = 'https://tracker.example.net/p.gif';
const OUT_WHO = 'https://tracker.example.net/p.gif?who=reader';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP8AAA==';

afterEach(cleanup);

const imgSrcs = () => Array.from(document.querySelectorAll('img')).map((i) => i.getAttribute('src') ?? '');

describe('listing thumb from an outside host', () => {
  it('the listing page at /shop/l1 draws no img from it', async () => {
    const core = await makeShop({ listings: [listing('l1', { thumb: OUT })] });
    render(<Harness core={core} at="/shop/l1">{routes(<ShopScreen />, <ListingScreen />)}</Harness>);
    await waitFor(() => expect(screen.getByTestId('listing-price')).toBeTruthy());
    expect(imgSrcs()).not.toContain(OUT);
    expect(imgSrcs().some((s) => s.includes('tracker.example.net'))).toBe(false);
    expect(screen.queryByTestId('listing-photo')).toBeNull();
  });

  it('the same holds with a query string on the address', async () => {
    const core = await makeShop({ listings: [listing('l1', { thumb: OUT_WHO })] });
    render(<Harness core={core} at="/shop/l1">{routes(<ShopScreen />, <ListingScreen />)}</Harness>);
    await waitFor(() => expect(screen.getByTestId('listing-price')).toBeTruthy());
    expect(imgSrcs()).not.toContain(OUT_WHO);
  });

  it('the Shop list draws no img from it either', async () => {
    const core = await makeShop({ listings: [listing('l1', { thumb: OUT })] });
    render(<Harness core={core} at="/shop">{routes(<ShopScreen />, <ListingScreen />)}</Harness>);
    await waitFor(() => expect(screen.getAllByText('Terracotta pot').length).toBeGreaterThan(0));
    expect(imgSrcs().some((s) => s.includes('tracker.example.net'))).toBe(false);
  });
});

describe('listing thumb held in the document', () => {
  it('a data:image/jpeg thumb still renders on the listing page', async () => {
    const core = await makeShop({ listings: [listing('l1', { thumb: JPEG })] });
    render(<Harness core={core} at="/shop/l1">{routes(<ShopScreen />, <ListingScreen />)}</Harness>);
    await waitFor(() => expect(screen.getByTestId('listing-photo')).toBeTruthy());
    expect(screen.getByTestId('listing-photo').getAttribute('src')).toBe(JPEG);
  });
});
