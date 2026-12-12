// The admin's Feedback inbox at /feedback/inbox (s61, R-55): every message people sent from Settings,
// newest first, 25 at a time. A port of Orenda's inbox in Mal-E's look and through Mal-E's Store.
// - Anyone but the admin sees one line and a link to Settings; no read is made.
// - A row opens the message (`?m=<id>`, so a reload keeps it open and the phone's Back closes it).
// - The text is shown as stored plain text, never as HTML; an empty text falls back to the words of
//   the stored editor document (textOfDoc), still as plain text.
// - A file is saved under its savedFile name and type, and only when its chunks add up exactly.
// - The inbox only reads: no delete, no write, nothing to analytics or the console.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useServices } from '../../data/core/services';
import { Button, Card, Chip, EmptyState, Screen, Spinner, TopBar } from '../../ui';
import {
  PAGE_SIZE,
  UnreadableFile,
  fileShapeOk,
  readFile,
  readInbox,
  readMessage,
  shownFile,
  textOfDoc,
  type InboxFile,
  type InboxItem,
} from './source';
import './inbox.css';

export type SaveFile = (blob: Blob, name: string) => void;

/** Hands a file to the browser as a download: a link, clicked. */
export const saveWithLink: SaveFile = (blob, name) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Long enough for the phone to start reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_MS = 5.5 * 3600_000;

/** "11 Dec 2026, 7:02 pm", in India time. */
export function sentLabel(ms: number): string {
  if (!ms) return 'Time unknown';
  const d = new Date(ms + IST_MS);
  const h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
}

export function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

const filesLabel = (n: number) => (n === 1 ? '1 file' : `${n} files`);

/** An address safe to put in a mailto: link. Anything else is shown as text only. */
const PLAIN_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
export function mailtoOf(item: Pick<InboxItem, 'senderEmail' | 'senderEmailVerified'>): string | null {
  return item.senderEmailVerified && PLAIN_EMAIL.test(item.senderEmail) ? `mailto:${item.senderEmail}` : null;
}

function withDemo(path: string, demo: boolean): string {
  return demo ? `${path}?demo=1` : path;
}

export function FeedbackInboxScreen({ save = saveWithLink }: { save?: SaveFile } = {}) {
  const { isAdmin, demo } = useServices();
  const navigate = useNavigate();
  const toSettings = () => navigate(withDemo('/settings', demo));
  if (!isAdmin) {
    return (
      <Screen name="feedback-inbox">
        <TopBar title="Feedback inbox" back={toSettings} />
        <div className="ui-body">
          <EmptyState
            testId="inbox-refused"
            title="This page is for the app owner"
            body="Messages sent from Settings reach the owner here. To write to us, open Settings."
            action={
              <Link className="fi-link" to={withDemo('/settings', demo)} data-testid="act-open-settings">
                Open Settings
              </Link>
            }
          />
        </div>
      </Screen>
    );
  }
  return <Inbox save={save} onSettings={toSettings} />;
}

type Load = 'loading' | 'ready' | 'error';

