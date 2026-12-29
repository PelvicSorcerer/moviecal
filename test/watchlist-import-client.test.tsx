// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { ImportClient } from '../src/app/watchlist/import/import-client';
import { buildWatchlistSummary } from './support';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const film = (tmdbId: number, title: string, year: number) => ({
  tmdbId, title, releaseDate: `${year}-06-01`, posterPath: null, overview: null,
});
const HEAT = film(1, 'Heat', 1995);
const DUNE_OLD = film(2, 'Dune', 1984);
const DUNE_NEW = film(3, 'Dune', 2021);
const ALIEN = film(4, 'Alien', 1979);

const lists = [
  buildWatchlistSummary({ id: 'mine', kind: 'personal', name: 'My watchlist' }),
  buildWatchlistSummary({ id: 'friday', kind: 'shared', name: 'Friday' }),
];

let saves: { tmdb_id: number; watchlist_id: string }[];
let failSaves: Set<number>;
let failMatches: Set<string>;
let limited: boolean;
/** Which orders the list has. */
let arrangedOrders: Record<'listOrder' | 'ownOrder', boolean>;

beforeEach(() => {
  saves = [];
  failSaves = new Set();
  failMatches = new Set();
  limited = false;
  arrangedOrders = { listOrder: false, ownOrder: false };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://localhost');
    if (limited) return Response.json({ error: 'no', code: 'rate_limited' }, { status: 503 });

    if (url.pathname === '/api/watchlist/import/match') {
      const title = url.searchParams.get('title')!;
      if (failMatches.has(title)) return Response.json({ error: 'no' }, { status: 502 });
      if (title === 'Heat') return Response.json({ candidates: [HEAT, ALIEN], confidentId: 1 });
      if (title === 'Dune') {
        return Response.json({ candidates: [DUNE_NEW, DUNE_OLD], confidentId: null });
      }
      if (title === 'Alien') return Response.json({ candidates: [ALIEN], confidentId: 4 });
      return Response.json({ candidates: [], confidentId: null });
    }

    if (url.pathname === '/api/watchlist/order') {
      return Response.json({
        listOrder: { arranged: arrangedOrders.listOrder, canChange: true },
        ownOrder: { arranged: arrangedOrders.ownOrder, canChange: true },
      });
    }

    if (url.pathname === '/api/movies/search') return Response.json({ results: [ALIEN] });

    const body = JSON.parse(String(init?.body)) as (typeof saves)[number];
    if (failSaves.has(body.tmdb_id)) return Response.json({ error: 'no' }, { status: 500 });
    saves.push(body);
    return Response.json({ created: body.tmdb_id !== 1 });
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function importLines(text: string, initialWatchlistId: string | null = null) {
  render(<ImportClient watchlists={lists} initialWatchlistId={initialWatchlistId} />);
  fireEvent.change(screen.getByLabelText('Movie titles'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Find matches' }));
  await waitFor(() => expect(screen.queryByText(/^Matching/)).toBeNull());
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('ImportClient', () => {
  it('asks for titles, and refuses more than the limit', () => {
    render(<ImportClient watchlists={lists} initialWatchlistId={null} />);
    click('Find matches');
    expect(screen.getByRole('alert').textContent).toContain('Paste at least one movie title.');

    fireEvent.change(screen.getByLabelText('Movie titles'), {
      target: { value: 'Heat\n'.repeat(201) },
    });
    click('Find matches');
    expect(screen.getByRole('alert').textContent).toContain('Paste up to 200 at a time.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('separates sure matches from unsure lines, and saves only settled ones', async () => {
    await importLines('Heat (1995)\nDune\nZzyzx', 'friday');

    expect(screen.getByRole('heading', { name: 'Matched (1)' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Check these (2)' })).toBeTruthy();
    expect(screen.getByText('No suggestions. Try another search.')).toBeTruthy();
    expect(saves).toEqual([]);

    click(/^Choose Dune, .*1984/);
    expect(screen.getByRole('heading', { name: 'Matched (2)' })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Zzyzx');
    expect(screen.getByText('1 still to check. Only matched movies are saved.')).toBeTruthy();

    click('Save 2 movies');
    await screen.findByText(/Added 1 movie\. 1 already on the list\./);
    expect(saves).toEqual([
      { tmdb_id: 2, watchlist_id: 'friday' },
      { tmdb_id: 1, watchlist_id: 'friday' },
    ]);
    expect(screen.getByRole('link', { name: 'View list' }).getAttribute('href'))
      .toBe('/watchlist/friday');
    expect(screen.getByRole('heading', { name: 'Check these (1)' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: /^Matched/ })).toBeNull();
  });

  it('saves to an arranged list first line first, because new movies go last there', async () => {
    render(<ImportClient arrangedWatchlistIds={['friday']} watchlists={lists} initialWatchlistId="friday" />);
    fireEvent.change(screen.getByLabelText('Movie titles'), { target: { value: 'Heat\nDune' } });
    click('Find matches');
    fireEvent.click(await screen.findByRole('button', { name: /^Choose Dune, .*1984/ }));
    click('Save 2 movies');
    await screen.findByText(/Added 1 movie\./);
    expect(saves.map((saved) => saved.tmdb_id)).toEqual([1, 2]);
  });

  it.each([
    ['one movie', 'Dune', { listOrder: true, ownOrder: false }, /^Added 1 movie\. It’s at the bottom until you place it\.$/, 'list'],
    ['several', 'Dune\nAlien', { listOrder: false, ownOrder: true }, /^Added 2 movies\. They’re at the bottom until you place them\.$/, 'own'],
    ['a list without an order', 'Dune', { listOrder: false, ownOrder: false }, /^Added 1 movie\.$/, null],
  ])('asks nothing, and leads to Help me order from an ordered list: %s', async (_name, text, arranged, line, order) => {
    arrangedOrders = arranged;
    await importLines(text, 'friday');
    click(/^Choose Dune, .*1984/);
    click(/^Save/);
    expect(await screen.findByText(line)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Help me order' })?.getAttribute('href') ?? null)
      .toBe(order && `/watchlist/friday?help=${order}`);
  });

  it('settles an unsure line from its own search', async () => {
    await importLines('Zzyzx');
    const line = within(screen.getByRole('listitem', { name: 'Zzyzx' }));
    fireEvent.change(line.getByRole('searchbox'), { target: { value: 'alien' } });
    fireEvent.click(line.getByRole('button', { name: 'Search' }));
    fireEvent.click(await line.findByRole('button', { name: /^Choose Alien/ }));

    expect(screen.getByRole('heading', { name: 'Alien' })).toBeTruthy();
    expect(screen.getByText('From your list: Zzyzx')).toBeTruthy();
    expect(screen.getByText('Ready to save to My watchlist.')).toBeTruthy();
  });

  it('lets a sure match be changed or removed', async () => {
    await importLines('Heat');
    click('Change Heat');
    click(/^Choose Alien/);
    expect(screen.getByRole('heading', { name: 'Alien' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Heat' })).toBeNull();

    click('Remove Alien');
    expect(screen.queryByRole('button', { name: /^Save/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Import another list' })).toBeTruthy();
  });

  it('saves a movie once when two lines mean the same one', async () => {
    await importLines('Heat\nHeat (1995)');
    click('Save 1 movie');
    await screen.findByText(/already on the list/);
    expect(saves).toHaveLength(1);
  });

  it('keeps movies that failed to save, so they can be saved again', async () => {
    failSaves.add(1);
    await importLines('Heat');
    click('Save 1 movie');
    await screen.findByText('Not saved yet.');
    expect(screen.getByRole('alert').textContent).toContain('Try saving again.');

    failSaves.clear();
    click('Save 1 movie');
    await screen.findByText(/1 already on the list/);
    expect(screen.queryByText('Not saved yet.')).toBeNull();
  });

  it('retries searches that failed', async () => {
    failMatches.add('Heat');
    await importLines('Heat');
    expect(screen.getByText('The search for this line failed.')).toBeTruthy();

    failMatches.clear();
    click('Retry failed searches');
    expect(await screen.findByRole('heading', { name: 'Matched (1)' })).toBeTruthy();
  });

  it('says to wait when there are too many lookups', async () => {
    limited = true;
    await importLines('Heat');
    expect(screen.getByText(/^Too many movie lookups/)).toBeTruthy();
    expect(screen.queryByText('The search for this line failed.')).toBeNull();

    limited = false;
    click('Retry failed searches');
    await screen.findByRole('heading', { name: 'Matched (1)' });

    limited = true;
    click(/^Save/);
    expect(await screen.findByText(/Some could not be saved\. Too many movie lookups/)).toBeTruthy();
  });

  it('explains when there is no list to import into', () => {
    render(<ImportClient watchlists={[]} initialWatchlistId={null} />);
    expect(screen.getByRole('note').textContent).toContain('cannot import');
  });
});
