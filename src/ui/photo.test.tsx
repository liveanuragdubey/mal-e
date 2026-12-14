// Wave 26 (s62): the square chooser, PhotoPicker's chooseSquare, and the photo viewer.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PhotoSquare } from '../domain/types';
import { PhotoPicker, PhotoViewer, Sheet, SquarePicker, WholePhoto, CHANGE_SQUARE_FAILED, SQUARE_HINT } from './index';

afterEach(() => cleanup());

const file = () => new File(['400x200'], 'jade.jpg', { type: 'image/jpeg' });
const frame = () => screen.getByTestId('square-frame');
const at = () => ({ x: Number(frame().dataset.x), y: Number(frame().dataset.y), size: Number(frame().dataset.size) });

/** jsdom loads no image: give the chooser's photo a size and send its load event. */
function loadImage(w: number, h: number) {
  const img = screen.getByTestId('square-stage').querySelector('img')!;
  Object.defineProperty(img, 'naturalWidth', { value: w, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: h, configurable: true });
  fireEvent.load(img);
}

function pick(testId = 'photo') {
  fireEvent.change(screen.getByTestId(`input-library-${testId}`), { target: { files: [file()] } });
}

describe('PhotoPicker', () => {
  it('without chooseSquare hands the file back at once, as before', () => {
    const onPick = vi.fn();
    render(<PhotoPicker onPick={onPick} />);
    pick();
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick.mock.calls[0]).toHaveLength(1);
    expect(screen.queryByTestId('sheet-square')).toBeNull();
  });

  it('with chooseSquare opens the chooser and hands back the file with the chosen square', () => {
    const onPick = vi.fn();
    render(<PhotoPicker onPick={onPick} chooseSquare />);
    pick();
    expect(onPick).not.toHaveBeenCalled();
    expect(screen.getByTestId('sheet-square')).toBeTruthy();
    expect(screen.getByText('Choose the small picture')).toBeTruthy();
    expect(screen.getByText(SQUARE_HINT)).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(onPick).toHaveBeenCalledTimes(1);
    const [blob, square] = onPick.mock.calls[0]! as [Blob, PhotoSquare];
    expect(blob).toBeInstanceOf(Blob);
    // the default is the largest centred square (a square photo until the image reports its size)
    expect(square).toEqual({ x: 0, y: 0, size: 1 });
    expect(screen.queryByTestId('sheet-square')).toBeNull();
  });

  it('closing the chooser cancels the pick, by its button and by Escape', () => {
    const onPick = vi.fn();
    render(<PhotoPicker onPick={onPick} chooseSquare />);
    pick();
    fireEvent.click(screen.getByTestId('act-close-square'));
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    pick();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
  });
});

