import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  ConfirmDialog,
  DemoLabel,
  Field,
  Form,
  formatDay,
  formatRs,
  HeaderBand,
  photoErrorText,
  PhotoPicker,
  PlantThumb,
  relDay,
  Screen,
  Segmented,
  Sheet,
  TextInput,
  ToastProvider,
  useToast,
} from './index';

// vitest runs from the app root (jsdom gives import.meta.url an http scheme)
const here = join(process.cwd(), 'src', 'ui');

afterEach(() => cleanup());

class PhotoTooLarge extends Error {
  name = 'PhotoTooLarge';
}
class PhotoUnreadable extends Error {
  name = 'PhotoUnreadable';
}
class PhotoCapReached extends Error {
  name = 'PhotoCapReached';
}

describe('photoErrorText', () => {
  it('maps the three photo errors to their messages', () => {
    expect(photoErrorText(new PhotoTooLarge())).toBe('This photo is too big even after shrinking. Try another.');
    expect(photoErrorText(new PhotoUnreadable())).toBe('This photo format could not be read. Take a new photo with the camera button.');
    expect(photoErrorText(new PhotoCapReached())).toBe(
      "You have reached 60 photos. To free one, remove a plant's photo, a light photo, a saved photo check or a plant request.",
    );
  });
  it('matches a class whose name is only its constructor name, and has a fallback', () => {
    class PhotoCapReached2 extends Error {}
    Object.defineProperty(PhotoCapReached2, 'name', { value: 'PhotoCapReached' });
    expect(photoErrorText(new PhotoCapReached2())).toMatch(/60 photos/);
    expect(photoErrorText(new Error('x'))).toMatch(/Try again/);
    expect(photoErrorText(null)).toMatch(/Try again/);
  });
});

describe('format helpers', () => {
  const now = new Date(2026, 11, 7, 10, 0).getTime();
  it('formatDay', () => {
    expect(formatDay(new Date(2026, 11, 6, 23, 59).getTime())).toBe('6 Dec');
    expect(formatDay(new Date(2027, 0, 1).getTime())).toBe('1 Jan');
  });
  it('relDay', () => {
    expect(relDay(new Date(2026, 11, 7, 22, 0).getTime(), now)).toBe('today');
    expect(relDay(new Date(2026, 11, 9, 1, 0).getTime(), now)).toBe('in 2 days');
    expect(relDay(new Date(2026, 11, 4, 23, 0).getTime(), now)).toBe('3 days ago');
    expect(relDay(new Date(2026, 11, 8).getTime(), now)).toBe('tomorrow');
    expect(relDay(new Date(2026, 11, 6).getTime(), now)).toBe('yesterday');
  });
  it('formatRs', () => {
    expect(formatRs(12000)).toBe('Rs 120');
    expect(formatRs(125000)).toBe('Rs 1,250');
    expect(formatRs(9950)).toBe('Rs 99.50');
  });
});

