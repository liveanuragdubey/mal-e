// Shared components. Colours come only from tokens.css (through ui.css classes); no literal here.
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ChangeEvent,
  type HTMLAttributes,
  type FormEvent,
  type FormHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { PhotoSquare } from '../domain/types';
import { IconBack, IconCamera, IconClose, IconImage, IconLeaf, IconMenu } from './icons';
import { SquarePicker } from './SquarePicker';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/* ---------- the menu hook-up: the shell provides it, top-level bars show the button ---------- */

export const MenuContext = createContext<(() => void) | null>(null);

export function MenuButton({ onHeader = false }: { onHeader?: boolean }) {
  const open = useContext(MenuContext);
  if (!open) return null;
  return (
    <button type="button" className={cx('ui-iconbtn', onHeader && 'ui-iconbtn--header')} aria-label="Menu" data-testid="menu-open" onClick={open}>
      <IconMenu />
    </button>
  );
}

/* ---------- screen frame ---------- */

export function Screen({ name, children, className, bare = false }: { name: string; children: ReactNode; className?: string; bare?: boolean }) {
  return (
    <main className={cx('ui-screen', bare && 'ui-screen--bare', className)} data-testid={`screen-${name}`}>
      {children}
    </main>
  );
}

export function TopBar({ title, back, menu = !back, right }: { title: ReactNode; back?: () => void; menu?: boolean; right?: ReactNode }) {
  return (
    <header className="ui-topbar">
      <div className="ui-topbar__side">
        {back ? (
          <IconButton label="Back" onClick={back} data-testid="act-go-back">
            <IconBack />
          </IconButton>
        ) : menu ? (
          <MenuButton />
        ) : null}
      </div>
      <h1 className="ui-topbar__title">{title}</h1>
      <div className="ui-topbar__side ui-topbar__side--right">{right}</div>
    </header>
  );
}

/** The green band of mock D with its round shapes, a title and a line. */
export function HeaderBand({ title, line, pill, menu = true, children }: { title: ReactNode; line?: ReactNode; pill?: ReactNode; menu?: boolean; children?: ReactNode }) {
  return (
    <header className="ui-band">
      <span className="ui-band__shape ui-band__shape--1" aria-hidden="true" />
      <span className="ui-band__shape ui-band__shape--2" aria-hidden="true" />
      <span className="ui-band__shape ui-band__shape--3" aria-hidden="true" />
      <div className="ui-band__bar">
        {menu ? <MenuButton onHeader /> : <span />}
        {pill ? <span className="ui-band__pill">{pill}</span> : null}
      </div>
      <h1 className="ui-band__title">{title}</h1>
      {line ? <p className="ui-band__line">{line}</p> : null}
      {children}
    </header>
  );
}

/* ---------- buttons ---------- */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'main' | 'outline' | 'plain' | 'danger'; block?: boolean; busy?: boolean };

export function Button({ variant = 'outline', block, busy, className, children, type = 'button', disabled, ...rest }: BtnProps) {
  return (
    <button type={type} className={cx('ui-btn', `ui-btn--${variant}`, block && 'ui-btn--block', className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Spinner small /> : null}
      {children}
    </button>
  );
}

export function IconButton({ label, className, children, type = 'button', ref, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button ref={ref} type={type} className={cx('ui-iconbtn', className)} aria-label={label} title={label} {...rest}>
      {children}
    </button>
  );
}

/* ---------- surfaces and labels ---------- */

export function Card({ children, className, ...rest }: { children: ReactNode; className?: string } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx('ui-card', className)} {...rest}>
      {children}
    </div>
  );
}

type Tone = 'sun' | 'pink' | 'leaf';