describe('SquarePicker', () => {
  function Harness({ onUse }: { onUse: (s: PhotoSquare) => void }) {
    const [open, setOpen] = useState(true);
    return <SquarePicker open={open} src="blob:jade" onUse={onUse} onClose={() => setOpen(false)} />;
  }

  it('starts as the largest centred square of a wide photo', () => {
    const onUse = vi.fn();
    render(<Harness onUse={onUse} />);
    loadImage(400, 200);
    expect(at()).toEqual({ x: 0.25, y: 0, size: 1 });
    expect(frame().style.width).toBe('50%');
    expect(frame().style.height).toBe('100%');
  });

  it('the slider resizes the frame around its centre and the arrow keys move it, inside the photo', () => {
    const onUse = vi.fn();
    render(<Harness onUse={onUse} />);
    loadImage(400, 200);
    fireEvent.change(screen.getByTestId('input-square-size'), { target: { value: '0.5' } });
    // 0.5 of 200 px is 100 px, a quarter of the width, centred: x 0.375, y 0.25
    expect(at()).toEqual({ x: 0.375, y: 0.25, size: 0.5 });
    fireEvent.keyDown(frame(), { key: 'ArrowRight' });
    fireEvent.keyDown(frame(), { key: 'ArrowDown', shiftKey: true });
    expect(at().x).toBeCloseTo(0.395);
    expect(at().y).toBeCloseTo(0.35);
    // far right and down: stopped at the edges
    for (let i = 0; i < 20; i++) fireEvent.keyDown(frame(), { key: 'ArrowRight', shiftKey: true });
    for (let i = 0; i < 20; i++) fireEvent.keyDown(frame(), { key: 'ArrowDown', shiftKey: true });
    expect(at()).toEqual({ x: 0.75, y: 0.5, size: 0.5 });
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(onUse).toHaveBeenCalledWith({ x: 0.75, y: 0.5, size: 0.5 });
  });

  it('dragging the frame moves it by the distance dragged', () => {
    const onUse = vi.fn();
    render(<Harness onUse={onUse} />);
    loadImage(200, 400);
    const stage = screen.getByTestId('square-stage');
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 200, right: 100, bottom: 200, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    expect(at()).toEqual({ x: 0, y: 0.25, size: 1 });
    fireEvent.pointerDown(frame(), { pointerId: 1, clientX: 50, clientY: 100 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 50, clientY: 160 });
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 50, clientY: 160 });
    // 60 px of a 200 px tall box is 0.3 of the height; the square can go down to 0.5
    expect(at().y).toBeCloseTo(0.5);
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(onUse.mock.calls[0]![0]).toMatchObject({ x: 0, size: 1 });
  });

  it('a pinch resizes the frame', () => {
    render(<Harness onUse={vi.fn()} />);
    loadImage(400, 400);
    const stage = screen.getByTestId('square-stage');
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 200, clientY: 100 });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 150, clientY: 100 });
    expect(at().size).toBeCloseTo(0.5);
    expect(at().x).toBeCloseTo(0.25);
  });

  it('Use the middle hands back the centred square', () => {
    const onUse = vi.fn();
    render(<Harness onUse={onUse} />);
    loadImage(200, 400);
    fireEvent.change(screen.getByTestId('input-square-size'), { target: { value: '0.4' } });
    fireEvent.keyDown(frame(), { key: 'ArrowUp', shiftKey: true });
    fireEvent.click(screen.getByTestId('act-square-middle'));
    expect(onUse).toHaveBeenCalledWith({ x: 0, y: 0.25, size: 1 });
  });

  it('over a Sheet, Escape closes the chooser and leaves the Sheet open', () => {
    const sheetClose = vi.fn();
    render(
      <Sheet open onClose={sheetClose} title="New listing" testId="sheet-outer">
        <Harness onUse={vi.fn()} />
      </Sheet>,
    );
    expect(screen.getByTestId('sheet-square')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    expect(sheetClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(sheetClose).toHaveBeenCalledTimes(1);
  });

  it('draws no disc, ring or shadow behind its close icon', () => {
    render(<Harness onUse={vi.fn()} />);
    const close = screen.getByTestId('act-close-square');
    expect(close.className).toBe('ui-iconbtn');
  });
});

describe('PhotoViewer', () => {
  function Viewer({ onChangeSquare, onClosed }: { onChangeSquare?: (s: PhotoSquare) => Promise<void>; onClosed?: () => void }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <WholePhoto src="blob:jade-full" alt="Jade in a hands pot" onOpen={() => setOpen(true)} testId="photo-whole" />
        <PhotoViewer
          open={open}
          src="blob:jade-full"
          alt="Jade in a hands pot"
          onClose={() => {
            setOpen(false);
            onClosed?.();
          }}
          onChangeSquare={onChangeSquare}
        />
      </>
    );
  }

  it('a tap on the photo opens it whole; Close and Escape close it', () => {
    render(<Viewer />);
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
    fireEvent.click(screen.getByTestId('photo-whole'));
    const img = screen.getByTestId('photo-viewer-img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('blob:jade-full');
    expect(img.alt).toBe('Jade in a hands pot');
    expect(screen.queryByTestId('act-change-square')).toBeNull();
    fireEvent.click(screen.getByTestId('act-close-photo'));
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
    fireEvent.click(screen.getByTestId('photo-whole'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
  });

  it('the Back gesture closes it, and closing by the button takes its history entry off', async () => {
    const back = vi.spyOn(window.history, 'back');
    render(<Viewer />);
    fireEvent.click(screen.getByTestId('photo-whole'));
    expect((window.history.state as { photoViewer?: boolean }).photoViewer).toBe(true);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
    expect(back).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('photo-whole'));
    fireEvent.click(screen.getByTestId('act-close-photo'));
    expect(back).toHaveBeenCalledTimes(1);
    back.mockRestore();
  });

  it('a double tap zooms to 2x and back', () => {
    render(<Viewer />);
    fireEvent.click(screen.getByTestId('photo-whole'));
    const viewer = screen.getByTestId('photo-viewer');
    expect(viewer.dataset.zoom).toBe('1');
    fireEvent.doubleClick(screen.getByTestId('photo-viewer-stage'), { timeStamp: 1000 });
    expect(viewer.dataset.zoom).toBe('2');
    expect(screen.getByTestId('photo-viewer-img').style.transform).toContain('scale(2)');
    fireEvent.doubleClick(screen.getByTestId('photo-viewer-stage'));
    expect(viewer.dataset.zoom).toBe('1');
  });

  it('a pinch zooms in, held to 4x', () => {
    render(<Viewer />);
    fireEvent.click(screen.getByTestId('photo-whole'));
    const stage = screen.getByTestId('photo-viewer-stage');
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 100, clientY: 100, pointerType: 'touch' });
    fireEvent.pointerDown(stage, { pointerId: 2, clientX: 150, clientY: 100, pointerType: 'touch' });
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 200, clientY: 100, pointerType: 'touch' });
    expect(screen.getByTestId('photo-viewer').dataset.zoom).toBe('2');
    fireEvent.pointerMove(stage, { pointerId: 2, clientX: 900, clientY: 100, pointerType: 'touch' });
    expect(screen.getByTestId('photo-viewer').dataset.zoom).toBe('4');
  });

  it('Change the small picture opens the chooser on the photo and saves the square', async () => {
    const save = vi.fn(async () => undefined);
    render(<Viewer onChangeSquare={save} />);
    fireEvent.click(screen.getByTestId('photo-whole'));
    fireEvent.click(screen.getByTestId('act-change-square'));
    expect(screen.getByTestId('square-stage').querySelector('img')!.getAttribute('src')).toBe('blob:jade-full');
    // Escape closes only the chooser
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    expect(screen.getByTestId('photo-viewer')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-change-square'));
    fireEvent.click(screen.getByTestId('act-use-square'));
    await waitFor(() => expect(screen.queryByTestId('sheet-square')).toBeNull());
    expect(save).toHaveBeenCalledWith({ x: 0, y: 0, size: 1 });
    expect(screen.getByTestId('photo-viewer')).toBeTruthy();
  });

  it('a failed save keeps the chooser open with a message', async () => {
    const save = vi.fn(async () => {
      throw new Error('offline');
    });
    render(<Viewer onChangeSquare={save} />);
    fireEvent.click(screen.getByTestId('photo-whole'));
    fireEvent.click(screen.getByTestId('act-change-square'));
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(await screen.findByText(CHANGE_SQUARE_FAILED)).toBeTruthy();
    expect(screen.getByTestId('sheet-square')).toBeTruthy();
  });
});

