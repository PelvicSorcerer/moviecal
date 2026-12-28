// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WatchlistDetailClient } from '../src/app/watchlist/watchlist-detail-client';
import { findE2EShowtimes } from '../src/lib/e2e/showtimes';
import type { ShowtimesResponse } from '../src/lib/showtimes/shared';
import { buildWatchlistItem, buildWatchlistMovie, buildWatchlistSummary } from './support';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const TODAY = '2026-12-24';
const found = findE2EShowtimes({ date: TODAY, zip: '66062' });
const answer = (status: ShowtimesResponse['sources'][number]['status']): ShowtimesResponse => (
  { sources: [{ source: 'amc', status, theaters: [] }] }
);

const item = (id: number, title: string, releaseDate: string | null) => buildWatchlistItem({
  id: title,
  movie: buildWatchlistMovie(undefined, { id, releaseDate, title, tmdbId: id }),
});

function renderList(showtimesEnabled = true) {
  render(
    <WatchlistDetailClient
      initialItems={[
        item(1, 'A Movie Out Now', '2026-12-18'),
        item(2, 'Coming Soon', '2027-01-08'),
        item(3, 'Long Gone', '1999-03-31'),
        item(4, 'No Date', null),
        buildWatchlistItem({
          id: 'Only Streaming',
          movie: buildWatchlistMovie(undefined, {
            id: 5, releaseDate: '2026-12-18', showtimesDates: undefined, title: 'Only Streaming', tmdbId: 5,
          }),
        }),
      ]}
      showtimesEnabled={showtimesEnabled}
      watchlist={buildWatchlistSummary({ id: 'list-1' })}
    />,
  );
}

const respond = (body: unknown, status = 200) =>
  vi.mocked(fetch).mockResolvedValueOnce(Response.json(body, { status }));
const press = (name: string | RegExp, index = 0) =>
  fireEvent.click(screen.getAllByRole('button', { name })[index]);
const requests = () => vi.mocked(fetch).mock.calls.map(([url]) => url);