export function Chip({ tone = 'leaf', selected, onClick, children, ...rest }: { tone?: Tone; selected?: boolean; onClick?: () => void; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'onClick'>) {
  if (onClick) {
    return (
      <button type="button" className={cx('ui-chip', `ui-chip--${tone}`, 'ui-chip--tap', selected && 'ui-chip--on')} aria-pressed={selected} onClick={onClick} {...rest}>
        {children}
      </button>
    );
  }
  return (
    <span className={cx('ui-chip', `ui-chip--${tone}`)} {...rest}>
      {children}
    </span>
  );
}

export function Badge({ tone = 'sun', children, label }: { tone?: Tone; children: ReactNode; label?: string }) {
  return (
    <span className={cx('ui-badge', `ui-badge--${tone}`)} aria-label={label}>
      {children}
    </span>
  );
}

export function Segmented<T extends string>({ options, value, onChange, label }: { options: { value: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={cx('ui-seg__opt', o.value === value && 'ui-seg__opt--on')} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- overlays ---------- */

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [open, onClose]);
}

function Portal({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}

/** A bottom sheet, kept to the app column on wide screens. */
export function Sheet({ open, onClose, title, children, testId }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; testId?: string }) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <Portal>
      <div className="ui-scrim" onClick={onClose} />
      <section className="ui-sheet" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined} data-testid={testId}>
        <div className="ui-sheet__head">
          {title ? <h2 className="ui-sheet__title">{title}</h2> : <span />}
          <IconButton label="Close" onClick={onClose}>
            <IconClose />
          </IconButton>
        </div>
        <div className="ui-sheet__body">{children}</div>
      </section>
    </Portal>
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel = 'Yes',
  cancelLabel = 'Cancel',
  danger,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: ReactNode;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEscape(open, onCancel);
  if (!open) return null;
  return (
    <Portal>
      <div className="ui-scrim" onClick={onCancel} />
      <div className="ui-dialog" role="alertdialog" aria-modal="true" data-testid="confirm-dialog">
        <h2 className="ui-dialog__title">{title}</h2>
        {body ? <div className="ui-dialog__body">{body}</div> : null}
        <div className="ui-dialog__actions">
          <Button onClick={onCancel} data-testid="act-cancel-confirm">
            {cancelLabel}
          </Button>
          <Button variant={danger ? 'danger' : 'main'} onClick={onConfirm} data-testid="act-confirm">
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Portal>
  );
}

/* ---------- form entries ---------- */

/**
 * Wraps entries so the keyboard's Go or Done submits. A submit stops here: React passes events up its
 * own tree, through portals, so without this a form in a Sheet would also submit the form around the
 * Sheet's opener.
 */
export function Form({ onSubmit, children, className, ...rest }: Omit<FormHTMLAttributes<HTMLFormElement>, 'onSubmit'> & { onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      className={cx('ui-form', className)}
      noValidate
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        // A plain <form> rendered inside this one (through a portal) is not ours to submit.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        e.stopPropagation();
        onSubmit();
      }}
      {...rest}
    >
      {children}
    </form>
  );
}

const FieldCtx = createContext<{ id: string; describedBy?: string } | null>(null);

export function Field({ label, hint, error, children }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <FieldCtx.Provider value={{ id, describedBy }}>
      <div className="ui-field">
        <label className="ui-field__label" htmlFor={id}>
          {label}
        </label>
        {children}
        {hint ? (
          <p className="ui-field__hint" id={hintId}>
            {hint}
          </p>
        ) : null}
        {error ? (
          <p className="ui-field__error" id={errId} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </FieldCtx.Provider>
  );
}

/** Keyboards take a moment to open; scroll once it has, so the entry is not hidden behind it. */
function scrollIntoViewSoon(el: HTMLElement) {
  window.setTimeout(() => {
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, 300);
}

type EnterHint = 'go' | 'search' | 'done' | 'next' | 'send' | 'enter' | 'previous';

/* What the keyboard's Enter key does, by the label it shows (enterKeyHint):
   - search: shows the results below the field. Nothing is submitted; the field lets go of the keyboard.
   - next, previous: moves to the next (or previous) entry of the same form. Nothing is submitted. With no
     entry after it in its form, Next puts the keyboard away (s54): a field that says next never publishes
     a post or a space the person is still filling in.
   - go, done, send, enter on a one-line entry: submits the form once, through its submit button, the
     way a browser does (nothing when that button is disabled, for example while it is busy).
   - TextArea: the key says enter (return) by default and Enter adds a line (s54). With send, Enter submits
     once, with trailing blank lines trimmed, and Shift+Enter adds a line. A TextArea takes no other label,
     so its key never claims Done while it only adds a line. */

const NOT_TYPED = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'checkbox', 'radio', 'range', 'color']);
/** Input types that stop a form with no submit button from submitting on Enter when there are two or more. */
const BLOCKS_IMPLICIT = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'date', 'month', 'week', 'time', 'datetime-local', 'number']);