describe('components', () => {
  it('Screen carries the screen test id', () => {
    render(<Screen name="garden">hi</Screen>);
    expect(screen.getByTestId('screen-garden').textContent).toBe('hi');
  });

  it('HeaderBand shows title and line, and no menu button outside the shell', () => {
    render(<HeaderBand title="2 to do" line="Two want a minute of you." pill="Winter" />);
    expect(screen.getByRole('heading', { name: '2 to do' })).toBeTruthy();
    expect(screen.getByText('Two want a minute of you.')).toBeTruthy();
    expect(screen.queryByTestId('menu-open')).toBeNull();
  });

  it('Form submits through the keyboard and TextInput carries enterkeyhint', () => {
    const onSubmit = vi.fn();
    render(
      <Form onSubmit={onSubmit}>
        <Field label="City" hint="Type a few letters">
          <TextInput enterKeyHint="search" data-testid="city" />
        </Field>
      </Form>,
    );
    const input = screen.getByTestId('city');
    expect(input.getAttribute('enterkeyhint')).toBe('search');
    expect(screen.getByLabelText('City')).toBe(input);
    fireEvent.submit(input.closest('form')!);
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('TextInput scrolls itself into view on focus', () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    render(<TextInput data-testid="t" />);
    const el = screen.getByTestId('t');
    el.scrollIntoView = spy;
    fireEvent.focus(el);
    vi.advanceTimersByTime(400);
    expect(spy).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('Button main variant and busy state', () => {
    render(
      <Button variant="main" busy data-testid="b">
        Save
      </Button>,
    );
    const b = screen.getByTestId('b') as HTMLButtonElement;
    expect(b.className).toContain('ui-btn--main');
    expect(b.disabled).toBe(true);
  });

  it('Segmented reports the picked value', () => {
    const onChange = vi.fn();
    render(<Segmented label="Status" value="have" onChange={onChange} options={[{ value: 'have', label: 'Have' }, { value: 'planned', label: 'Planned' }]} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Planned' }));
    expect(onChange).toHaveBeenCalledWith('planned');
  });

  it('Sheet and ConfirmDialog open, close and confirm', () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const { rerender } = render(
      <Sheet open onClose={onClose} title="Add">
        body
      </Sheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
    rerender(<ConfirmDialog open title="Remove?" onConfirm={onConfirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByTestId('act-confirm'));
    expect(onConfirm).toHaveBeenCalled();
    rerender(<ConfirmDialog open={false} title="Remove?" onConfirm={onConfirm} onCancel={() => {}} />);
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
  });

  it('PhotoPicker accepts phone image types and hands back the file', () => {
    const onPick = vi.fn();
    render(<PhotoPicker onPick={onPick} />);
    const cam = screen.getByTestId('input-camera-photo') as HTMLInputElement;
    const lib = screen.getByTestId('input-library-photo') as HTMLInputElement;
    expect(cam.accept).toBe('image/jpeg,image/png,image/webp,image/*');
    expect(cam.getAttribute('capture')).toBe('environment');
    expect(lib.hasAttribute('capture')).toBe(false);
    const file = new File(['x'], 'leaf.jpg', { type: 'image/jpeg' });
    fireEvent.change(lib, { target: { files: [file] } });
    expect(onPick).toHaveBeenCalledWith(file);
  });

  it('PlantThumb shows the thumb or a drawn leaf', () => {
    const { container, rerender } = render(<PlantThumb thumb="data:image/jpeg;base64,AAAA" alt="Money plant" />);
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('Money plant');
    rerender(<PlantThumb />);
    expect(container.querySelector('svg')).toBeTruthy();
  });

  it('useToast shows a message', () => {
    function Saver() {
      const t = useToast();
      return (
        <button type="button" onClick={() => t.show('Saved')}>
          go
        </button>
      );
    }
    render(
      <ToastProvider>
        <Saver />
      </ToastProvider>,
    );
    act(() => fireEvent.click(screen.getByText('go')));
    expect(screen.getByTestId('toast').textContent).toBe('Saved');
  });
});

describe('the Demo data label (phone-3, wave 11 note)', () => {
  it('is a button that opens a sheet with Leave the demo and Reset demo', async () => {
    const onLeave = vi.fn();
    let finish!: () => void;
    const onReset = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<DemoLabel onLeave={onLeave} onReset={onReset} />);
    const label = screen.getByTestId('demo-label');
    expect(label.tagName).toBe('BUTTON');
    expect(label.textContent).toBe('Demo data');
    expect(screen.queryByTestId('demo-sheet')).toBeNull();
    fireEvent.click(label);
    expect(screen.getByTestId('demo-sheet').textContent).toContain('You are looking at sample data.');
    fireEvent.click(screen.getByTestId('act-reset-demo-data'));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect((screen.getByTestId('act-reset-demo-data') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => finish());
    expect(screen.queryByTestId('demo-sheet')).toBeNull();
    fireEvent.click(label);
    fireEvent.click(screen.getByTestId('act-leave-demo'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('sits in the room kept for it and scrolls away with the page, so it never floats over content', () => {
    const css = readFileSync(join(here, 'ui.css'), 'utf8');
    const rule = (sel: string) => css.match(new RegExp(`\\n${sel.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.ui-demo')).toMatch(/position: absolute/);
    expect(rule('.ui-demo')).toMatch(/height: var\(--demo-gap\)/);
    expect(rule('.ui-demo__pill')).toMatch(/min-height: var\(--tap\)/);
    // The sticky top bar lets its demo strip slide off once stuck.
    expect(rule('.ui-topbar')).toMatch(/top: calc\(-1 \* var\(--demo-gap\)\)/);
    const shell = readFileSync(join(process.cwd(), 'src', 'app', 'shell.css'), 'utf8');
    expect(shell).toMatch(/\.app\[data-demo\] \{ --demo-gap: 44px; \}/);
  });
});

describe('the header at 360 px (wave 6 note)', () => {
  it('the pill takes the room the menu button leaves, and the line stops short of the yellow circle', () => {
    const css = readFileSync(join(here, 'ui.css'), 'utf8');
    const pill = css.match(/\n\.ui-band__pill \{([^}]*)\}/)?.[1] ?? '';
    expect(pill).toMatch(/max-width: calc\(100% - var\(--tap\) - var\(--sp-2\)\)/);
    expect(pill).toMatch(/white-space: nowrap/);
    // At 360 px the band's content box is 320 px and the yellow circle starts 232 px in.
    const line = css.match(/\n\.ui-band__line \{([^}]*)\}/)?.[1] ?? '';
    expect(line).toMatch(/max-width: min\(250px, calc\(100% - 96px\)\)/);
    expect(320 - 96).toBeLessThanOrEqual(232);
  });

  it('HeaderBand shows the pill beside the menu button in one bar', () => {
    render(<HeaderBand title="3 to do" line="Two want a minute of you." pill="Gurugram · Winter · Tue 8 Dec" />);
    const bar = document.querySelector('.ui-band__bar')!;
    expect(bar.querySelector('.ui-band__pill')!.textContent).toBe('Gurugram · Winter · Tue 8 Dec');
  });
});

describe('tokens (R-37)', () => {
  const css = readFileSync(join(here, 'tokens.css'), 'utf8');
  it('holds mock D values', () => {
    // The values are read from the mock itself, so no colour literal sits in this file.
    const mock = readFileSync(join(here, '..', '..', 'docs', 'mocks', 'd-mix.html'), 'utf8');
    const root = mock.slice(mock.indexOf(':root'), mock.indexOf('}', mock.indexOf(':root')));
    const pairs = [...root.matchAll(/(--[a-z0-9-]+):\s*([^;\s]+);/g)].map((m) => [m[1]!, m[2]!] as const);
    expect(pairs.length).toBe(18);
    for (const [k, v] of pairs) expect(css).toMatch(new RegExp(`${k}:\\s*${v};`));
  });
  it('is one light set', () => {
    expect(css).not.toMatch(/prefers-color-scheme/);
    expect(css).toMatch(/color-scheme:\s*light/);
  });
  it('no colour literal outside tokens.css in src/ui and src/app', () => {
    const roots = [here, join(here, '..', 'app')];
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|css)$/.test(f) && f !== 'tokens.css' && !/\.test\.tsx?$/.test(f)) {
          readFileSync(p, 'utf8')
            .split('\n')
            .forEach((line, i) => {
              if (/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(line)) bad.push(`${p}:${i + 1}`);
            });
        }
      }
    };
    roots.forEach(walk);
    expect(bad).toEqual([]);
  });
});

describe('a toast clears the bottom actions (phone-r2-1)', () => {
  // jsdom lays nothing out: each bar gets a fixed position and a measured box, as on a 390 x 844 phone.
  function fixedBar(className: string, top: number, height: number) {
    const el = document.createElement(className === 'light-fab' || className === 'garden-fab' ? 'button' : 'div');
    el.className = className;
    el.style.position = 'fixed';
    el.getBoundingClientRect = () => ({ top, bottom: top + height, height, left: 0, right: 390, width: 390, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(el);
    return el;
  }
  function Shower({ text }: { text: string }) {
    const t = useToast();
    return (
      <button type="button" onClick={() => t.show(text)}>
        go
      </button>
    );
  }
  afterEach(() => {
    for (const el of document.querySelectorAll('.vis-bar, .light-fab, .garden-fab')) el.remove();
  });

  it('rises above the photo bar on Photo help ("Photo check removed." over Choose from photos)', () => {
    const vh = window.innerHeight;
    fixedBar('vis-bar', vh - 64 - 150, 150);
    render(
      <ToastProvider>
        <Shower text="Photo check removed." />
      </ToastProvider>,
    );
    act(() => fireEvent.click(screen.getByText('go')));
    const host = screen.getByTestId('toast-host');
    expect(host.style.getPropertyValue('--toast-bottom')).toBe(`${64 + 150 + 12}px`);
  });

  it('rises above Add a light photo and Add a plant, and measures a bar that mounts after the toast', async () => {
    const vh = window.innerHeight;
    render(
      <ToastProvider>
        <Shower text="Removed Goldie." />
      </ToastProvider>,
    );
    act(() => fireEvent.click(screen.getByText('go')));
    const host = screen.getByTestId('toast-host');
    expect(host.style.getPropertyValue('--toast-bottom')).toBe('');
    // Garden mounts after the toast was raised on the plant screen.
    fixedBar('garden-fab', vh - 64 - 16 - 52, 52);
    await act(async () => new Promise((r) => setTimeout(r, 350)));
    expect(host.style.getPropertyValue('--toast-bottom')).toBe(`${64 + 16 + 52 + 12}px`);
  });

  it('skips a bar that sits in the page flow (a short screen) and one that is not shown', () => {
    const vh = window.innerHeight;
    const bar = fixedBar('vis-bar', vh - 300, 150);
    bar.style.position = 'static';
    fixedBar('light-fab', 0, 0);
    render(
      <ToastProvider>
        <Shower text="Light photo saved." />
      </ToastProvider>,
    );
    act(() => fireEvent.click(screen.getByText('go')));
    expect(screen.getByTestId('toast-host').style.getPropertyValue('--toast-bottom')).toBe('');
  });

  it('ui.css lifts the host over each bar without measuring, keeps the toast tappable, and leaves the plant bar to catalog.css', () => {
    const css = readFileSync(join(here, 'ui.css'), 'utf8');
    const host = css.match(/\n\.ui-toast-host \{([^}]*)\}/)?.[1] ?? '';
    expect(host).toMatch(/bottom: var\(--toast-bottom, calc\(var\(--tabbar-h\) \+ env\(safe-area-inset-bottom\) \+ var\(--toast-lift, 0px\) \+ var\(--sp-3\)\)\)/);
    expect(host).toMatch(/pointer-events: none/);
    expect(css).toMatch(/body:has\(\.light-fab\) \.ui-toast-host,\s*body:has\(\.garden-fab\) \.ui-toast-host \{ --toast-lift: calc\(52px \+ var\(--sp-4\)\); \}/);
    expect(css).toMatch(/body:has\(\.vis-bar\) \.ui-toast-host \{ --toast-lift: 160px; \}/);
    const toast = css.match(/\n\.ui-toast \{([^}]*)\}/)?.[1] ?? '';
    expect(toast).toMatch(/pointer-events: auto/);
    const catalog = readFileSync(join(process.cwd(), 'src', 'catalog', 'ui', 'catalog.css'), 'utf8');
    expect(catalog).toMatch(/body:has\(\.cat-bar\) \.ui-toast-host \{ bottom:/);
  });
});
