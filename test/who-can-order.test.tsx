// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { SharedWatchlistPageClient } from '../src/app/watchlist/[watchlistId]/shared-watchlist-page-client';
import { buildWatchlistSummary } from './support';

const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

let answer: (response: Response) => void;
let fail: () => void;

beforeEach(() => {
  refresh.mockReset();
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve, reject) => {
    answer = resolve;
    fail = () => reject(new TypeError('Failed to fetch'));
  })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function page(onlyOwnerCanChangeOrder: boolean, ownerCanManage = true) {
  return (
    <SharedWatchlistPageClient
      activeInviteLinkExists={false}
      initialMembers={[]}
      onlyOwnerCanChangeOrder={onlyOwnerCanChangeOrder}
      ownerCanManage={ownerCanManage}
      watchlist={buildWatchlistSummary({ id: 'list-1', kind: 'shared' })}
    />
  );
}

const everyone = () => screen.getByRole<HTMLInputElement>('radio', { name: /^Everyone on the list/ });
const onlyMe = () => screen.getByRole<HTMLInputElement>('radio', { name: /^Only me/ });
const NOT_SAVED = 'Your choice wasn’t saved. Please try again.';

it.each([true, false])('saves the owner’s choice at once: only me is %s', async (next) => {
  const { rerender } = render(page(!next));
  refresh.mockImplementation(() => rerender(page(next)));
  expect(onlyMe().checked).toBe(!next);

  fireEvent.click(next ? onlyMe() : everyone());
  expect(onlyMe().checked).toBe(next);
  expect(screen.getByText('Saving…')).toBeTruthy();
  // Until that is saved, another choice doesn't count.
  fireEvent.click(next ? everyone() : onlyMe());
  expect(onlyMe().checked).toBe(next);
  expect(vi.mocked(fetch).mock.calls).toEqual([['/api/watchlist/order?watchlist_id=list-1', {
    body: JSON.stringify({ onlyOwnerCanChange: next }),
    headers: { 'content-type': 'application/json' },
    method: 'PATCH',
  }]]);

  await act(async () => answer(new Response(null, { status: 204 })));
  expect(refresh).toHaveBeenCalledOnce();
  expect(onlyMe().checked).toBe(next);
  expect(screen.queryByText('Saving…')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('goes back to the saved choice and says so when it can’t be saved', async () => {
  const { rerender } = render(page(false));
  fireEvent.click(onlyMe());
  await act(async () => answer(new Response(null, { status: 500 })));
  expect(everyone().checked).toBe(true);
  expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED);
  expect(refresh).toHaveBeenCalledOnce();

  fireEvent.click(onlyMe());
  expect(screen.queryByRole('alert')).toBeNull();
  await act(async () => fail());
  expect(everyone().checked).toBe(true);
  expect(screen.getByRole('alert').textContent).toBe(NOT_SAVED);
  expect(refresh).toHaveBeenCalledOnce();

  // It was saved after all.
  rerender(page(true));
  expect(onlyMe().checked).toBe(true);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('is only there for the owner', () => {
  render(page(true, false));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByText('Who can change the list order')).toBeNull();
});