type Entry = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isEntry(el: Element): el is Entry {
  if (el.closest('[hidden],[inert]')) return false;
  if (el instanceof HTMLInputElement) return !NOT_TYPED.has(el.type) && !el.disabled && !el.readOnly && el.tabIndex >= 0;
  if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly && el.tabIndex >= 0;
  if (el instanceof HTMLSelectElement) return !el.disabled && el.tabIndex >= 0;
  return false;
}

/** The entry after (or before) `from` in its form, in page order. */
function siblingEntry(from: Entry, step: 1 | -1): Entry | null {
  const form = from.form;
  if (!form) return null;
  const all = Array.from(form.elements).filter(isEntry);
  const i = all.indexOf(from);
  return i < 0 ? null : (all[i + step] ?? null);
}

function defaultButton(form: HTMLFormElement): HTMLButtonElement | HTMLInputElement | null {
  for (const el of Array.from(form.elements)) {
    if (el instanceof HTMLButtonElement && el.type === 'submit') return el;
    if (el instanceof HTMLInputElement && (el.type === 'submit' || el.type === 'image')) return el;
  }
  return null;
}

/** Submits once, as a browser does for Enter: through the default button, and never past a disabled one. */
function submitFromEnter(form: HTMLFormElement, fromTextArea: boolean) {
  const btn = defaultButton(form);
  if (btn) {
    if (!btn.disabled) form.requestSubmit(btn);
    return;
  }
  if (!fromTextArea) {
    const blocking = Array.from(form.elements).filter((el) => el instanceof HTMLInputElement && BLOCKS_IMPLICIT.has(el.type));
    if (blocking.length > 1) return;
  }
  form.requestSubmit();
}

function isPlainEnter(e: ReactKeyboardEvent) {
  return e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.altKey && !e.ctrlKey && !e.metaKey;
}

/** Drops blank lines (and the spaces on them) from the end of a message. */
function trimTrailingBlankLines(v: string): string {
  return v.replace(/(?:\r?\n[^\S\r\n]*)+$/, '').replace(/^[^\S\r\n]+$/, '');
}

