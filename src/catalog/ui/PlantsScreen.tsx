// The Plants tab at `/plants` (R-1, R-7, R-9, R-10): search by any name, browse by group and filters,
// and ask for a plant that is missing. Query and filters live in the address, so a reload keeps them.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { track } from '../../analytics/core';
import { useServices } from '../../data/core/services';
import type { LightClass } from '../../domain/types';
import { Button, Card, Chip, EmptyState, Form, HeaderBand, IconSearch, PlantThumb, Screen } from '../../ui';
import { isStub, photoFor, searchPlants, type AnyPlant, type PlantGroup } from '../core';
import { RequestSheet } from './RequestSheet';
import {
  applyBrowse, browseList, demoPath, FILTER_LABELS, FILTER_ORDER, FROM_LIST_STATE, GROUP_LABELS, GROUP_ORDER, groupCounts,
  LIGHT_LABELS, LIGHT_ORDER, markPlantsOpened, rememberPlantsList, scriptOf, type Browse, type FilterKey, type OpenedFrom,
} from './shared';
import './catalog.css';

const PAUSE_MS = 1000;
const isGroup = (v: string | null): v is PlantGroup => !!v && (GROUP_ORDER as string[]).includes(v);
const isLight = (v: string | null): v is LightClass => !!v && (LIGHT_ORDER as string[]).includes(v);

function readBrowse(params: URLSearchParams): Browse {
  const g = params.get('g');
  const l = params.get('l');
  const f = (params.get('f') ?? '').split(',').filter((x): x is FilterKey => (FILTER_ORDER as string[]).includes(x));
  return { group: isGroup(g) ? g : null, light: isLight(l) ? l : null, filters: f };
}

/** The name that matched, marked, when it is one of the names on the row. */
function Name({ text, matched, className, lang }: { text: string; matched?: string; className?: string; lang?: string }) {
  const on = matched !== undefined && matched === text;
  return (
    <span className={className} lang={lang}>
      {on ? <mark className="cat-mark">{text}</mark> : text}
    </span>
  );
}

function PlantRow({ plant, matched, from, demo }: { plant: AnyPlant; matched?: string; from: OpenedFrom; demo: boolean }) {
  const shown = [plant.english, plant.hindi, plant.botanical];
  const other = matched !== undefined && !shown.includes(matched);
  const photo = photoFor(plant.id);
  return (
    <li className="cat-row" data-testid="plant-row" data-plant={plant.id}>
      <Link className="cat-row__link" to={demoPath(`/plants/${plant.id}?from=${from}`, demo)} state={FROM_LIST_STATE} onClick={() => track('plant_opened', { from })} data-testid={`open-plant-${plant.id}`}>
        <PlantThumb thumb={photo?.url} seed={plant.id} alt="" />
        <span className="cat-row__names">
          <Name className="cat-row__en" text={plant.english} matched={matched} />
          <span className="cat-row__more">
            <Name className="cat-row__hi" text={plant.hindi} matched={matched} lang="hi" />
            <Name className="cat-row__bot" text={plant.botanical} matched={matched} />
          </span>
          {other ? (
            <span className="cat-row__via">
              Matches <mark className="cat-mark">{matched}</mark>
            </span>
          ) : null}
        </span>
        {isStub(plant) ? <span className="cat-row__soon">Guide soon</span> : null}
      </Link>
    </li>
  );
}

function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="cat-chips" role="group" aria-label={label}>
      {children}
    </div>
  );
}

