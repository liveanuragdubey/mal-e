// The email and password fallback, with AUTH_EMAIL switched on for this file.
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StoreError } from '../data/core/store';
import './index';
import { freshAnalytics, makeCore, renderGate, setUserAgent, UA } from './testkit';
import { emailErrorText } from './Welcome';

vi.mock('../config/app', async (importOriginal) => ({ ...(await importOriginal<typeof import('../config/app')>()), AUTH_EMAIL: true }));

beforeEach(() => {
  freshAnalytics();
  setUserAgent(UA.desktop);
});

afterEach(() => {
  cleanup();
  setUserAgent(UA.desktop);
});

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('Welcome with AUTH_EMAIL on', () => {
  it('an email and password form calls auth.signInWithEmail, and Try the demo still shows', async () => {
    const core = makeCore(null);
    const spy = vi.spyOn(core.auth, 'signInWithEmail');
    renderGate(core);
    await screen.findByTestId('screen-welcome');
    expect(screen.getByTestId('act-sign-in')).toBeTruthy();
    expect(screen.getByTestId('act-try-demo').getAttribute('href')).toBe('/?demo=1');
    fireEvent.click(screen.getByTestId('act-use-email'));
    expect(screen.getByTestId('act-try-demo')).toBeTruthy();

    type('Email', 'meera@example.com');
    type('Password', 'short');
    fireEvent.click(screen.getByTestId('act-sign-in-email'));
    expect(await screen.findByText('Use 8 or more characters for the password.')).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();

    type('Password', 'long-enough-1');
    fireEvent.click(screen.getByTestId('act-create-account'));
    await screen.findByTestId('screen-invite');
    expect(spy).toHaveBeenCalledWith('meera@example.com', 'long-enough-1', 'create');
  });

  it('shows plain errors from the sign-in', async () => {
    const core = makeCore(null);
    vi.spyOn(core.auth, 'signInWithEmail').mockRejectedValue(Object.assign(new Error('x'), { code: 'auth/wrong-password' }));
    renderGate(core);
    await screen.findByTestId('screen-welcome');
    fireEvent.click(screen.getByTestId('act-use-email'));
    type('Email', 'meera@example.com');
    type('Password', 'long-enough-1');
    fireEvent.submit(screen.getByTestId('email-form'));
    expect(await screen.findByText('That password did not match')).toBeTruthy();
    expect(screen.getByTestId('screen-welcome')).toBeTruthy();
  });

  it('words each error plainly', () => {
    expect(emailErrorText({ code: 'auth/email-already-in-use' }, 'create')).toBe('An account with this email exists. Sign in instead.');
    expect(emailErrorText({ code: 'auth/invalid-credential' }, 'sign-in')).toBe('That password did not match');
    expect(emailErrorText(new StoreError('invalid-argument'), 'create')).toMatch(/Could not create/);
  });

  it('the iPhone in-app browser still shows no sign-in at all', async () => {
    setUserAgent(UA.whatsappIphone);
    renderGate(makeCore(null));
    await screen.findByTestId('screen-welcome');
    expect(screen.queryByTestId('act-sign-in')).toBeNull();
    expect(screen.queryByTestId('act-use-email')).toBeNull();
    expect(screen.getByTestId('act-try-demo')).toBeTruthy();
  });
});
