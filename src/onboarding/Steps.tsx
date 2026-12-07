// The invite, consent and city steps. Each single-field step keeps its action directly under the
// field, because the keyboard covers the lower half of the screen.
import { useMemo, useState } from 'react';
import { searchCities, nearestCity, type CatalogCity } from '../catalog/core';
import type { Services } from '../data/core/services';
import type { Profile } from '../domain/types';
import { PRIVACY_ROWS } from '../domain/privacy';
import { Button, Field, Form, HeaderBand, Screen, TextInput } from '../ui';
import { joinWithCode, saveCity, saveConsent, signOut } from './actions';

export const CODE_REFUSED = 'That code did not work. Ask the person who invited you.';
export const LOCATION_REFUSED = 'No problem. Search for your city.';

function SignOutLink({ services }: { services: Services }) {
  return (
    <Button variant="plain" className="onb-small" onClick={() => void signOut(services.auth)} data-testid="act-sign-out">
      Use another account
    </Button>
  );
}

export function InviteStep({ services, onDone }: { services: Services; onDone: () => void }) {
  const uid = services.uid ?? services.auth.user()?.uid ?? '';
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit() {
    setError(null);
    setBusy(true);
    const r = await joinWithCode(services, uid, code);
    setBusy(false);
    if (r === 'ok') onDone();
    else if (r === 'empty') setError('Type the code from your invite.');
    else setError(CODE_REFUSED);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(uid);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Screen name="invite" className="onb">
      <HeaderBand title="Your invite code" line="This app is for a small group of neighbours. The code came with your invite." menu={false} />
      <div className="onb-card">
        <Form onSubmit={() => void submit()} data-testid="invite-form">
          <Field label="Invite code" error={error}>
            <TextInput
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              data-testid="invite-code"
            />
          </Field>
          <Button type="submit" variant="main" block busy={busy} data-testid="act-join-invite">
            Continue
          </Button>
        </Form>
        <p className="onb-fine">Setting this app up? This is your user id.</p>
        <div className="onb-uidrow">
          <code className="onb-uid" data-testid="uid">
            {uid}
          </code>
          <Button variant="plain" className="onb-copy" onClick={() => void copy()} data-testid="act-copy-uid">
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
        <SignOutLink services={services} />
      </div>
    </Screen>
  );
}

/** The note under the list: D15, the only analytics switch lives in Settings. */
export const USAGE_NOTE = 'Usage counts are on from the start. Turn them off any time in Settings.';

export function ConsentStep({ services, onDone }: { services: Services; onDone: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!agreed) return;
    setError(null);
    setBusy(true);
    try {
      await saveConsent(services, services.profile);
      onDone();
    } catch {
      setError('Could not save that. Check the connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen name="consent" className="onb">
      <HeaderBand title="What this app keeps" line="Read it once. You can see it again any time under Privacy." menu={false} />
      <div className="onb-card">
        <ul className="onb-privacy" data-testid="privacy-rows">
          {PRIVACY_ROWS.map((r) => (
            <li key={r.what} className="onb-privacy__row">
              <span className="onb-privacy__what">{r.what}</span>
              <span className="onb-privacy__who">Who can see it: {r.who}</span>
            </li>
          ))}
        </ul>
        <p className="onb-note" data-testid="usage-note">
          {USAGE_NOTE}
        </p>
        <Form onSubmit={() => void submit()}>
          <label className="onb-tick">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="consent-agree" />
            <span>I agree</span>
          </label>
          {error ? (
            <p className="onb-error" role="alert">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="main" block busy={busy} disabled={!agreed} data-testid="act-agree-consent">
            Continue
          </Button>
        </Form>
      </div>
    </Screen>
  );
}

type Geo = Pick<Geolocation, 'getCurrentPosition'>;

function geolocation(): Geo | null {
  return typeof navigator !== 'undefined' && navigator.geolocation ? navigator.geolocation : null;
}

export function CityStep({ services, onDone }: { services: Services; onDone: () => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<CatalogCity | null>(null);
  const [busy, setBusy] = useState<'save' | 'locate' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const results = useMemo(() => searchCities(q, 6), [q]);

  async function save(c: CatalogCity, how: 'search' | 'location') {
    setBusy('save');
    setMsg(null);
    try {
      await saveCity(services, services.profile, c, how);
      onDone();
    } catch {
      setMsg('Could not save the city. Check the connection and try again.');
    } finally {
      setBusy(null);
    }
  }

  function submit() {
    const c = picked ?? results[0];
    if (!c) {
      setMsg(q.trim() ? 'No city by that name yet. Try a nearby big city.' : 'Type your city, then pick it from the list.');
      return;
    }
    void save(c, 'search');
  }

  function locate() {
    const geo = geolocation();
    setMsg(null);
    if (!geo) return setMsg(LOCATION_REFUSED);
    setBusy('locate');
    geo.getCurrentPosition(
      (pos) => {
        // The phone's coordinates are used here, in memory, and never stored or sent.
        const c = nearestCity(pos.coords.latitude, pos.coords.longitude);
        void save(c, 'location');
      },
      () => {
        setBusy(null);
        setMsg(LOCATION_REFUSED);
      },
      { maximumAge: 600_000, timeout: 15_000, enableHighAccuracy: false },
    );
  }

  return (
    <Screen name="city" className="onb">
      <HeaderBand title="Your city" line="Watering, sun and seasons change a lot between Shimla and Chennai." menu={false} />
      <div className="onb-card">
        <Form onSubmit={submit} role="search" data-testid="city-form">
          <Field label="Search for your city" error={msg}>
            <TextInput
              type="search"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPicked(null);
              }}
              autoComplete="off"
              enterKeyHint="search"
              data-testid="city-search"
            />
          </Field>
          {results.length ? (
            <ul className="onb-cities" data-testid="city-results">
              {results.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="onb-city"
                    aria-pressed={picked?.id === c.id}
                    onClick={() => setPicked(c)}
                    data-testid={`city-${c.id}`}
                  >
                    <span className="onb-city__name">{c.name}</span>
                    <span className="onb-city__state">{c.state}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <Button type="submit" variant="main" block busy={busy === 'save'} disabled={busy !== null || (!picked && !results.length)} data-testid="act-save-city">
            {picked ? `Continue with ${picked.name}` : 'Continue'}
          </Button>
        </Form>
        <Button variant="outline" block busy={busy === 'locate'} disabled={busy !== null} onClick={locate} data-testid="act-use-location">
          Use my location
        </Button>
        <p className="onb-fine">Your location is used once to find the nearest city. Only the city is saved.</p>
      </div>
    </Screen>
  );
}
