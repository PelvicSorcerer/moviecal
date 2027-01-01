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

/** Answers showtimes searches. The ZIP code routes answer by the two below. */
const lookUp = vi.fn();
let homeZip: () => Response;
let nearestZip: () => Response;
const seatNotes = vi.fn<(method: string, url: string, body?: Record<string, string>) => Response>();
const respond = (body: unknown, status = 200) =>
  lookUp.mockResolvedValueOnce(Response.json(body, { status }));
const press = (name: string | RegExp, index = 0) =>
  fireEvent.click(screen.getAllByRole('button', { name })[index]);
const requests = () => lookUp.mock.calls.map(([url]) => url);
const sent = (path: string) => vi.mocked(fetch).mock.calls
  .filter(([url]) => url === path)
  .map(([, init]) => ({ body: init?.body && JSON.parse(String(init.body)), method: init?.method ?? 'GET' }));
const zipField = () => screen.findByLabelText<HTMLInputElement>('ZIP code');
const searchFor = async (zip: string) => {
  fireEvent.change(await zipField(), { target: { value: zip } });
  press('Find theaters');
};
const savedInBrowser = () => window.localStorage.getItem('moviecal:showtimes-zip');

describe('showtimes on a list', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(`${TODAY}T18:00:00`), toFake: ['Date'] });
    lookUp.mockReset();
    homeZip = () => Response.json({ zip: null });
    nearestZip = () => Response.json({ zip: '38103' });
    seatNotes.mockReset().mockImplementation(() => Response.json({ theaters: [] }));
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/nearest-zip') return nearestZip();
      if (url.startsWith('/api/seat-notes')) {
        return seatNotes(init!.method!, url, init?.body ? JSON.parse(String(init.body)) : undefined);
      }
      if (url !== '/api/home-zip') return lookUp(url);
      return init?.method === 'PUT' ? Response.json(JSON.parse(String(init.body))) : homeZip();
    }));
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
    await searchFor('123');
    expect(screen.getByText('Enter a five-digit ZIP code.')).toBeTruthy();
    expect(lookUp).not.toHaveBeenCalled();

    respond(found);
    await searchFor('66062');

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

  it('never says there are no showtimes when the search can’t tell', async () => {
    window.localStorage.setItem('moviecal:showtimes-zip', '72712');
    const [farther] = findE2EShowtimes({ date: TODAY, zip: '72712' }).sources;
    respond({ sources: [{ ...farther, isUncertain: true }] });
    renderList();
    press('Showtimes');

    expect(await screen.findByText(/We couldn’t check every theater near 72712, .* This is the nearest theater/)).toBeTruthy();
    expect(screen.queryByText(/No showtimes found/)).toBeNull();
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

  describe('with a home ZIP', () => {
    beforeEach(() => {
      homeZip = () => Response.json({ zip: '72712' });
      // What this browser remembers comes second.
      window.localStorage.setItem('moviecal:showtimes-zip', '66062');
      lookUp.mockImplementation(async () => Response.json(found));
    });

    it('starts from it, and goes elsewhere for one visit only', async () => {
      renderList();
      press('Showtimes');
      expect((await screen.findByText(/, your home ZIP/)).textContent).toBe('Near 72712, your home ZIP');
      await waitFor(() => expect(requests()).toEqual([expect.stringContaining('zip=72712')]));
      expect(screen.queryByRole('button', { name: /^Back to|^Save as home/ })).toBeNull();

      press('Use another ZIP');
      expect(screen.getByText('Your home ZIP stays 72712.')).toBeTruthy();
      await searchFor('38103');
      await waitFor(() => expect(requests()[1]).toContain('zip=38103'));
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Use another ZIP' }));
      expect(screen.queryByRole('button', { name: 'Save as home ZIP' })).toBeNull();

      press('Back to 72712');
      expect(screen.getByText(/, your home ZIP/)).toBeTruthy();
      press('Use another ZIP');
      await searchFor('38103');
      press('Hide showtimes');
      press('Showtimes');
      expect(await screen.findByText(/, your home ZIP/)).toBeTruthy();
      await waitFor(() => expect(requests().at(-1)).toContain('zip=72712'));
      expect(savedInBrowser()).toBe('66062');
      expect(sent('/api/home-zip').every(({ method }) => method === 'GET')).toBe(true);
    });

    it('can leave the form without a search', async () => {
      renderList();
      press('Showtimes');
      await screen.findByText(/, your home ZIP/);
      press('Use another ZIP');
      press('Back to 72712');
      expect(screen.getByText(/, your home ZIP/)).toBeTruthy();
    });
  });

  it('offers to save the ZIP code as home, and does so only on that tap', async () => {
    respond(found);
    renderList();
    press('Showtimes');
    await searchFor('66062');
    const save = await screen.findByRole('button', { name: 'Save as home ZIP' });
    expect(savedInBrowser()).toBe('66062');
    expect(sent('/api/home-zip')).toHaveLength(1);

    fireEvent.click(save);
    expect(await screen.findByText(/^66062 is your home ZIP\./)).toBeTruthy();
    expect(sent('/api/home-zip')[1]).toEqual({ body: { zip: '66062' }, method: 'PUT' });
    expect(screen.getByText(/, your home ZIP/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save as home ZIP' })).toBeNull();
    expect(requests()).toHaveLength(1);
  });

  it('works as without a home ZIP when it can’t be loaded, and doesn’t offer to replace it', async () => {
    homeZip = () => Response.json({}, { status: 500 });
    window.localStorage.setItem('moviecal:showtimes-zip', '66062');
    respond(found);
    renderList();
    press('Showtimes');

    expect(await screen.findByText('AMC Test Town 12')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save as home ZIP' })).toBeNull();
  });

  describe('at the current location', () => {
    const locate = vi.fn();

    beforeEach(() => {
      locate.mockReset();
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), {
        geolocation: { getCurrentPosition: locate },
      }));
    });

    const arrive = () => locate.mock.lastCall![0]({ coords: { latitude: 35.14953, longitude: -90.04898 } });

    it('asks only on the tap, and sends it rounded', async () => {
      homeZip = () => Response.json({ zip: '72712' });
      lookUp.mockImplementation(async () => Response.json(found));
      renderList();
      press('Showtimes');
      await screen.findByText(/, your home ZIP/);
      expect(locate).not.toHaveBeenCalled();

      press('Use my current location');
      expect(locate).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('button', { name: 'Finding your location…' })).toBeTruthy();
      arrive();
      await waitFor(() => expect(requests()[1]).toContain('zip=38103'));
      expect(sent('/api/nearest-zip')).toEqual([{ body: { latitude: 35.15, longitude: -90.05 }, method: 'POST' }]);
      expect(screen.getByRole('button', { name: 'Back to 72712' })).toBeTruthy();
      expect(savedInBrowser()).toBeNull();
    });

    it.each([
      ['refused', () => locate.mock.lastCall![1]({ code: 1 }), /didn’t share your location/],
      ['unavailable', () => locate.mock.lastCall![1]({ code: 2 }), /isn’t available right now/],
      ['slow', () => locate.mock.lastCall![1]({ code: 3 }), /took too long/],
      ['nowhere near a ZIP code', () => {
        nearestZip = () => Response.json({ code: 'no_zip_nearby', error: 'None near you.' }, { status: 422 });
        arrive();
      }, /^None near you\.$/],
      ['not looked up', () => {
        nearestZip = () => Response.json({ error: 'Internal server error.' }, { status: 500 });
        arrive();
      }, /couldn’t find the ZIP code for your location/],
    ])('leaves a working ZIP field when it is %s', async (_case, fail, message) => {
      window.localStorage.setItem('moviecal:showtimes-zip', '66062');
      lookUp.mockImplementation(async () => Response.json(found));
      renderList();
      press('Showtimes');
      await screen.findByText('AMC Test Town 12');
      press('Use my current location');
      fail();

      expect((await screen.findByRole('alert')).textContent).toMatch(message);
      expect(document.activeElement).toBe(await zipField());
      await searchFor('38103');
      await waitFor(() => expect(requests()[1]).toContain('zip=38103'));
      expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says so when the browser has no location at all', async () => {
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { geolocation: undefined }));
      renderList();
      press('Showtimes');
      await zipField();
      press('Use my current location');
      expect((await screen.findByRole('alert')).textContent).toMatch(/This browser can’t share/);
    });

    it('gives way to a ZIP code typed meanwhile', async () => {
      lookUp.mockImplementation(async () => Response.json(found));
      renderList();
      press('Showtimes');
      await zipField();
      press('Use my current location');
      await searchFor('66062');
      await screen.findByText('AMC Test Town 12');
      arrive();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(requests()).toEqual([expect.stringContaining('zip=66062')]);
    });
  });

  describe('with best seats', () => {
    const MALCO = { id: 'api-cinema-1', name: 'Malco Test Cinema Grill' };
    const two = { id: 'n2', auditorium: '2', bestRow: 'F', layout: 'Two aisles', rows: 'F, G' };
    const nine = { id: 'n9', auditorium: '9', bestRow: null, layout: null, rows: 'D' };
    const open = async () => {
      window.localStorage.setItem('moviecal:showtimes-zip', '66062');
      respond(found);
      renderList();
      press('Showtimes');
      await screen.findByText(MALCO.name);
    };
    const showingAt = (time: string) => screen.getAllByText(new RegExp(`^${time}`))
      .map((each) => each.closest('li')!.textContent);
    const openSeats = async (name: string) =>
      fireEvent.click(await screen.findByRole('button', { name: `${name} at ${MALCO.name}` }));
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const changes = () => seatNotes.mock.calls.filter(([method]) => method !== 'GET');

    it('shows the rows of a showing’s own auditorium only, and reads the notes once', async () => {
      seatNotes.mockImplementation(() => Response.json({ theaters: [
        { ...MALCO, notes: [two, nine] }, { id: 'amc-1', name: 'AMC Test Town 12', notes: [{ ...two, id: 'a' }] },
      ] }));
      await open();
      await screen.findByText('Rows F, G (best F)');
      expect(showingAt('3:35 PM')).toEqual(['3:35 PMAuditorium 2Your best seats: Rows F, G (best F)']);
      expect(showingAt('12:10 PM')).toEqual(['12:10 PMAuditorium 1']);
      // AMC gives no number, so its notes are only under "Best seats".
      const link = screen.getByRole('link', { name: /4:30 PM/ });
      expect(document.getElementById(link.getAttribute('aria-describedby')!)!.textContent)
        .toBe('IMAX with Laser at AMC');
      expect(screen.getByRole('button', { name: 'Best seats (1) at AMC Test Town 12' })).toBeTruthy();
      expect(seatNotes).toHaveBeenCalledTimes(1);

      await openSeats('Best seats (2)');
      expect(screen.getByText('Two aisles')).toBeTruthy();
      expect(screen.getAllByRole('button', { name: /^Add auditorium/ }).map((each) => each.textContent))
        .toEqual([`Add auditorium 1 at ${MALCO.name}`, `Add auditorium 3 at ${MALCO.name}`]);
    });

    it('adds, changes and deletes one, and asks before deleting', async () => {
      await open();
      await openSeats('Best seats');
      fireEvent.click(await screen.findByRole('button', { name: `Add auditorium 2 at ${MALCO.name}` }));
      press('Save');
      expect(screen.getByText('Enter the rows to buy in.')).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByLabelText('Rows to buy in'));
      expect(changes()).toEqual([]);

      type('Rows to buy in', 'F, G');
      seatNotes.mockReturnValueOnce(Response.json({ note: two }, { status: 201 }));
      press('Save');
      expect(await screen.findByText('Best seats saved.')).toBeTruthy();
      expect(showingAt('3:35 PM')[0]).toContain('Rows F, G (best F)');
      const add = screen.getByRole('button', { name: `Add an auditorium at ${MALCO.name}` });
      expect(document.activeElement).toBe(add);

      press(/^Change auditorium 2/);
      type('Best row (optional)', '');
      type('Rows to buy in', 'E');
      seatNotes.mockReturnValueOnce(Response.json({ note: { ...two, bestRow: null, rows: 'E' } }));
      press('Save');
      await waitFor(() => expect(showingAt('3:35 PM')[0]).toContain('Row E'));
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Change auditorium 2/ }));

      press(/^Delete auditorium 2/);
      expect(changes()).toHaveLength(2);
      seatNotes.mockReturnValueOnce(new Response(null, { status: 500 }));
      press('Yes, delete them');
      expect((await screen.findByRole('alert')).textContent).toBe('We couldn’t delete these best seats. Try again.');
      seatNotes.mockReturnValueOnce(new Response(null, { status: 204 }));
      press('Yes, delete them');
      expect(await screen.findByText('Best seats deleted.')).toBeTruthy();
      expect(showingAt('3:35 PM')).toEqual(['3:35 PMAuditorium 2']);
      const sentFields = { auditorium: '2', bestRow: '', layout: '', rows: 'F, G' };
      expect(changes()).toEqual([
        ['POST', '/api/seat-notes', { ...sentFields, theaterId: MALCO.id, theaterName: MALCO.name }],
        ['PUT', '/api/seat-notes/n2', { ...sentFields, layout: 'Two aisles', rows: 'E' }],
        ['DELETE', '/api/seat-notes/n2', undefined],
        ['DELETE', '/api/seat-notes/n2', undefined],
      ]);
    });

    it('keeps what was typed when the auditorium has a note already, and shows that note', async () => {
      await open();
      await openSeats('Best seats');
      fireEvent.click(await screen.findByRole('button', { name: `Add an auditorium at ${MALCO.name}` }));
      type('Auditorium number', '9');
      type('Rows to buy in', 'A');
      seatNotes
        .mockReturnValueOnce(Response.json({ code: 'duplicate_seat_note', error: 'You have one.' }, { status: 409 }))
        .mockReturnValueOnce(Response.json({ theaters: [{ ...MALCO, notes: [nine] }] }));
      press('Save');
      expect((await screen.findByRole('alert')).textContent).toBe('You have one.');
      expect(screen.getByText('Row D')).toBeTruthy();
      expect(screen.getByLabelText<HTMLInputElement>('Rows to buy in').value).toBe('A');
    });

    it('says when a note to change is gone', async () => {
      seatNotes.mockReturnValueOnce(Response.json({ theaters: [{ ...MALCO, notes: [nine] }] }));
      await open();
      await openSeats('Best seats (1)');
      press(/^Change auditorium 9/);
      seatNotes.mockReturnValueOnce(Response.json({ error: 'It isn’t there.' }, { status: 404 }));
      press('Save');
      expect((await screen.findByRole('alert')).textContent).toBe('It isn’t there.');
      expect(screen.queryByLabelText('Rows to buy in')).toBeNull();
      expect(screen.getByText('No best seats saved here yet.')).toBeTruthy();
    });

    it('still shows the times when the notes can’t be read, and says so', async () => {
      seatNotes.mockReturnValueOnce(Response.json({ error: 'Internal server error.' }, { status: 500 }));
      await open();
      expect(await screen.findByText('We couldn’t load your best seats.')).toBeTruthy();
      expect(showingAt('3:35 PM')).toEqual(['3:35 PMAuditorium 2']);
      expect(screen.queryByRole('button', { name: /^Best seats/ })).toBeNull();

      seatNotes.mockReturnValueOnce(Response.json({ theaters: [{ ...MALCO, notes: [two] }] }));
      press('Try again to load your best seats');
      expect(await screen.findByText('Rows F, G (best F)')).toBeTruthy();
      expect(screen.queryByText('We couldn’t load your best seats.')).toBeNull();
    });
  });
});