function Inbox({ save, onSettings }: { save: SaveFile; onSettings: () => void }) {
  const { store } = useServices();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const openId = params.get('m');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [load, setLoad] = useState<Load>('loading');
  const [items, setItems] = useState<InboxItem[]>([]);
  const [more, setMore] = useState(false);
  const [moreState, setMoreState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [loose, setLoose] = useState<{ id: string; item: InboxItem | null; state: Load } | null>(null);
  const alive = useRef(true);
  const opened = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const first = useCallback(() => {
    setLoad('loading');
    readInbox(store, PAGE_SIZE).then(
      (p) => {
        if (!alive.current) return;
        setItems(p.items);
        setMore(p.more);
        setLimit(PAGE_SIZE);
        setLoad('ready');
      },
      () => alive.current && setLoad('error'),
    );
  }, [store]);
  useEffect(first, [first]);

  const showMore = () => {
    if (moreState === 'loading') return;
    const next = limit + PAGE_SIZE;
    setMoreState('loading');
    readInbox(store, next).then(
      (p) => {
        if (!alive.current) return;
        setItems(p.items);
        setMore(p.more);
        setLimit(next);
        setMoreState('idle');
      },
      () => alive.current && setMoreState('error'),
    );
  };

  // A message opened by its address (a reload, or one past the list read so far) is read on its own.
  const listed = openId ? items.find((i) => i.id === openId) ?? null : null;
  useEffect(() => {
    if (!openId || load !== 'ready' || listed) return;
    if (loose?.id === openId) return;
    setLoose({ id: openId, item: null, state: 'loading' });
    readMessage(store, openId).then(
      (item) => alive.current && setLoose({ id: openId, item, state: 'ready' }),
      () => alive.current && setLoose({ id: openId, item: null, state: 'error' }),
    );
  }, [openId, load, listed, loose?.id, store]);

  const open = (id: string) => {
    opened.current = true;
    const next = new URLSearchParams(params);
    next.set('m', id);
    setParams(next);
  };
  const close = () => {
    // Opened here: go back, so the phone's history has no extra step. Opened by its address: replace.
    if (opened.current && location.key !== 'default') {
      opened.current = false;
      navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete('m');
    setParams(next, { replace: true });
  };

  const shown = openId ? listed ?? (loose?.id === openId ? loose.item : null) : null;
  const shownState: Load = !openId ? 'ready' : listed ? 'ready' : load !== 'ready' ? load : loose?.id === openId ? loose.state : 'loading';

  if (openId) {
    return (
      <Screen name="feedback-inbox">
        <TopBar title="Feedback inbox" back={close} />
        <div className="ui-body fi-body">
          {shownState === 'loading' ? <Spinner label="Loading the message" /> : null}
          {shownState === 'error' ? <LoadError onRetry={first} /> : null}
          {shownState === 'ready' && shown ? <Message item={shown} save={save} /> : null}
          {shownState === 'ready' && !shown ? (
            <EmptyState
              testId="inbox-missing"
              title="This message is not here"
              body="It may have been removed. The list has everything that is left."
              action={
                <Button variant="outline" onClick={close} data-testid="act-close-message">
                  Back to the list
                </Button>
              }
            />
          ) : null}
        </div>
      </Screen>
    );
  }

  return (
    <Screen name="feedback-inbox">
      <TopBar title="Feedback inbox" back={onSettings} />
      <div className="ui-body fi-body">
        {load === 'loading' ? <Spinner label="Loading the feedback" /> : null}
        {load === 'error' ? <LoadError onRetry={first} /> : null}
        {load === 'ready' && items.length === 0 ? (
          <EmptyState testId="inbox-empty" title="No messages yet." body="Messages people send from Settings show here, newest first." />
        ) : null}
        {load === 'ready' && items.length > 0 ? (
          <>
            <p className="fi-count">{`${items.length}${more ? '+' : ''} ${items.length === 1 && !more ? 'message' : 'messages'}, newest first`}</p>
            <ul className="fi-list" data-testid="inbox-list" aria-label="Messages">
              {items.map((it) => (
                <li key={it.id}>
                  <button type="button" className="fi-row" data-testid={`inbox-row-${it.id}`} onClick={() => open(it.id)}>
                    <span className="fi-row__top">
                      <span className="fi-row__name">{it.senderName || 'Someone'}</span>
                      <time className="fi-row__when" dateTime={it.sentAtMs ? new Date(it.sentAtMs).toISOString() : undefined}>
                        {sentLabel(it.sentAtMs)}
                      </time>
                    </span>
                    <span className="fi-row__subject">{it.subject || 'No subject'}</span>
                    {it.files.length > 0 ? <span className="fi-row__files">{filesLabel(it.files.length)}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
            {more ? (
              <div className="fi-more">
                <Button variant="outline" block busy={moreState === 'loading'} onClick={showMore} data-testid="act-more-inbox">
                  {moreState === 'loading' ? 'Loading' : 'Show more'}
                </Button>
                {moreState === 'error' ? (
                  <p className="fi-error" role="alert">
                    Could not load more. Try again.
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </Screen>
  );
}

function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <Card className="fi-card">
      <p className="fi-error" role="alert">
        Could not load the feedback. Check the connection and try again.
      </p>
      <Button variant="outline" onClick={onRetry} data-testid="act-retry-inbox">
        Try again
      </Button>
    </Card>
  );
}

function Message({ item, save }: { item: InboxItem; save: SaveFile }) {
  const mailto = mailtoOf(item);
  const text = item.text || textOfDoc(item.docJson);
  return (
    <Card className="fi-card fi-message" data-testid="inbox-message">
      <article aria-label={item.subject || 'No subject'} className="fi-article">
        <p className="fi-from">
          <span className="fi-from__name">{item.senderName || 'Someone'}</span>
          {item.senderEmail ? (
            mailto ? (
              <a className="fi-from__email" href={mailto} data-testid="inbox-mailto">
                {item.senderEmail}
              </a>
            ) : (
              <span className="fi-from__email">{item.senderEmail}</span>
            )
          ) : null}
          {item.senderEmail && !item.senderEmailVerified ? (
            <Chip tone="sun" data-testid="inbox-unverified">
              not verified
            </Chip>
          ) : null}
        </p>
        <p className="fi-when">
          <time dateTime={item.sentAtMs ? new Date(item.sentAtMs).toISOString() : undefined}>{sentLabel(item.sentAtMs)}</time>
        </p>
        <h2 className="fi-subject">{item.subject || 'No subject'}</h2>
        {text ? (
          <p className="fi-text" data-testid="inbox-text">
            {text}
          </p>
        ) : (
          <p className="fi-fine">No text.</p>
        )}
        {item.files.length > 0 ? (
          <ul className="fi-files" aria-label="Files">
            {item.files.map((f, k) => (
              <li key={k}>
                <FileRow id={item.id} index={k} file={f} save={save} />
              </li>
            ))}
          </ul>
        ) : null}
        {item.appVersion || item.userAgent ? (
          <p className="fi-fine" data-testid="inbox-meta">
            {item.appVersion ? `Version ${item.appVersion}` : null}
            {item.appVersion && item.userAgent ? ' · ' : null}
            {item.userAgent}
          </p>
        ) : null}
      </article>
    </Card>
  );
}

function FileRow({ id, index, file, save }: { id: string; index: number; file: InboxFile; save: SaveFile }) {
  const { store } = useServices();
  const [state, setState] = useState<'idle' | 'working' | 'error' | 'unreadable'>(() => (fileShapeOk(file) ? 'idle' : 'unreadable'));
  // Never the stored name and type as they are: the cleaned stem, and the type and extension from the list.
  const shown = shownFile(file);
  const onSave = async () => {
    if (state === 'working' || state === 'unreadable') return;
    setState('working');
    try {
      const bytes = await readFile(store, id, index, file);
      save(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: shown.type }), shown.name);
      setState('idle');
    } catch (e) {
      setState(e instanceof UnreadableFile ? 'unreadable' : 'error');
    }
  };
  return (
    <div className="fi-file" data-testid={`inbox-file-${index}`}>
      <span className="fi-file__main">
        <span className="fi-file__name">{shown.name}</span>
        {state === 'unreadable' ? (
          <span className="fi-file__bad">This file could not be read.</span>
        ) : (
          <span className="fi-file__size">{sizeLabel(file.bytes)}</span>
        )}
      </span>
      {state === 'unreadable' ? null : (
        <Button variant="outline" busy={state === 'working'} onClick={onSave} data-testid={`act-save-file-${index}`} aria-label={`Save ${shown.name}`}>
          Save
        </Button>
      )}
      {state === 'error' ? (
        <p className="fi-error fi-file__error" role="alert">
          Could not save {shown.name}. Try again.
        </p>
      ) : null}
    </div>
  );
}
