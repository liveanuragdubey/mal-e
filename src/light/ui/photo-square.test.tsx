// s62 (R-56): the light photo picker asks for the square the light strip's small picture shows and
// hands it to Photos.save. Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider } from '../../data/core/services';
import type { LightObs, Profile } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { LightPhotoSheet } from './LightPhotos';

const UID = 'u-light-sq';
const NOW = Date.UTC(2026, 4, 15, 6, 30);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the light photo picker asks for the square (s62)', () => {
  it('Use this square, then a mark: the square goes to Photos.save', async () => {
    const core = createLocalServices({ user: { uid: UID, displayName: 'Ira Test' }, clock: { now: () => NOW } });
    await core.store.set(paths.user(UID), { uid: UID, displayName: 'Ira Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW } satisfies Profile);
    const save = vi.spyOn(core.photos, 'save').mockResolvedValue({ photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AAAA' });
    render(
      <MemoryRouter>
        <ServicesProvider core={core}>
          <ToastProvider>
            <LightPhotoSheet open spaceId="s1" onClose={() => {}} />
          </ToastProvider>
        </ServicesProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByTestId('input-library-lightphoto'), { target: { files: [new File(['x'], 'light.jpg', { type: 'image/jpeg' })] } });
    await screen.findByTestId('sheet-square');
    expect(screen.queryByTestId('light-photo-ready')).toBeNull();
    fireEvent.change(screen.getByTestId('input-square-size'), { target: { value: '0.6' } });
    fireEvent.click(screen.getByTestId('act-use-square'));
    await screen.findByTestId('light-photo-ready');
    fireEvent.click(screen.getByTestId('mark-shade'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]!.slice(1, 3)).toEqual(['space', 'private']);
    expect(save.mock.calls[0]![3]).toEqual({ x: 0.2, y: 0.2, size: 0.6 });
    await waitFor(async () => expect(await core.store.list<LightObs>(paths.observations(UID))).toHaveLength(1));
  });

  it('closing the chooser leaves the sheet without a photo', async () => {
    const core = createLocalServices({ user: { uid: UID, displayName: 'Ira Test' }, clock: { now: () => NOW } });
    render(
      <MemoryRouter>
        <ServicesProvider core={core}>
          <ToastProvider>
            <LightPhotoSheet open spaceId="s1" onClose={() => {}} />
          </ToastProvider>
        </ServicesProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByTestId('input-library-lightphoto'), { target: { files: [new File(['x'], 'light.jpg', { type: 'image/jpeg' })] } });
    await screen.findByTestId('sheet-square');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sheet-square')).toBeNull());
    expect(screen.getByTestId('sheet-light-photo')).toBeTruthy();
    expect(screen.queryByTestId('light-photo-ready')).toBeNull();
  });
});
