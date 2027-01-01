// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AccountDeletedPage from '../src/app/account-deleted/page';
import AccountPage from '../src/app/settings/account/page';
import type { AccountDeletionPreview } from '../src/lib/auth/account-deletion';

const mocks = vi.hoisted(() => ({
  getAccountDeletionPreview: vi.fn(), getOptionalUser: vi.fn(), refresh: vi.fn(),
}));

vi.mock('next/navigation', async (importOriginal) => ({
  ...await importOriginal<typeof import('next/navigation')>(),
  useRouter: () => ({ refresh: mocks.refresh }),
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('../src/lib/auth/account-deletion', () => ({
  getAccountDeletionPreview: mocks.getAccountDeletionPreview,
}));
vi.mock('../src/lib/auth/session', () => ({
  clearAuthCookies: vi.fn(),
  getOptionalUser: mocks.getOptionalUser,
  requireAuthenticatedPageSession: async () => ({ accessToken: 'access', user: { id: 'user-1' } }),
}));
vi.mock('../src/lib/supabase/server', () => ({ createServerSupabaseClient: () => ({}) }));

const preview: AccountDeletionPreview = {
  email: 'me@example.com',
  usesApple: false,
  ownedSharedLists: [],
};

async function open(changes: Partial<AccountDeletionPreview> = {}, params: Record<string, string> = {}) {
  mocks.getAccountDeletionPreview.mockResolvedValue({ ...preview, ...changes });
  render(await AccountPage({ searchParams: Promise.resolve(params) }));
}

const confirmStep = () => screen.queryByRole('group', { name: 'Delete your account for good?' });

const fetchMock = vi.fn();
const seatNotes = vi.fn();

beforeEach(() => {
  mocks.getOptionalUser.mockResolvedValue(null);
  fetchMock.mockReset().mockImplementation(async () => Response.json({ zip: null }));
  seatNotes.mockReset().mockImplementation(async () => Response.json({ theaters: [] }));
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => (
    url.startsWith('/api/seat-notes') ? seatNotes(url, init) : fetchMock(url, init)
  ));
});
afterEach(() => {
  cleanup();
  mocks.refresh.mockClear();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe('home ZIP on the account page', () => {
  const field = () => screen.findByLabelText<HTMLInputElement>('Home ZIP code');
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const changes = () => fetchMock.mock.calls
    .filter(([, init]) => init.method).map(([url, { body, method }]) => [method, url, body]);

  it('offers the ZIP code the browser remembers, and saves it only on the tap', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    await open();
    expect((await field()).value).toBe('66062');
    expect(screen.getByText(/It isn’t saved as home yet/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove home ZIP' })).toBeNull();
    expect(changes()).toEqual([]);

    press('Save');
    expect(await screen.findByText('66062 is your home ZIP.')).toBeTruthy();
    expect(changes()).toEqual([['PUT', '/api/home-zip', '{"zip":"66062"}']]);
    expect(screen.queryByText(/It isn’t saved as home yet/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove home ZIP' })).toBeTruthy();
  });

  it('shows the saved one first, and removes it', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    fetchMock.mockResolvedValueOnce(Response.json({ zip: '72712' }));
    await open();
    expect((await field()).value).toBe('72712');

    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    press('Remove home ZIP');
    expect(await screen.findByText('Your home ZIP was removed.')).toBeTruthy();
    expect(changes()).toEqual([['DELETE', '/api/home-zip', undefined]]);
    // So that going back to a list shows its labels without the ZIP code.
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect((await field()).value).toBe('');
    expect(document.activeElement).toBe(await field());
  });

  it('says what is wrong with a ZIP code, beside the field', async () => {
    await open();
    fireEvent.change(await field(), { target: { value: '123' } });
    press('Save');
    expect(screen.getByText('Enter a five-digit ZIP code.')).toBeTruthy();
    expect(changes()).toEqual([]);

    fetchMock.mockResolvedValueOnce(Response.json({ code: 'unknown_zip', error: 'Not known.' }, { status: 422 }));
    fireEvent.change(await field(), { target: { value: '99999' } });
    press('Save');
    expect(await screen.findByText('Not known.')).toBeTruthy();

    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Internal server error.' }, { status: 500 }));
    press('Save');
    expect(await screen.findByText('We couldn’t save your home ZIP. Try again.')).toBeTruthy();
    expect(document.activeElement).toBe(await field());
  });

  it('can be tried again when it doesn’t load', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 500 }));
    await open();
    expect(await screen.findByText('We couldn’t load your home ZIP.')).toBeTruthy();
    press('Try again');
    expect((await field()).value).toBe('');
  });
});

describe('best seats on the account page', () => {
  it('lists every theater’s, and drops a theater with its last one', async () => {
    const note = { id: 'n1', auditorium: '11', bestRow: null, layout: null, rows: 'F' };
    seatNotes.mockResolvedValueOnce(Response.json({ theaters: [
      { id: 'a', name: 'Malco Grill', notes: [note] }, { id: 'b', name: 'Rialto', notes: [{ ...note, id: 'n2' }] },
    ] }));
    await open();
    expect(await screen.findByRole('heading', { name: 'Rialto' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete auditorium 11 at Malco Grill' }));
    seatNotes.mockResolvedValueOnce(new Response(null, { status: 204 }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete them' }));
    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: 'Malco Grill' })).toBeNull());
    expect(screen.getByRole('heading', { name: 'Rialto' })).toBeTruthy();
    expect(document.activeElement!.textContent).toMatch(/^To add another theater/);
  });

  it('says how to add some when there are none', async () => {
    await open();
    expect(await screen.findByText(/^No best seats saved yet\. To add some, open a movie’s showtimes/)).toBeTruthy();
  });
});

describe('account page', () => {
  it('shows the account and leaves shared lists out when there are none', async () => {
    await open();

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Account');
    expect(screen.getByText('me@example.com')).toBeTruthy();
    expect(screen.getByText('Your place in every friends circle, and your name there.')).toBeTruthy();
    expect(screen.queryByText('Shared lists you own')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('names each shared list and its next owner before confirming', async () => {
    await open({
      ownedSharedLists: [
        { id: 'list-1', name: 'Family', otherMemberCount: 2, nextOwnerEmail: 'sam@example.com' },
        { id: 'list-2', name: 'Just me', otherMemberCount: 0, nextOwnerEmail: null },
      ],
    });

    const family = screen.getByRole('link', { name: 'Family' });

    expect(family.getAttribute('href')).toBe('/watchlist/list-1');
    expect(family.closest('li')!.textContent).toBe(
      'Family passes to sam@example.com, who becomes its owner.',
    );
    expect(screen.getByRole('link', { name: 'Just me' }).closest('li')!.textContent).toContain('is deleted');
    expect(screen.getByText(/see the email address of everyone.*delete it before you delete your account/s))
      .toBeTruthy();
    expect(confirmStep()).toBeNull();
  });

  it('does not talk about a new owner when every shared list is deleted', async () => {
    await open({
      ownedSharedLists: [{ id: 'list-2', name: 'Just me', otherMemberCount: 0, nextOwnerEmail: null }],
    });

    expect(screen.queryByText(/new owner/)).toBeNull();
  });

  it('confirms once, and can be cancelled', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));

    const form = screen.getByRole('button', { name: 'Yes, delete my account' }).closest('form')!;

    expect(form.getAttribute('action')).toBe('/auth/delete-account');
    expect(form.method).toBe('post');
    expect(screen.queryByText(/Apple/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(confirmStep()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete account' }));
  });

  it('offers Apple, and a way without it, to someone who uses Apple', async () => {
    await open({ usesApple: true });
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));

    const fieldsOf = (name: string) =>
      [...new FormData(screen.getByRole('button', { name }).closest('form')!)];

    expect(fieldsOf('Confirm with Apple and delete')).toEqual([]);
    expect(fieldsOf('Delete without Apple')).toEqual([['apple', 'skip']]);
  });

  it('explains why nothing was deleted, and ignores an unknown reason', async () => {
    await open({}, { error: 'apple-different' });
    expect(screen.getByRole('alert').textContent).toContain('nothing was deleted');
    cleanup();

    await open({}, { error: 'toString' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('account deleted page', () => {
  const show = async (params: Record<string, string>) =>
    render(await AccountDeletedPage({ searchParams: Promise.resolve(params) }));
  const links = () => screen.getAllByRole('link').map((link) => link.getAttribute('href'));

  it('links the steps for removing moviecal only where they are needed', async () => {
    await show({ apple: 'manual', google: 'connected' });
    expect(links()).toEqual([
      'https://support.apple.com/en-us/102571',
      'https://myaccount.google.com/connections',
      '/',
    ]);
    cleanup();

    await show({ apple: 'revoked' });
    expect(screen.getByText('moviecal no longer has access to your Apple account.')).toBeTruthy();
    expect(links()).toEqual(['/']);
    cleanup();

    await show({ apple: 'none' });
    expect(screen.queryByText(/Apple|Google/)).toBeNull();
  });

  it('forgets what the browser kept for the deleted account, and only then', async () => {
    const key = (accountId: string) => `moviecal:first-steps-ended:${accountId}`;
    window.localStorage.setItem(key('user-1'), 'welcome calendar-tip');
    window.localStorage.setItem(key('user-2'), 'welcome');
    window.localStorage.setItem('moviecal:friends:user-1', '{"memberId":"ana","seen":[603]}');
    window.localStorage.setItem('moviecal:plans-seen:user-1', '{}');

    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Delete account' }));
    fireEvent.submit(screen.getByRole('button', { name: 'Yes, delete my account' }).closest('form')!);
    expect(window.localStorage.getItem(key('user-1'))).toBe('welcome calendar-tip');
    cleanup();

    await show({ apple: 'none' });
    expect(window.localStorage.getItem(key('user-1'))).toBeNull();
    expect(window.localStorage.getItem('moviecal:friends:user-1')).toBeNull();
    expect(window.localStorage.getItem('moviecal:plans-seen:user-1')).toBeNull();
    expect(window.localStorage.getItem(key('user-2'))).toBe('welcome');
    expect(window.sessionStorage).toHaveLength(0);
  });

  it('never tells someone who is signed in that their account is gone', async () => {
    mocks.getOptionalUser.mockResolvedValue({ id: 'user-1' });

    await expect(show({ apple: 'none' })).rejects.toMatchObject({
      digest: expect.stringContaining('/settings/account'),
    });
  });
});
