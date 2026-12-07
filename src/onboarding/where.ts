// Where is this page open? A TypeScript copy of `detect()` in public/install.html (the kit's in-app
// list and rules), copied rather than imported. Pure: takes the user agent and a few facts.

export type WhereFacts = { touch: number; standalone: boolean; brave?: boolean };

export type Where =
  | { view: 'installed' }
  | { view: 'ios-inapp'; app: string }
  | { view: 'ios-other'; browser: string }
  | { view: 'ios-safari' }
  | { view: 'android-inapp'; app: string }
  | { view: 'android-other'; browser: string }
  | { view: 'android-chrome' }
  | { view: 'desktop' };

const IN_APP: [string, RegExp][] = [
  ['WhatsApp', /WhatsApp/i],
  ['Instagram', /Instagram/i],
  ['Facebook', /FBAN|FBAV|FB_IAB|FBIOS|FB4A/i],
  ['Messenger', /Messenger|MESSENGER/],
  ['LinkedIn', /LinkedInApp|LinkedIn/i],
  ['Gmail', /\bGmail\b|GSA\//i],
  ['Telegram', /Telegram/i],
  ['Snapchat', /Snapchat/i],
  ['X', /Twitter|TwitterAndroid/i],
  ['LINE', /\bLine\//],
  ['Threads', /Barcelona/],
];

const IOS_OTHER: Record<string, string> = { CriOS: 'Chrome', FxiOS: 'Firefox', EdgiOS: 'Edge', OPiOS: 'Opera', DuckDuckGo: 'DuckDuckGo', YaBrowser: 'Yandex' };
const ANDROID_OTHER: Record<string, string> = { SamsungBrowser: 'Samsung Internet', Firefox: 'Firefox', EdgA: 'Edge', OPR: 'Opera', Opera: 'Opera', MiuiBrowser: 'Mi Browser' };

export function whereAmI(ua: string, f: WhereFacts): Where {
  let inapp: string | null = null;
  for (const [name, re] of IN_APP) {
    if (re.test(ua)) {
      inapp = name;
      break;
    }
  }
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && f.touch > 1);
  const android = /Android/i.test(ua);
  if (f.standalone) return { view: 'installed' };
  if (ios) {
    const other = /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|YaBrowser/.exec(ua);
    // An in-app browser built on WKWebView drops the "Safari/" token from its user agent.
    if (inapp || (!other && !/Safari\//.test(ua))) return { view: 'ios-inapp', app: inapp || 'another app' };
    if (other) return { view: 'ios-other', browser: IOS_OTHER[other[0]] ?? other[0] };
    return { view: 'ios-safari' };
  }
  if (android) {
    if (inapp || /; wv\)/.test(ua)) return { view: 'android-inapp', app: inapp || 'another app' };
    const alt = /SamsungBrowser|Firefox|EdgA|OPR|Opera|YaBrowser|UCBrowser|MiuiBrowser|HeyTapBrowser|VivoBrowser|DuckDuckGo|Silk/.exec(ua);
    if (alt || f.brave) return { view: 'android-other', browser: f.brave ? 'Brave' : (ANDROID_OTHER[alt![0]] ?? alt![0]) };
    if (/Chrome\/\d/.test(ua)) return { view: 'android-chrome' };
    return { view: 'android-other', browser: 'This browser' };
  }
  return { view: 'desktop' };
}

/** What the Welcome step shows for a place: send them out of an in-app browser, ask iPhone people to install first, or the normal Welcome. */
export type WelcomeMode = { kind: 'in-app'; app: string; ios: boolean } | { kind: 'install-first' } | { kind: 'normal' };

export function welcomeMode(w: Where): WelcomeMode {
  if (w.view === 'ios-inapp') return { kind: 'in-app', app: w.app, ios: true };
  if (w.view === 'android-inapp') return { kind: 'in-app', app: w.app, ios: false };
  // iPhone browsers outside the Home Screen: the installed app keeps its own storage, so sign in there.
  if (w.view === 'ios-safari' || w.view === 'ios-other') return { kind: 'install-first' };
  return { kind: 'normal' };
}

/** The facts of this page, read from the browser (safe where matchMedia or navigator are missing). */
export function readWhere(): Where {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  let standalone = false;
  try {
    const mm = typeof matchMedia === 'function' ? matchMedia : null;
    standalone =
      !!mm &&
      (mm('(display-mode: standalone)').matches || mm('(display-mode: fullscreen)').matches || mm('(display-mode: minimal-ui)').matches);
  } catch {
    standalone = false;
  }
  const n = nav as (Navigator & { standalone?: boolean; brave?: unknown }) | undefined;
  if (n?.standalone === true) standalone = true;
  return whereAmI(n?.userAgent ?? '', { touch: n?.maxTouchPoints ?? 0, standalone, brave: !!n?.brave });
}