/** Sets a field's value as typing would, so React's onChange sees it before the submit runs. */
function setValueNow(el: HTMLTextAreaElement, v: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
  flushSync(() => {
    if (setter) setter.call(el, v);
    else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export function TextInput({ enterKeyHint = 'done', className, onFocus, onKeyDown, ref, id, ...rest }: InputHTMLAttributes<HTMLInputElement> & { enterKeyHint?: EnterHint; ref?: Ref<HTMLInputElement> }) {
  const f = useContext(FieldCtx);
  return (
    <input
      ref={ref}
      id={id ?? f?.id}
      aria-describedby={f?.describedBy}
      className={cx('ui-input', className)}
      enterKeyHint={enterKeyHint}
      onFocus={(e) => {
        scrollIntoViewSoon(e.currentTarget);
        onFocus?.(e);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || !isPlainEnter(e)) return;
        const el = e.currentTarget;
        if (enterKeyHint === 'search') {
          e.preventDefault();
          el.blur();
        } else if (enterKeyHint === 'next' || enterKeyHint === 'previous') {
          e.preventDefault();
          const to = siblingEntry(el, enterKeyHint === 'next' ? 1 : -1);
          if (to) to.focus();
          else el.blur();
        } else if (el.form && !e.shiftKey) {
          e.preventDefault();
          submitFromEnter(el.form, false);
        }
      }}
      {...rest}
    />
  );
}

/** What a TextArea's key may say: return (a new line) or send (submit). */
export type TextAreaHint = 'enter' | 'send';

export function TextArea({ enterKeyHint = 'enter', className, onFocus, onKeyDown, ref, id, rows = 4, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { enterKeyHint?: TextAreaHint; ref?: Ref<HTMLTextAreaElement> }) {
  const f = useContext(FieldCtx);
  return (
    <textarea
      ref={ref}
      id={id ?? f?.id}
      aria-describedby={f?.describedBy}
      rows={rows}
      className={cx('ui-input', 'ui-textarea', className)}
      enterKeyHint={enterKeyHint}
      onFocus={(e) => {
        scrollIntoViewSoon(e.currentTarget);
        onFocus?.(e);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || enterKeyHint !== 'send' || e.shiftKey || !isPlainEnter(e)) return;
        const el = e.currentTarget;
        const form = el.form;
        if (!form) return;
        e.preventDefault();
        const trimmed = trimTrailingBlankLines(el.value);
        if (trimmed !== el.value) setValueNow(el, trimmed);
        submitFromEnter(form, true);
      }}
      {...rest}
    />
  );
}

export function Select({ options, className, id, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { options: { value: string; label: string }[] }) {
  const f = useContext(FieldCtx);
  return (
    <select id={id ?? f?.id} aria-describedby={f?.describedBy} className={cx('ui-input', 'ui-select', className)} {...rest}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/* ---------- content pieces ---------- */

export function EmptyState({ title, body, action, testId }: { title: ReactNode; body?: ReactNode; action?: ReactNode; testId?: string }) {
  return (
    <div className="ui-empty" data-testid={testId}>
      <div className="ui-empty__art" aria-hidden="true">
        <IconLeaf size={40} />
      </div>
      <h2 className="ui-empty__title">{title}</h2>
      {body ? <p className="ui-empty__body">{body}</p> : null}
      {action ? <div className="ui-empty__action">{action}</div> : null}
    </div>
  );
}

export function Avatar({ name, url, size = 40 }: { name: string; url?: string; size?: number }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('') || '?';
  return (
    <span className="ui-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }} aria-label={name} role="img">
      {url ? <img src={url} alt="" width={size} height={size} referrerPolicy="no-referrer" /> : initials}
    </span>
  );
}

const TILE_TONES = ['leaf', 'sun', 'pink', 'leaf2'] as const;

/** Stored thumbs are drawn only when they are image data URLs, so a stored web address never loads. */
function isImageData(v: string | null | undefined): v is string {
  return typeof v === 'string' && v.startsWith('data:image/');
}

/** A picture shipped with the app: a path on this site, never another host. */
function isAppPath(v: string | null | undefined): v is string {
  return typeof v === 'string' && /^\/(?![/\\])/.test(v);
}

/**
 * A plant's thumbnail, or a drawn leaf on a pastel tile. `thumb` is a stored thumbnail and shows only
 * when it is a `data:image/` URL. `src` is a picture shipped with the app (a catalogue photo), a path
 * on this site.
 */
export function PlantThumb({ thumb, src, alt = '', size = 48, seed }: { thumb?: string | null; src?: string | null; alt?: string; size?: number; seed?: string }) {
  let n = 0;
  for (const ch of seed ?? '') n = (n + ch.charCodeAt(0)) % TILE_TONES.length;
  const shown = isImageData(thumb) ? thumb : isAppPath(src) ? src : null;
  return (
    <span className={cx('ui-thumb', `ui-thumb--${TILE_TONES[n]}`)} style={{ width: size, height: size }}>
      {shown ? <img src={shown} alt={alt} width={size} height={size} /> : <IconLeaf size={Math.round(size * 0.62)} />}
    </span>
  );
}

export const PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/*';

/** An object URL for a picked file, or nothing where the page cannot make one (jsdom). */
function objectUrl(file: Blob): string | null {
  return typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
}

/**
 * Camera or library; hands back the picked file as a Blob. With `chooseSquare` (wave 26) a picked file
 * first opens the square chooser, and `onPick(file, square)` runs after "Use this square"; closing the
 * chooser cancels the pick. Without it, `onPick(file)` runs at once.
 */
export function PhotoPicker({
  onPick,
  disabled,
  cameraLabel = 'Take a photo',
  libraryLabel = 'Choose from photos',
  testId = 'photo',
  chooseSquare,
}: {
  onPick: (file: Blob, square?: PhotoSquare) => void;
  disabled?: boolean;
  cameraLabel?: string;
  libraryLabel?: string;
  testId?: string;
  chooseSquare?: boolean;
}) {
  const cam = useRef<HTMLInputElement>(null);
  const lib = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ file: Blob; url: string | null } | null>(null);
  const url = useRef<string | null>(null);
  const drop = () => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    setPending(null);
  };
  // An unmount while choosing lets go of the picked file's URL.
  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current);
    },
    [],
  );
  const take = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (chooseSquare) {
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = objectUrl(file);
      setPending({ file, url: url.current });
    } else onPick(file);
  };
  const use = (square: PhotoSquare) => {
    const file = pending?.file;
    drop();
    if (file) onPick(file, square);
  };
  return (
    <div className="ui-picker">
      <Button variant="main" disabled={disabled} onClick={() => cam.current?.click()} data-testid={`act-take-${testId}`}>
        <IconCamera /> {cameraLabel}
      </Button>
      <Button disabled={disabled} onClick={() => lib.current?.click()} data-testid={`act-choose-${testId}`}>
        <IconImage /> {libraryLabel}
      </Button>
      <input ref={cam} className="ui-visually-hidden" type="file" accept={PHOTO_ACCEPT} capture="environment" tabIndex={-1} aria-hidden="true" onChange={take} data-testid={`input-camera-${testId}`} />
      <input ref={lib} className="ui-visually-hidden" type="file" accept={PHOTO_ACCEPT} tabIndex={-1} aria-hidden="true" onChange={take} data-testid={`input-library-${testId}`} />
      {chooseSquare ? <SquarePicker open={pending !== null} src={pending?.url} onUse={use} onClose={drop} /> : null}
    </div>
  );
}

