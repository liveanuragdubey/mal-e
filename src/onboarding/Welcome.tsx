// The sign-in step: the app's name, one line, Continue with Google, and "Try the demo" in every case.
// In an in-app browser there is no Google button (Google refuses sign-in there); on iPhone Safari
// outside the Home Screen the main action is to install first. The buttons sit in the lower half of
// the screen, in thumb reach (the card is pushed to the foot of the screen).
import { useEffect, useRef, useState } from 'react';
import { track } from '../analytics/core';
import { APP_NAME, TAGLINE } from '../config/app';
import type { Auth } from '../data/core/store';
import { Button, Field, Form, HeaderBand, Screen, TextInput } from '../ui';
import { rememberSignInMethod, forgetSignInMethod } from './actions';
import { welcomeMode, type Where } from './where';

/** One line on what the app does, above the buttons. */
export const WELCOME_WHAT = "Your plants, your balcony's light and your city's season, turned into one clear next step.";

function TryDemo() {
  return (
    <a className="ui-btn ui-btn--outline ui-btn--block onb-demo" href="/?demo=1" data-testid="act-try-demo">
      Try the demo
    </a>
  );
}

function codeOf(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) return String((e as { code: unknown }).code);
  return '';
}

export function emailErrorText(e: unknown, mode: 'sign-in' | 'create'): string {
  const c = codeOf(e);
  if (/email-already-in-use/.test(c)) return 'An account with this email exists. Sign in instead.';
  if (/wrong-password|invalid-credential|invalid-login/.test(c)) return 'That password did not match';
  if (/user-not-found/.test(c)) return 'No account with this email yet. Create one instead.';
  if (/weak-password/.test(c)) return 'Use a longer password: 8 or more characters.';
  if (/invalid-email/.test(c)) return 'That email does not look right.';
  if (/too-many-requests/.test(c)) return 'Too many tries. Wait a few minutes, then try again.';
  return mode === 'create' ? 'Could not create the account. Check the email and try again.' : 'That password did not match';
}

function EmailForm({ auth }: { auth: Auth }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'sign-in' | 'create' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function go(mode: 'sign-in' | 'create') {
    setError(null);
    if (!email.trim().includes('@')) return setError('Enter your email.');
    if (password.length < 8) return setError('Use 8 or more characters for the password.');
    setBusy(mode);
    rememberSignInMethod('email');
    try {
      await auth.signInWithEmail(email.trim(), password, mode);
    } catch (e) {
      forgetSignInMethod();
      setError(emailErrorText(e, mode));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Form onSubmit={() => void go('sign-in')} className="onb-email" data-testid="email-form">
      <Field label="Email">
        <TextInput type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} enterKeyHint="next" />
      </Field>
      <Field label="Password" hint="8 or more characters" error={error}>
        <TextInput
          type="password"
          autoComplete="current-password"
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          enterKeyHint="go"
        />
      </Field>
      <div className="onb-row">
        <Button type="submit" variant="outline" busy={busy === 'sign-in'} disabled={busy !== null} data-testid="act-sign-in-email">
          Sign in
        </Button>
        <Button variant="outline" busy={busy === 'create'} disabled={busy !== null} onClick={() => void go('create')} data-testid="act-create-account">
          Create account
        </Button>
      </div>
    </Form>
  );
}

export function Welcome({ auth, where, authEmail }: { auth: Auth; where: Where; authEmail: boolean }) {
  const initial = welcomeMode(where);
  const [mode, setMode] = useState(initial);
  const [showEmail, setShowEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    fired.current = true;
    track('welcome_shown');
    if (initial.kind === 'in-app') track('install_prompt_shown', { where: 'in_app_browser' });
    else if (initial.kind === 'install-first') track('install_prompt_shown', { where: 'ios_safari' });
  }, [initial.kind]);

  async function google() {
    setError(null);
    setBusy(true);
    rememberSignInMethod('google');
    try {
      await auth.signIn();
    } catch {
      forgetSignInMethod();
      setError(authEmail ? 'Google sign-in did not finish. Try again, or use email instead.' : 'Google sign-in did not finish. Try again.');
    } finally {
      setBusy(false);
    }
  }

  let body;
  if (mode.kind === 'in-app') {
    const browser = mode.ios ? 'Safari' : 'Chrome';
    const where = mode.app === 'another app' ? "this app's browser" : `${mode.app}'s browser`;
    body = (
      <>
        <h2 className="onb-h">Open in {browser} first</h2>
        <p className="onb-p">Google does not allow sign-in inside {where}. The next page shows how to open {APP_NAME} in {browser}.</p>
        <a className="ui-btn ui-btn--main ui-btn--block" href="/install.html" data-testid="act-open-install">
          Open in {browser} first
        </a>
      </>
    );
  } else if (mode.kind === 'install-first') {
    body = (
      <>
        <h2 className="onb-h">Add to Home Screen first</h2>
        <p className="onb-p">The Home Screen app keeps its own sign-in on iPhone, so a sign-in here would have to be done again there.</p>
        <a className="ui-btn ui-btn--main ui-btn--block" href="/install.html" data-testid="act-open-install">
          Add to Home Screen first
        </a>
        <Button variant="plain" className="onb-small" onClick={() => setMode({ kind: 'normal' })} data-testid="act-continue-safari">
          Continue in Safari
        </Button>
      </>
    );
  } else {
    body = (
      <>
        <Button variant="main" block busy={busy} onClick={() => void google()} data-testid="act-sign-in">
          Continue with Google
        </Button>
        {error ? (
          <p className="onb-error" role="alert">
            {error}
          </p>
        ) : null}
        {authEmail ? (
          showEmail ? (
            <EmailForm auth={auth} />
          ) : (
            <Button variant="plain" className="onb-small" onClick={() => setShowEmail(true)} data-testid="act-use-email">
              Use email instead
            </Button>
          )
        ) : null}
      </>
    );
  }

  return (
    <Screen name="welcome" className="onb onb--welcome">
      <HeaderBand title={APP_NAME} line={TAGLINE} menu={false} />
      <div className="onb-card" data-testid="welcome-card">
        <p className="onb-p onb-what">{WELCOME_WHAT}</p>
        {body}
        <TryDemo />
      </div>
    </Screen>
  );
}
