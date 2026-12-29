// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { HelpMeOrder } from '../src/app/watchlist/help-me-order';
import { RATE_LIMITED, TOO_MANY_LOOKUPS } from '../src/lib/api/rate-limit';
import type { MoviePageDetails } from '../src/lib/tmdb/client';
import { buildWatchlistItem, buildWatchlistMovie } from './support';

let answers: Array<(response: Response) => void>;
const saveAndWait = vi.fn();

beforeEach(() => {
  answers = [];
  saveAndWait.mockReset();
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { answers.push(resolve); })));
  // jsdom has the element, but not what opens and closes it.
  Object.assign(HTMLDialogElement.prototype, {
    close(this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    },
    showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
});

const press = (name: RegExp | string) => act(async () => {
  fireEvent.click(screen.getByRole('button', { name }));
});
const answer = (status: number, body: object) => act(async () => {
  answers[answers.length - 1](Response.json(body, { status }));
});
const dialog = () => screen.queryByRole('dialog')?.textContent;

/** A list with these movies placed, and the rest of them waiting. */
function show(titles: string, placed: string, overview: string | null = 'A stored overview.') {
  const items = [...titles].map((title, index) => ({
    ...buildWatchlistItem({
      id: title,
      movie: buildWatchlistMovie(undefined, {
        id: index, overview, releaseDate: '1999-03-31', title, tmdbId: 100 + index,
      }),
    }),
    listPlace: placed.includes(title) ? { position: index } : null,
  }));

  render(
    <HelpMeOrder
      canChange
      editor={{ readLatest: async () => items, saveAndWait }}
      isToWatch={() => true}
      items={items}
      kind="personal"
      onClose={() => {}}
      onlyOwnerCanChangeOrder={false}
      onSkippedChange={() => {}}
      order="list"
      skippedIds={[]}
      today="2026-12-29"
    />,
  );
}

const details: MoviePageDetails = {
  cast: [{ character: 'Neo', name: 'Keanu Reeves', profilePath: null }],
  directors: ['Lana Wachowski'],
  genres: ['Action'],
  imdbId: null,
  overview: 'A newer overview.',
  posterPath: null,
  releaseDate: '1999-03-31',
  runtimeMinutes: 136,
  showtimesDates: null,
  title: 'D',
  tmdbId: 103,
  trailerUrl: null,
};

it('says what a movie is about without answering the question', async () => {
  show('ABCD', 'ABC');
  await press('Start with this one');
  await press('D');
  const question = screen.getByRole('heading', { name: /^Which would/ });
  expect(question.textContent).toContain('D or A?');

  await press('About D');
  expect(fetch).toHaveBeenCalledWith('/api/movies/103', expect.anything());
  expect(dialog()).toContain('Mar 31, 1999');
  expect(dialog()).toContain('A stored overview.');
  expect(dialog()).toContain('Loading more…');

  await answer(200, { movie: details });
  expect(dialog()).toContain('Mar 31, 1999 · 2h 16m · Action');
  expect(dialog()).toContain('A newer overview.');
  expect(dialog()).toContain('Keanu Reeves');
  expect(dialog()).toContain('Directed by Lana Wachowski');
  expect(dialog()).not.toContain('Loading');

  await press('Close');
  expect(dialog()).toBeUndefined();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'About D' }));
  expect(screen.getByRole('heading', { name: /^Which would/ })).toBe(question);
  expect(question.textContent).toContain('D or A?');
  expect(screen.getByRole('button', { name: 'Previous question' })).toBeTruthy();
  expect(saveAndWait).not.toHaveBeenCalled();
});

it('keeps the overview when the rest cannot load, and tries again', async () => {
  show('AB', 'A');
  await press('Start with this one');
  await press('About A');
  await answer(429, { code: RATE_LIMITED });
  expect(dialog()).toContain('A stored overview.');
  expect(dialog()).toContain(TOO_MANY_LOOKUPS);

  await press('Try again');
  expect(dialog()).not.toContain(TOO_MANY_LOOKUPS);
  await answer(502, {});
  expect(dialog()).toContain('We couldn’t load the rest.');
  await press('Try again');
  await answer(200, { movie: details });
  expect(dialog()).toContain('Keanu Reeves');
  expect(answers).toHaveLength(3);
});

it('says so when a movie has no overview, once that is known', async () => {
  show('AB', 'A', null);
  await press('Start with this one');
  await press('About B');
  expect(dialog()).not.toContain('No overview yet.');
  await answer(200, { movie: { ...details, cast: [], directors: [], overview: null } });
  expect(dialog()).toContain('No overview yet.');
});

it('is there in a check too, but not while an answer is being saved', async () => {
  show('AB', 'AB');
  await press('About B');
  expect(dialog()).toContain('A stored overview.');
  await press('Close');
  expect(screen.getByRole('heading', { name: /^Still the right way round\?/ })).toBeTruthy();
  expect(saveAndWait).not.toHaveBeenCalled();

  saveAndWait.mockReturnValue(new Promise(() => {}));
  await press('Yes, keep it');
  await press('About B');
  expect(dialog()).toBeUndefined();
});
