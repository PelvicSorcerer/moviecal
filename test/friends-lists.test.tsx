// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ListsThatCount } from '../src/app/friends/circle/lists-that-count';

const router = { push: vi.fn(), refresh: vi.fn() };
const fetchMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => router }));

const friday = { counts: false, id: 'friday', name: 'Friday' };
const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('lists that count', () => {
  const onGone = vi.fn();
  const openLists = (initialLists: Parameters<typeof ListsThatCount>[0]['initialLists'] = [friday]) => render(
    <ListsThatCount
      circlePath="/circles/film-club" initialLists={initialLists} onGone={onGone}
      place={{ accountId: 'account-1', memberId: 'ana' }}
    />,
  );
  const toggle = (name = 'Friday') => screen.getByRole<HTMLInputElement>('switch', { name });
  const settled = () => vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());

  it('turns a list on, one press at a time', async () => {
    openLists();
    fetchMock.mockResolvedValueOnce(answer(204));
    fireEvent.click(toggle());
    expect(toggle().checked).toBe(true);
    // Another press has to wait.
    fireEvent.click(toggle());
    await settled();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith('/api/friends/circles/film-club/lists/friday', expect.objectContaining({
      body: '{"counts":true}', method: 'PUT',
    }));
    expect(toggle().checked).toBe(true);
  });

  it.each([
    ['goes back when it didn’t work', { lists: [friday] }, false, 'We couldn’t save that. Try again.'],
    ['stays when only the answer was lost', { lists: [{ ...friday, counts: true }] }, true, null],
  ])('%s', async (_name, now, checked, message) => {
    openLists();
    fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(answer(200, now));
    fireEvent.click(toggle());
    await settled();

    expect(toggle().checked).toBe(checked);
    expect(screen.queryByRole('alert')?.textContent ?? null).toBe(message);
  });

  it('takes a list away that the person is no longer on', async () => {
    openLists();
    fetchMock
      .mockResolvedValueOnce(answer(404, { code: 'list_not_found', error: 'Shared list not found.' }))
      .mockResolvedValueOnce(answer(200, { lists: [] }));
    fireEvent.click(toggle());

    expect((await screen.findByRole('alert')).textContent).toBe('You’re no longer on Friday.');
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows no switch while it isn’t known, and loads them again', async () => {
    openLists();
    fetchMock.mockRejectedValue(new TypeError('offline'));
    fireEvent.click(toggle());
    expect(await screen.findByText('We couldn’t load your shared lists.')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();

    fetchMock.mockResolvedValueOnce(answer(200, { lists: [friday] }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('switch', { name: 'Friday' });
  });

  it('says so when the person is out of the circle', async () => {
    openLists();
    fetchMock.mockResolvedValueOnce(answer(403, { code: 'access_denied', error: 'x' }));
    fireEvent.click(toggle());
    await vi.waitFor(() => expect(onGone).toHaveBeenCalled());
  });
});