export function PlantsScreen() {
  const services = useServices();
  const { demo, clock } = services;
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const browse = readBrowse(params);
  const [requesting, setRequesting] = useState(false);
  const lastFired = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);

  // The add timer starts when the tab opens.
  useEffect(() => {
    markPlantsOpened(clock.now());
  }, [clock]);

  // Back from a plant page (or My requests) returns to this address, search and filters included.
  const searchString = params.toString();
  useEffect(() => {
    rememberPlantsList(searchString);
  }, [searchString]);

  const trimmed = query.trim();
  const hits = useMemo(() => (trimmed ? searchPlants(trimmed, 20) : []), [trimmed]);
  const all = useMemo(() => browseList(), []);
  const listed = useMemo(() => applyBrowse(all, browse), [all, browse.group, browse.light, browse.filters.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const counts = useMemo(() => groupCounts(all, browse), [all, browse.light, browse.filters.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const fireSearch = (q: string) => {
    const t = q.trim();
    if (!t || lastFired.current === t) return;
    lastFired.current = t;
    const n = searchPlants(t, 20).length;
    if (n === 0) track('plant_search', { result_count: 0, script: scriptOf(t), query: t.slice(0, 40) });
    else track('plant_search', { result_count: n, script: scriptOf(t) });
  };

  // Once typing pauses for a second, never per key.
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!trimmed) return;
    timer.current = window.setTimeout(() => fireSearch(trimmed), PAUSE_MS);
    return () => window.clearTimeout(timer.current);
  }, [trimmed]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (fn: (p: URLSearchParams) => void) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        fn(next);
        return next;
      },
      { replace: true },
    );
  };
  const setQuery = (v: string) => update((p) => (v ? p.set('q', v) : p.delete('q')));
  const setGroup = (g: PlantGroup | null) => update((p) => (g ? p.set('g', g) : p.delete('g')));
  const setLight = (l: LightClass | null) => update((p) => (l ? p.set('l', l) : p.delete('l')));
  const toggleFilter = (f: FilterKey) =>
    update((p) => {
      const cur = new Set(browse.filters);
      if (cur.has(f)) cur.delete(f);
      else cur.add(f);
      const list = FILTER_ORDER.filter((x) => cur.has(x));
      if (list.length) p.set('f', list.join(','));
      else p.delete('f');
    });
  const clearAll = () =>
    update((p) => {
      p.delete('g');
      p.delete('l');
      p.delete('f');
    });
  const anyFilter = browse.group !== null || browse.light !== null || browse.filters.length > 0;

  return (
    <Screen name="plants">
      <HeaderBand title="Plants" line="Any name you know: English, Hindi, Hinglish or botanical." />
      <div className="ui-body cat-body">
        <Card className="cat-search">
          <Form
            role="search"
            aria-label="Search plants"
            onSubmit={() => {
              window.clearTimeout(timer.current);
              fireSearch(query);
              input.current?.blur();
            }}
          >
            <label className="cat-search__box">
              <IconSearch />
              <input
                ref={input}
                className="ui-input cat-search__input"
                type="search"
                enterKeyHint="search"
                inputMode="search"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Tulsi, money plant, गुलाब…"
                aria-label="Search plants"
                value={query}
                maxLength={60}
                onChange={(e) => setQuery(e.currentTarget.value)}
                data-testid="input-plant-search"
              />
            </label>
          </Form>
        </Card>

        {trimmed ? (
          hits.length > 0 ? (
            <section aria-label="Search results">
              <ul className="cat-list" data-testid="search-results">
                {hits.map((h) => (
                  <PlantRow key={h.id} plant={h.plant} matched={h.matched} from="search" demo={demo} />
                ))}
              </ul>
              <p className="cat-foot">
                Not the one?{' '}
                <button type="button" className="cat-linkbtn" onClick={() => setRequesting(true)} data-testid="act-request-other">
                  Request a plant
                </button>
              </p>
            </section>
          ) : (
            <EmptyState
              testId="search-empty"
              title={`No “${trimmed.slice(0, 40)}” in our list yet`}
              body="Try another spelling, or ask for it. We add plants people ask for, and you can add yours for now with general care."
              action={
                <Button variant="main" onClick={() => setRequesting(true)} data-testid="act-request-plant">
                  Request this plant
                </Button>
              }
            />
          )
        ) : (
          <>
            <ChipRow label="Groups">
              {GROUP_ORDER.map((g) => (
                <Chip key={g} selected={browse.group === g} onClick={() => setGroup(browse.group === g ? null : g)} data-testid={`chip-group-${g}`}>
                  {GROUP_LABELS[g]} <span className="cat-count">{counts[g]}</span>
                </Chip>
              ))}
            </ChipRow>
            <ChipRow label="Light">
              {LIGHT_ORDER.map((l) => (
                <Chip key={l} tone="sun" selected={browse.light === l} onClick={() => setLight(browse.light === l ? null : l)} data-testid={`chip-light-${l}`}>
                  {LIGHT_LABELS[l]}
                </Chip>
              ))}
            </ChipRow>
            <ChipRow label="Filters">
              {FILTER_ORDER.map((f) => (
                <Chip key={f} tone={f === 'pets' ? 'pink' : 'leaf'} selected={browse.filters.includes(f)} onClick={() => toggleFilter(f)} data-testid={`chip-filter-${f}`}>
                  {f === 'pets' ? '⚠ ' : ''}
                  {FILTER_LABELS[f]}
                </Chip>
              ))}
              {anyFilter ? (
                <Button variant="plain" onClick={clearAll} data-testid="act-clear-filters">
                  Clear
                </Button>
              ) : null}
            </ChipRow>
            <p className="cat-summary" data-testid="browse-count">
              {listed.length} {listed.length === 1 ? 'plant' : 'plants'}
            </p>
            {listed.length > 0 ? (
              <ul className="cat-list" data-testid="browse-list">
                {listed.map((p) => (
                  <PlantRow key={p.id} plant={p} from="browse" demo={demo} />
                ))}
              </ul>
            ) : (
              <EmptyState
                testId="browse-empty"
                title="Nothing matches all of these"
                body="Fewer filters, more plants. Tap Clear to see the whole list."
                action={
                  <Button variant="main" onClick={clearAll}>
                    Clear
                  </Button>
                }
              />
            )}
          </>
        )}

        <p className="cat-foot">
          <Link to={demoPath('/requests', demo)} data-testid="open-requests">
            My plant requests
          </Link>
        </p>
      </div>
      <RequestSheet open={requesting} onClose={() => setRequesting(false)} initialName={trimmed} />
    </Screen>
  );
}
