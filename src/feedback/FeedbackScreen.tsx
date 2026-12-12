// The Feedback page at /feedback, opened from Settings, Feedback, Write (R-55). A port of Orenda's
// FeedbackScreen in Mal-E's look: a subject, a formatted message, up to three files, Send. The draft is
// kept on this phone, a send that fails keeps the message, and a retry is never stored twice.
// In the demo nothing goes over the network: Send keeps the message in the demo's own store.

import { Suspense, lazy, useCallback, useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useServices } from '../data/core/services';
import { APP_VERSION } from '../settings/version';
import { Button, Card, Field, Form, Screen, TextInput, TopBar } from '../ui';
import { MAX_SUBJECT } from './core';
import { DEMO_SENT_LINE, keepInDemo } from './demoSend';
import { clearFeedbackDraft, draftOwner, feedbackFingerprint, feedbackSendId, readFeedbackDraft, saveFeedbackDraft } from './draft';
import { ACCEPT, MAX_FILES, MAX_TOTAL_BYTES, prepareFile, sizeLabel, type Attachment, type ImageReader } from './files';
import { EditorBoundary, FallbackEditor } from './PlainEditor';
import {
  FEEDBACK_URL,
  NO_NETWORK_LINE,
  OFFLINE_REASON,
  REFUSED_REASON,
  SEND_TIMEOUT_MS,
  SETUP_REASON,
  TIMEOUT_REASON,
  checkConfigured,
  hasText,
  sendFeedback,
  type Configured,
  type FeedbackMeta,
} from './send';
import './feedback.css';

interface EditorAreaProps {
  initial: unknown;
  onChange: (doc: unknown) => void;
  disabled?: boolean;
  labelledBy: string;
}

// The formatting editor is a separate chunk. If it cannot load (an old tab after a deploy, a page the
// service worker does not control yet), the plain editor from the main bundle stands in.
const Editor = lazy<ComponentType<EditorAreaProps>>(() => import('./Editor').catch(() => ({ default: FallbackEditor })));

export type FeedbackScreenProps = {
  /** For tests: the function's address. */
  url?: string;
  /** For tests: how pictures are opened and re-encoded. */
  readImage?: ImageReader;
};

type Config = 'checking' | Configured;
type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent'; demo: boolean } | { kind: 'error'; reason: string };

export const INTRO_LINE = 'Ideas, problems, anything.';
export const SENT_LINE = 'Sent. Thank you.';
export const SETUP_TITLE = 'Feedback is being set up';
export const SETUP_LINE = 'Sending opens once it is connected. You can still write; your message stays on this phone.';
export const FILES_LINE = `Up to ${MAX_FILES} files, 3 MB in all. Photos and screenshots are made smaller to fit.`;

function withDemo(path: string, demo: boolean): string {
  return demo ? `${path}?demo=1` : path;
}

function metaNow(): FeedbackMeta {
  return { appVersion: APP_VERSION, userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '' };
}

