// s62 (R-56): the plant request's photo picker asks for the square and hands it to Photos.save.
// Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider } from '../../data/core/services';
import type { PlantRequest, Profile } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { RequestSheet } from './RequestSheet';

const UID = 'u-req-sq';
const NOW = Date.UTC(2026, 11, 14, 6, 0);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the plant request picker asks for the square (s62)', () => {
  it('Use this square, then Send request: the square goes to Photos.save', async () => {
    const core = createLocalServices({ user: { uid: UID, displayName: 'Dev Test' }, clock: { now: () => NOW } });
    await core.store.set(paths.user(UID), { uid: UID, displayName: 'Dev Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW } satisfies Profile);
    const save = vi.spyOn(core.photos, 'save').mockResolvedValue({ photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AAAA' });
    render(
      <MemoryRouter>
        <ServicesProvider core={core}>
          <ToastProvider>
            <RequestSheet open initialName="Blue moonvine" onClose={() => {}} />
          </ToastProvider>
        </ServicesProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByTestId('input-library-request-photo'), { target: { files: [new File(['x'], 'vine.jpg', { type: 'image/jpeg' })] } });
    await screen.findByTestId('sheet-square');
    fireEvent.click(screen.getByTestId('act-use-square'));
    await screen.findByTestId('request-photo-chosen');
    fireEvent.click(screen.getByTestId('act-send-request'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]!.slice(1)).toEqual(['request', 'private', { x: 0, y: 0, size: 1 }]);
    await waitFor(async () => expect((await core.store.list<PlantRequest>(paths.plantRequests))[0]?.photoId).toBe(`${UID}_0`));
  });
});