describe('showtimes on a list', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00`), toFake: ['Date'] });
    vi.stubGlobal('fetch', vi.fn());
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is hidden when no source is set up', () => {
    renderList(false);
    expect(screen.queryByRole('button', { name: 'Showtimes' })).toBeNull();
  });

  it('is offered only for movies that may be in theaters, and looks nothing up itself', () => {
    renderList();
    expect(screen.getAllByRole('button', { name: 'Showtimes' })).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks for a ZIP code once, then shows times that open the booking page', async () => {
    renderList();
    press('Showtimes');
    fireEvent.change(screen.getByLabelText('ZIP code'), { target: { value: '123' } });
    press('Find theaters');
    expect(screen.getByText('Enter a five-digit ZIP code.')).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();

    respond(found);
    fireEvent.change(screen.getByLabelText('ZIP code'), { target: { value: '66062' } });
    press('Find theaters');

    const link = await screen.findByRole('link', {
      name: /1:15 PM \(A Movie Out Now at AMC Test Town 12, opens in a new tab\)/,
    });
    expect(link.getAttribute('href')).toBe('https://www.amctheatres.com/showtimes/101');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.getByText('7:00 PM · Sold out').closest('a')).toBeNull();
    expect(requests()).toEqual([`/api/showtimes?date=${TODAY}&tmdb_id=1&zip=66062`]);

    // Another movie opens in its place, on its release date, with the same ZIP code.
    respond(found);
    press('Showtimes');
    await waitFor(() => expect(requests()[1]).toBe('/api/showtimes?date=2027-01-08&tmdb_id=2&zip=66062'));
    expect(screen.getAllByRole('button', { name: 'Hide showtimes' })).toHaveLength(1);
  });

  it('looks again when the date changes', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond(answer('ok'));
    renderList();
    press('Showtimes');
    expect(await screen.findByText('No showtimes found near 66062 on this day.')).toBeTruthy();

    respond(found);
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-26' } });
    expect(await screen.findByText('AMC Test Town 12')).toBeTruthy();
    expect(requests()[1]).toContain('date=2026-12-26');
  });

  it('shows the nearest farther theater when none is nearby', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '72712');
    respond(findE2EShowtimes({ date: TODAY, zip: '72712' }));
    renderList();
    press('Showtimes');

    const message = await screen.findByText(/No showtimes found within 30 miles of 72712/);
    expect(message.className).toBe('');
    expect(screen.getByRole('heading', { name: 'Malco Test Cinema Grill' })).toBeTruthy();
    expect(screen.getByText(/70\.3 miles away/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /API Cinéma/ })).toBeTruthy();
  });

  it('leaves the farther theater out when another source has one nearby', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond({ sources: [found.sources[0], ...findE2EShowtimes({ date: TODAY, zip: '72712' }).sources] });
    renderList();
    press('Showtimes');

    expect(await screen.findByText('AMC Test Town 12')).toBeTruthy();
    expect(screen.queryByText('Malco Test Cinema Grill')).toBeNull();
    expect(screen.queryByText(/within 30 miles/)).toBeNull();
    expect(screen.queryByRole('link', { name: /API Cinéma/ })).toBeNull();
  });

  it('says when the ZIP code is unknown', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '00000');
    respond(answer('unknown-area'));
    renderList();
    press('Showtimes');
    expect(await screen.findByText(/couldn’t find ZIP code 00000/)).toBeTruthy();
  });

  it.each([
    ['the source is unavailable', answer('unavailable'), 200, /aren’t available right now/],
    ['the source is busy', answer('busy'), 200, /^Too many people are looking up showtimes/],
    ['TMDb limits requests', { code: 'rate_limited' }, 503, /^Too many people are looking up showtimes/],
    ['the request fails', {}, 500, /couldn’t get showtimes/],
  ])('offers to try again when %s', async (_case, body, status, message) => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond(body, status);
    renderList();
    press('Showtimes');
    expect(await screen.findByText(message)).toBeTruthy();

    respond(found);
    press('Try again');
    expect(await screen.findByText('AMC Test Town 12')).toBeTruthy();
  });

  it('links a theater without booking pages to its tickets, and credits the source', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond(found);
    renderList();
    press('Showtimes');

    const tickets = await screen.findByRole('link', { name: /Get tickets at Malco Test Cinema Grill/ });
    expect(tickets.getAttribute('href')).toBe('https://go.api-cinema.com/c/test');
    expect(screen.getAllByRole('link', { name: /Get tickets/ })).toHaveLength(1);
    expect(screen.getByRole('link', { name: /API Cinéma/ }).getAttribute('href')).toBe('https://api-cinema.com');
  });

  it('does not credit a source that found nothing', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond({ sources: [found.sources[0], { source: 'api-cinema', status: 'ok', theaters: [] }] });
    renderList();
    press('Showtimes');

    expect(await screen.findByText('AMC Test Town 12')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /API Cinéma/ })).toBeNull();
  });

  it('says when the weekly limit is reached, and keeps the other times', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond({
      sources: [
        { ...found.sources[0], isPartial: true },
        { source: 'api-cinema', status: 'limit-reached', theaters: [] },
      ],
    });
    renderList();
    press('Showtimes');

    expect(await screen.findByText('AMC Test Town 12')).toBeTruthy();
    expect(screen.getByText(/some theaters are missing/)).toBeTruthy();
    expect(screen.getByText(/other than AMC are used up.*start again on Monday/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  // Written without an offset, so it is this time in whatever zone the test runs in.
  const resetsAt = new Date('2027-01-03T18:00:00').toISOString();
  const limited = { source: 'api-cinema', status: 'limit-reached', resetsAt, theaters: [] };

  it.each([
    ['alone', [limited]],
    ['next to a source that does not know the ZIP code', [...answer('unknown-area').sources, limited]],
  ])('says when searches start again with the weekly limit reached %s', async (_case, sources) => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond({ sources });
    renderList();
    press('Showtimes');

    expect((await screen.findByText(/showtimes searches are used up/)).textContent).toBe(
      'All of this week’s showtimes searches are used up. They start again on Sunday, January 3, '
      + 'at 6:00 PM. Until then, check the theater’s own website.',
    );
    expect(screen.queryByText(/other than AMC|ZIP code 66062/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says a source is busy rather than that the ZIP code is wrong', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond({ sources: [...answer('unknown-area').sources, { source: 'api-cinema', status: 'busy', theaters: [] }] });
    renderList();
    press('Showtimes');

    expect(await screen.findByText(/^Too many people are looking up showtimes/)).toBeTruthy();
    expect(screen.queryByText(/ZIP code 66062/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it.each([
    ['a limit', limited, /other than AMC are used up/],
    ['too many lookups', { source: 'api-cinema', status: 'busy', theaters: [] }, /Too many people/],
  ])('does not pass %s at one source off as no showtimes', async (_case, source, message) => {
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond({ sources: [...answer('ok').sources, source] });
    renderList();
    press('Showtimes');

    expect(await screen.findByText(/theaters we could check near 66062 have no showtimes/)).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText(/No showtimes found/)).toBeNull();
  });
});
