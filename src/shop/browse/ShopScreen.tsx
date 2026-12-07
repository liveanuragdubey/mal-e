// `/shop`: listings in the person's city (or all cities), by category, with a search over titles and plant names.
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { paths } from '../../data/core/paths';
import { useCol, useServices } from '../../data/core/services';
import type { Listing, Seller } from '../../domain/types';
import { Button, Card, Chip, EmptyState, Form, formatRs, HeaderBand, PlantThumb, Screen, Segmented, Spinner, TextInput } from '../../ui';
import { readSeller } from './actions';
import { CATEGORIES, cityName, isCategory, listingPath, searchListings, shopQuery } from './shared';
import './shop.css';

/** The sellers behind the rows, read once each (their area shows on the cards). */
function useSellers(ids: string[]): Record<string, Seller | null> {
  const { store } = useServices();
  const [map, setMap] = useState<Record<string, Seller | null>>({});
  const key = [...new Set(ids)].sort().join('|');
  useEffect(() => {
    let live = true;
    const want = key ? key.split('|') : [];
    for (const uid of want) {
      if (uid in map) continue;
      void readSeller(store, uid).then((s) => live && setMap((m) => (uid in m ? m : { ...m, [uid]: s })));
    }
    return () => {
      live = false;
    };
    // `map` is read only to skip sellers already known; re-running on it would find nothing new.
  }, [store, key]);
  return map;
}

function ListingRow({ l, seller, showCity, demo }: { l: Listing; seller: Seller | null | undefined; showCity: boolean; demo: boolean }) {
  const where = [seller?.area, showCity ? cityName(l.cityId) : null].filter(Boolean).join(', ');
  return (
    <Card className="shop-row">
      <Link className="shop-row__link" to={listingPath(l.id, null, demo)} data-testid={`open-listing-${l.id}`}>
        <PlantThumb thumb={l.thumb} size={64} seed={l.id} />
        <span className="shop-row__body">
          <span className="shop-row__title">{l.title}</span>
          <span className="shop-row__price">
            {formatRs(l.pricePaise)} <span className="shop-row__unit">{l.unit}</span>
          </span>
          <span className="shop-row__seller">
            {l.sellerName}
            {where ? ` · ${where}` : ''}
          </span>
        </span>
      </Link>
    </Card>
  );
}

export function ShopScreen() {
  const { profile, demo } = useServices();
  const [params, setParams] = useSearchParams();
  const city = profile?.city ?? null;
  const allCities = !city || params.get('all') === '1';
  const rawCat = params.get('cat');
  const category = isCategory(rawCat) ? rawCat : null;
  const [q, setQ] = useState(params.get('q') ?? '');

  // Keep the choices in the address (replace, so Back leaves the Shop), so a reload keeps them.
  function update(next: Record<string, string | null>) {
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(next)) {
          if (v === null || v === '') n.delete(k);
          else n.set(k, v);
        }
        return n;
      },
      { replace: true },
    );
  }

  const query = shopQuery(allCities ? null : city!.id, category);
  const { rows, loading } = useCol<Listing>(paths.listings, query);
  const shown = useMemo(() => searchListings(rows, q), [rows, q]);
  const sellers = useSellers(shown.map((l) => l.seller));

  const where = allCities ? 'all cities' : city!.name;
  let empty: { title: string; body: string } | null = null;
  if (!loading && shown.length === 0) {
    if (q.trim()) empty = { title: `Nothing matches "${q.trim()}"`, body: allCities ? 'Try another word, or clear the search.' : 'Try another word, or look in all cities.' };
    else if (category) empty = { title: `No ${CATEGORIES.find((c) => c.value === category)!.label.toLowerCase()} listed in ${where} yet`, body: 'Try another category, or all of them.' };
    else empty = { title: `Nothing listed in ${allCities ? 'any city' : city!.name} yet.`, body: 'Know a good nursery? Ask them to list here.' };
  }

  return (
    <Screen name="shop">
      <HeaderBand title="Shop" line="Plants, pots and potting mix from sellers near you. You contact them directly." />
      <div className="ui-body shop-page">
        <Form onSubmit={() => (document.activeElement as HTMLElement | null)?.blur?.()} role="search" className="shop-search">
          <TextInput
            type="search"
            enterKeyHint="search"
            placeholder="Search tulsi, cocopeat, pots"
            aria-label="Search the shop"
            value={q}
            onChange={(e) => {
              setQ(e.currentTarget.value);
              update({ q: e.currentTarget.value });
            }}
            data-testid="shop-search"
          />
        </Form>

        {city ? (
          <Segmented
            label="Where"
            value={allCities ? 'all' : 'city'}
            onChange={(v) => update({ all: v === 'all' ? '1' : null })}
            options={[
              { value: 'city', label: city.name },
              { value: 'all', label: 'All cities' },
            ]}
          />
        ) : null}

        <div className="shop-chips" role="group" aria-label="Category">
          <Chip selected={!category} onClick={() => update({ cat: null })} data-testid="shop-cat-all">
            All
          </Chip>
          {CATEGORIES.map((c) => (
            <Chip key={c.value} selected={category === c.value} onClick={() => update({ cat: category === c.value ? null : c.value })} data-testid={`shop-cat-${c.value}`}>
              {c.label}
            </Chip>
          ))}
        </div>

        {loading ? (
          <Spinner label="Loading listings" />
        ) : empty ? (
          <EmptyState
            testId="shop-empty"
            title={empty.title}
            body={empty.body}
            action={
              !allCities ? (
                <Button onClick={() => update({ all: '1' })} data-testid="act-show-all-cities">
                  Look in all cities
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="shop-list" data-testid="shop-list">
            {shown.map((l) => (
              <ListingRow key={l.id} l={l} seller={sellers[l.seller]} showCity={allCities} demo={demo} />
            ))}
          </div>
        )}
      </div>
    </Screen>
  );
}
