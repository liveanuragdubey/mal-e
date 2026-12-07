import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  ConfirmDialog,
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