/** Copy for the demo sheet. */
export const DEMO_SHEET_TEXT = 'You are looking at sample data.';
export const DEMO_SHEET_FINE = 'Leave the demo to sign in with your own account. Reset demo puts the sample garden back as it started.';

/**
 * The "Demo data" label: a button at the top of the column, in the room the shell keeps free for it,
 * so it scrolls away with the page and covers nothing. It opens a sheet with Leave the demo and
 * Reset demo. The shell passes the two actions; Reset is left out when there is no demo store.
 */
export function DemoLabel({ onLeave, onReset, inert }: { onLeave: () => void; onReset?: () => Promise<void>; inert?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = () => setOpen(false);
  async function reset() {
    if (!onReset) return;
    setBusy(true);
    try {
      await onReset();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="ui-demo" inert={inert || undefined}>
        <button type="button" className="ui-demo__pill" aria-haspopup="dialog" onClick={() => setOpen(true)} data-testid="demo-label">
          Demo data
        </button>
      </div>
      <Sheet open={open} onClose={close} title="Demo data" testId="demo-sheet">
        <p className="ui-demo__text">{DEMO_SHEET_TEXT}</p>
        <p className="ui-demo__fine">{DEMO_SHEET_FINE}</p>
        <Button variant="main" block onClick={onLeave} data-testid="act-leave-demo">
          Leave the demo
        </Button>
        {onReset ? (
          <Button block busy={busy} disabled={busy} onClick={() => void reset()} data-testid="act-reset-demo-data">
            Reset demo
          </Button>
        ) : null}
      </Sheet>
    </>
  );
}

export function Spinner({ small, label = 'Loading' }: { small?: boolean; label?: string }) {
  return <span className={cx('ui-spinner', small && 'ui-spinner--small')} role="status" aria-label={label} />;
}
