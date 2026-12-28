// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  WatchlistPageClient,
  type WatchlistPageClientProps,
} from '../src/app/watchlist/watchlist-page-client';
import { isNewAccount } from '../src/lib/new-account';
import type { WatchlistOverviewSummary } from '../src/lib/watchlist';
import { buildWatchlistSummary } from './support';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const personal = buildWatchlistSummary();
const shared = buildWatchlistSummary({ id: 'shared-1', kind: 'shared', name: 'Friday movie night' });
const empty: WatchlistOverviewSummary = { movieCount: 0, toWatchCount: 0, upcomingReleases: [] };
const released: WatchlistOverviewSummary = { movieCount: 1, toWatchCount: 1, upcomingReleases: [] };
const upcoming: WatchlistOverviewSummary = {
  movieCount: 1,
  toWatchCount: 1,
  upcomingReleases: [{ releaseDate: '2099-03-05', title: 'Next Year' }],
};

// What ended also stays in memory, so each test is someone else.
let accountCount = 0;
let accountId: string;

function page(props: Partial<WatchlistPageClientProps> = {}) {
  return (
    <WatchlistPageClient
      accountId={accountId}
      initialSummaries={{ [personal.id]: empty }}
      initialWatchlists={[personal]}
      isNewAccount
      loadFailed={false}
      {...props}
    />
  );
}

/** Opens the page as if anew. */
function open(props?: Partial<WatchlistPageClientProps>) {
  cleanup();
  render(page(props));
}

const welcome = () => screen.queryByRole('heading', { name: 'Welcome to MovieCal' });
const tip = () => screen.queryByRole('heading', { name: 'See these dates in your calendar' });

beforeEach(() => {
  accountId = `user-${accountCount += 1}`;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('welcome', () => {
  it('offers three ways to start while the only list is empty', () => {
    open();

    expect(welcome()).toBeTruthy();
    expect(tip()).toBeNull();
    expect(screen.getByRole('link', { name: 'Find a movie' }).getAttribute('href'))
      .toBe(`/search?list=${personal.id}`);
    expect(screen.getByText('Open the invite link they sent you')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Import a list' }).getAttribute('href'))
      .toBe('/watchlist/import');
  });

  it('also greets someone who signed up long ago and never started', () => {
    open({ isNewAccount: false });
    expect(welcome()).toBeTruthy();
  });

  it.each([
    ['the counts could not be loaded', { initialSummaries: {} }],
    ['the lists could not be loaded', { initialSummaries: {}, initialWatchlists: [], loadFailed: true }],
  ])('stays away when %s, without ending', (_, props) => {
    open(props);
    expect(welcome()).toBeNull();

    open();
    expect(welcome()).toBeTruthy();
  });

  it.each([
    ['a movie', { initialSummaries: { [personal.id]: released } }],
    ['a second list', {
      initialSummaries: { [personal.id]: empty, [shared.id]: empty },
      initialWatchlists: [personal, shared],
    }],
  ])('ends for good with %s', (_, props) => {
    open(props);
    expect(welcome()).toBeNull();

    open();
    expect(welcome()).toBeNull();
  });

  it('ends when a shared list is created on the page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ watchlist: shared })));
    open();
    fireEvent.change(screen.getByLabelText('New shared list'), { target: { value: shared.name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create list' }));
    await waitFor(() => expect(welcome()).toBeNull());

    open();
    expect(welcome()).toBeNull();
  });
});

describe('calendar tip', () => {
  const withUpcoming = { initialSummaries: { [personal.id]: upcoming } };

  it('shows to a new person with a movie still to come, on any list', () => {
    open(withUpcoming);
    expect(tip()).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Set up calendar' }).getAttribute('href'))
      .toBe('/settings/calendar');

    open({
      initialSummaries: { [personal.id]: empty, [shared.id]: upcoming },
      initialWatchlists: [personal, shared],
    });
    expect(tip()).toBeTruthy();
  });

  it('stays away from older accounts, and without a date to come', () => {
    open({ ...withUpcoming, isNewAccount: false });
    expect(tip()).toBeNull();

    open({ initialSummaries: { [personal.id]: released } });
    expect(tip()).toBeNull();
  });

  it.each([
    ['closed', () => screen.getByRole('button', { name: 'Close this tip' })],
    ['followed', () => screen.getByRole('link', { name: 'Set up calendar' })],
  ])('never comes back once %s, for that account only', (_, control) => {
    open(withUpcoming);
    // jsdom cannot follow links.
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(control());
    expect(tip()).toBeNull();

    open(withUpcoming);
    expect(tip()).toBeNull();

    open({ ...withUpcoming, accountId: `${accountId}-other` });
    expect(tip()).toBeTruthy();
    open({ accountId: `${accountId}-other-2` });
    expect(welcome()).toBeTruthy();
  });

  it('can be closed when the browser refuses to keep anything', () => {
    const refuse = () => {
      throw new DOMException('Refused', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);

    open();
    expect(welcome()).toBeTruthy();
    open(withUpcoming);
    fireEvent.click(screen.getByRole('button', { name: 'Close this tip' }));
    expect(tip()).toBeNull();
  });
});

describe('before the page has loaded', () => {
  it('keeps the place without showing what may have ended', () => {
    expect(renderToString(page())).toMatch(/<div class="invisible">.*Welcome to MovieCal/s);
  });

  it('has nothing of the welcome for someone with movies', () => {
    expect(renderToString(page({ initialSummaries: { [personal.id]: upcoming }, isNewAccount: false })))
      .not.toMatch(/invisible|Welcome/);
  });
});

describe('isNewAccount', () => {
  const now = Date.parse('2026-12-31T00:00:00Z');

  it.each([
    ['2026-12-01T00:00:01Z', true],
    ['2026-12-01T00:00:00Z', false],
    ['not a date', false],
  ])('%s: %s', (createdAt, expected) => {
    expect(isNewAccount(createdAt, now)).toBe(expected);
  });
});