export function FeedbackScreen({ url = FEEDBACK_URL, readImage }: FeedbackScreenProps = {}) {
  const services = useServices();
  const { demo, auth } = services;
  const navigate = useNavigate();
  const owner = draftOwner(demo, services.uid);

  const [config, setConfig] = useState<Config>(demo ? 'yes' : 'checking');
  const [subject, setSubject] = useState(() => readFeedbackDraft(owner).subject);
  const [doc, setDoc] = useState<unknown>(() => readFeedbackDraft(owner).doc);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [fileNote, setFileNote] = useState('');
  const [adding, setAdding] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [editorKey, setEditorKey] = useState(0);
  // What a (re)mounted editor starts from: the kept draft, or nothing after a send.
  const startDoc = useRef<unknown>(doc);
  const latestDoc = useRef<unknown>(doc);
  const inputRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);
  const messageId = useId();

  // The draft outlives the page and a reload.
  useEffect(() => {
    saveFeedbackDraft(owner, { subject, doc });
  }, [owner, subject, doc]);

  // Yes, no or unknown; unknown (no network) checks again when the phone is back online. Not in the demo.
  const recheck = useCallback(async (): Promise<Configured> => {
    if (demo) return 'yes';
    const c = await checkConfigured(url);
    setConfig(c);
    return c;
  }, [demo, url]);

  useEffect(() => {
    if (demo) return;
    let live = true;
    const run = () => {
      void checkConfigured(url).then((c) => {
        if (live) setConfig(c);
      });
    };
    run();
    window.addEventListener('online', run);
    return () => {
      live = false;
      window.removeEventListener('online', run);
    };
  }, [demo, url]);

  const used = files.reduce((s, f) => s + f.bytes, 0);
  const sending = status.kind === 'sending';
  // Unknown leaves Send on: pressing it checks again, and says "No network" if there still is none.
  const canSend = (config === 'yes' || config === 'unknown') && !sending && !adding && (hasText(doc) || subject.trim().length > 0);

  const touch = () => {
    if (status.kind === 'error') setStatus({ kind: 'idle' });
  };

  const onDocChange = (d: unknown) => {
    touch();
    latestDoc.current = d;
    setDoc(d);
  };

  const addFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    touch();
    setAdding(true);
    const notes: string[] = [];
    let current = files;
    let remaining = MAX_TOTAL_BYTES - used;
    try {
      for (const file of Array.from(list)) {
        if (current.length >= MAX_FILES) {
          notes.push(`Up to ${MAX_FILES} files can be sent; "${file.name}" was left out.`);
          continue;
        }
        try {
          const r = await prepareFile(file, remaining, readImage);
          if (r.ok) {
            current = [...current, r.attachment];
            remaining -= r.attachment.bytes;
          } else {
            notes.push(r.reason);
          }
        } catch {
          notes.push(`"${file.name}" could not be added. Try again, or send a screenshot instead.`);
        }
      }
    } finally {
      // Never leave the page on "Adding" with Send off.
      setFiles(current);
      setFileNote(notes.join(' '));
      setAdding(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const removeFile = (id: string) => {
    touch();
    setFiles((fs) => fs.filter((f) => f.id !== id));
    setFileNote('');
  };

  const succeeded = () => {
    clearFeedbackDraft();
    startDoc.current = null;
    latestDoc.current = null;
    setSubject('');
    setDoc(null);
    setFiles([]);
    setFileNote('');
    setEditorKey((k) => k + 1);
    setStatus({ kind: 'sent', demo });
  };

  const send = async () => {
    if (!canSend) return;
    setStatus({ kind: 'sending' });
    const sentSubject = subject.trim();
    const sentDoc = doc ?? { type: 'doc', content: [] };
    const meta = metaNow();

    if (demo) {
      try {
        const id = feedbackSendId(owner, feedbackFingerprint(sentSubject, sentDoc, files));
        await keepInDemo(services, { id, subject: sentSubject, doc: sentDoc, meta });
        succeeded();
      } catch {
        setStatus({ kind: 'error', reason: REFUSED_REASON });
      }
      return;
    }

    // The whole Send (the setup check, the token, the POST) ends within SEND_TIMEOUT_MS.
    const minute = new AbortController();
    const timer = setTimeout(() => minute.abort(), SEND_TIMEOUT_MS);
    const late = new Promise<'late'>((resolve) => minute.signal.addEventListener('abort', () => resolve('late')));
    try {
      // Check again before each Send: the network or the setup may have changed since the page opened.
      const c = await Promise.race([recheck(), late]);
      if (c === 'late') {
        setStatus({ kind: 'error', reason: TIMEOUT_REASON });
        return;
      }
      if (c !== 'yes') {
        setStatus({ kind: 'error', reason: c === 'no' ? SETUP_REASON : OFFLINE_REASON });
        return;
      }
      let token: string | null | 'late';
      try {
        token = await Promise.race([auth.idToken(), late]);
      } catch {
        token = null;
      }
      if (token === 'late' || minute.signal.aborted) {
        setStatus({ kind: 'error', reason: TIMEOUT_REASON });
        return;
      }
      const r = await sendFeedback({
        token,
        // The same id for an unchanged retry, a new one when the draft changed since the last try.
        id: feedbackSendId(owner, feedbackFingerprint(sentSubject, sentDoc, files)),
        subject: sentSubject,
        doc: sentDoc,
        attachments: files,
        meta,
        url,
        signal: minute.signal,
      });
      if (r.ok) {
        succeeded();
      } else {
        if (r.kind === 'setup') setConfig('no');
        setStatus({ kind: 'error', reason: r.reason });
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const writeAnother = () => {
    setStatus({ kind: 'idle' });
  };

  // Next on the subject moves to the message, whichever editor is showing.
  const subjectKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const target = messageRef.current?.querySelector<HTMLElement>('[contenteditable="true"], textarea');
    if (target) target.focus();
    else e.currentTarget.blur();
  };

  const back = () => navigate(withDemo('/settings', demo));

  if (status.kind === 'sent') {
    return (
      <Screen name="feedback">
        <TopBar title="Feedback" back={back} />
        <div className="ui-body fb-body">
          <Card className="fb-sent" data-testid="feedback-sent">
            <p className="fb-sent__title" role="status">
              {SENT_LINE}
            </p>
            {status.demo ? <p className="fb-quiet">{DEMO_SENT_LINE}</p> : null}
            <div className="fb-sent__actions">
              <Button variant="main" block onClick={writeAnother} data-testid="act-write-another">
                Write another
              </Button>
              <Link className="ui-btn ui-btn--outline ui-btn--block" to={withDemo('/settings', demo)} data-testid="act-back-settings">
                Back to Settings
              </Link>
            </div>
          </Card>
        </div>
      </Screen>
    );
  }

  return (
    <Screen name="feedback">
      <TopBar title="Feedback" back={back} />
      <Form className="ui-body fb-body" onSubmit={() => void send()} data-unsaved={files.length > 0 || sending ? '' : undefined}>
        <p className="fb-intro">{INTRO_LINE}</p>

        {config === 'no' && (
          <Card data-testid="feedback-setup">
            <p className="fb-setup-title">{SETUP_TITLE}</p>
            <p className="fb-quiet">{SETUP_LINE}</p>
          </Card>
        )}
        {config === 'unknown' && (
          <Card data-testid="feedback-offline">
            <p className="fb-setup-title">{NO_NETWORK_LINE}</p>
          </Card>
        )}

        <Card className="fb-card">
          <Field label="Subject" hint={subject.length > MAX_SUBJECT - 20 ? `${subject.length} of ${MAX_SUBJECT}` : undefined}>
            <TextInput
              type="text"
              maxLength={MAX_SUBJECT}
              value={subject}
              disabled={sending}
              enterKeyHint="next"
              autoComplete="off"
              data-testid="input-feedback-subject"
              onKeyDown={subjectKey}
              onChange={(e) => {
                touch();
                setSubject(e.target.value);
              }}
            />
          </Field>

          <div className="ui-field" ref={messageRef}>
            <p className="ui-field__label" id={messageId}>
              Message
            </p>
            <EditorBoundary key={editorKey} fallback={() => <FallbackEditor initial={latestDoc.current} labelledBy={messageId} disabled={sending} onChange={onDocChange} />}>
              <Suspense fallback={<p className="fb-quiet fb-editor-loading">Opening the editor…</p>}>
                <Editor initial={startDoc.current} labelledBy={messageId} disabled={sending} onChange={onDocChange} />
              </Suspense>
            </EditorBoundary>
          </div>
        </Card>

        <Card className="fb-card">
          <p className="ui-field__label">Files</p>
          {files.length > 0 && (
            <ul className="fb-files" aria-label="Attached files" data-testid="feedback-files">
              {files.map((f, i) => (
                <li key={f.id} className="fb-file">
                  <span className="fb-file__name">{f.name}</span>
                  <span className="fb-file__size">{sizeLabel(f.bytes)}</span>
                  <Button variant="plain" aria-label={`Remove ${f.name}`} disabled={sending} onClick={() => removeFile(f.id)} data-testid={`act-remove-file-${i}`}>
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <input
            ref={inputRef}
            className="ui-visually-hidden"
            type="file"
            multiple
            accept={ACCEPT}
            tabIndex={-1}
            aria-hidden="true"
            data-testid="input-feedback-file"
            onChange={(e) => void addFiles(e.target.files)}
          />
          <Button block disabled={sending || adding || files.length >= MAX_FILES} onClick={() => inputRef.current?.click()} data-testid="act-add-file">
            {adding ? 'Adding…' : 'Add files'}
          </Button>
          <p className="fb-quiet">{FILES_LINE}</p>
          {fileNote && (
            <p className="fb-error" role="alert" data-testid="feedback-file-note">
              {fileNote}
            </p>
          )}
        </Card>

        <div className="fb-foot">
          <p
            className={status.kind === 'error' ? 'fb-error' : 'fb-status'}
            aria-live="polite"
            role={status.kind === 'error' ? 'alert' : undefined}
            data-testid="feedback-status"
          >
            {status.kind === 'sending' ? 'Sending…' : status.kind === 'error' ? status.reason : config === 'checking' ? 'Checking the connection…' : ''}
          </p>
          <Button variant="main" block type="submit" disabled={!canSend} aria-busy={sending || undefined} data-testid="act-send-feedback">
            {sending ? 'Sending…' : 'Send'}
          </Button>
        </div>
      </Form>
    </Screen>
  );
}