describe('WholePhoto', () => {
  it('shows the thumbnail while the full photo loads, then the full photo', () => {
    const { rerender } = render(<WholePhoto src={null} placeholder="data:image/jpeg;base64,AA" alt="Jade" onOpen={() => undefined} testId="w" />);
    expect(screen.getByTestId('w').dataset.full).toBe('no');
    expect(screen.getByTestId('w').querySelector('img')!.getAttribute('src')).toBe('data:image/jpeg;base64,AA');
    rerender(<WholePhoto src="blob:full" placeholder="data:image/jpeg;base64,AA" alt="Jade" onOpen={() => undefined} testId="w" />);
    expect(screen.getByTestId('w').dataset.full).toBe('yes');
    expect(screen.getByTestId('w').querySelector('img')!.getAttribute('src')).toBe('blob:full');
  });

  it('never draws a stored web address as a placeholder', () => {
    render(<WholePhoto src={null} placeholder="https://example.com/x.jpg" alt="" onOpen={() => undefined} testId="w" />);
    expect(screen.queryByTestId('w')).toBeNull();
  });
});

// s62: Photo help and the floor plan keep the old picker: a picked file goes straight on, no chooser.
describe('pickers that do not ask for a square', () => {
  it('Photo help sends the picked photo on at once', async () => {
    const { makeServices, PhotoRoutes, scriptedFetch } = await import('../vision/testkit');
    const s = await makeServices();
    render(<PhotoRoutes core={s} options={{ live: true, fetch: scriptedFetch([]) }} />);
    fireEvent.change(await screen.findByTestId('input-camera-plant-photo'), { target: { files: [file()] } });
    await waitFor(() => expect(s.photos.forVisionCalls).toBeGreaterThan(0));
    expect(screen.queryByTestId('sheet-square')).toBeNull();
  });

  it('the floor plan pickers and Photo help do not opt in, and the opted-in screens do', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const src = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');
    for (const p of ['plan/PlanScreen.tsx', 'garden/GardenScreen.tsx', 'vision/PhotoHelpScreen.tsx']) expect(src(p), p).not.toContain('chooseSquare');
    for (const p of ['garden/PlantScreen.tsx', 'light/ui/LightPhotos.tsx', 'shop/seller/ListingSheet.tsx', 'social/compose/ComposeScreen.tsx', 'catalog/ui/RequestSheet.tsx']) {
      expect(src(p), p).toContain('chooseSquare');
    }
  });
});
