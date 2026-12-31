// @vitest-environment jsdom
/** MOV-717: the row on a shared list's page, and the page where people choose a movie for tonight. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { TonightButton, TonightRow } from '../src/app/watchlist/tonight/tonight-row';
import { VotePageClient } from '../src/app/watchlist/tonight/vote-page-client';
import { createVotesServer } from './support/mocks/votes-server';
import { LIST } from './support/mocks/votes-world';

vi.mock('next/link', async (load) => ({ ...await load<object>(), useLinkStatus: () => ({ pending: false }) }));

let server: ReturnType<typeof createVotesServer>;
/** Votes are kept by account for as long as the page is loaded, so each test has its own. */
let accounts = 0;

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  accounts += 1;
  server = createVotesServer();
  server.world.join('ana', 'Ana');
  server.world.join('ben', 'Ben');
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => server.fetch(url, init));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function open(page = <VotePageClient accountId={`ana-${accounts}`} listId={LIST} />) {
  render(page);
  await pass();
}

const heading = () => screen.getByRole('heading', { level: 2 });
const button = (name: string) => screen.getByRole('button', { name });
async function press(...names: string[]) {
  for (const name of names) {
    fireEvent.click(button(name));
    await pass();
  }
}
/** What the server does for Ben, on a phone of his own. */
async function asBen(method: string, path: string, body?: object) {
  server.user = 'ben';
  const response = await server.fetch(`/api/watchlist/shared/${LIST}/${path}`, { body: JSON.stringify(body), method });
  server.user = 'ana';

  return response.status === 204 ? null : response.json();
}
async function benFinishes(answer: string) {
  const { vote } = await asBen('GET', 'vote');
  await asBen('PUT', `vote/${vote.id}/answers`, { answers: { 601: answer, 602: answer, 603: answer } });
  await asBen('PUT', `vote/${vote.id}/finish`);
}

it('asks for a name that can be used, then who is watching and how', async () => {
  server.user = 'cat';
  server.world.join('cat', null);
  await open();
  expect(heading().textContent).toBe('What should the others call you?');
  await press('Continue');
  expect(screen.getByText('Enter a name.')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Cat ' } });
  await press('Continue');
  expect(server.changes).toEqual(['PUT people/me {"name":"Cat"}']);
  expect(heading().textContent).toBe('Who’s watching?');
  expect(document.activeElement).toBe(heading());
  expect(screen.getByText('Cat (you)')).toBeTruthy();

  fireEvent.click(screen.getByLabelText('Ana'));
  fireEvent.click(screen.getByLabelText('Ben'));
  expect(screen.getByText('Choose at least one other person.')).toBeTruthy();
  expect(button('Start')).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByLabelText('Pass one phone around'));
  expect(screen.getByText('You take turns on this device. The answers stay on it.')).toBeTruthy();
});

it('waits without a result, then shows the best match and saves the pick', async () => {
  server.world.orders.everyone = [2, 1];
  await open();
  await press('Start');
  expect(heading().textContent).toBe('Movie 2 Movie 1 of 3');
  expect(screen.getByText('1h 32m · Drama')).toBeTruthy();
  await press('Yes, tonight', 'I’d be fine with it', 'Not tonight');
  expect(heading().textContent).toBe('Waiting for Ben');
  expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual(['YouFinished', 'BenStill answering']);

  await benFinishes('yes');
  expect(heading().textContent).toBe('Waiting for Ben');
  await pass(5_000);
  expect(heading().textContent).toBe('Best for tonight');
  expect(document.activeElement).toBe(heading());
  expect(screen.getAllByRole('radio').map((radio) => radio.closest('label')!.textContent)).toEqual([
    'Movie 2 You both said yes 1st in everyone’s order ',
    'Movie 1 One yes, one fine with it 2nd in everyone’s order ',
  ]);
  expect(screen.getByText('1 other movie didn’t suit everyone.')).toBeTruthy();
  expect(document.body.textContent).not.toContain('Not tonight');

  await press('Watch this one');
  expect(server.changes.at(-1)).toBe('PUT pick {"tmdbId":602}');
  expect(button('✓ Tonight’s pick').getAttribute('aria-disabled')).toBe('true');
  // Ben picks another one, which shows here without a reload.
  await asBen('PUT', 'pick', { tmdbId: 601 });
  await pass(10_000);
  expect(screen.getByRole('radio', { checked: true }).closest('label')!.textContent).toContain('Movie 1');
});

it('says when nothing suits everyone, and starts over only after asking', async () => {
  await open();
  await press('Start', 'Not tonight', 'Not tonight', 'Not tonight');
  await benFinishes('yes');
  await pass(5_000);
  expect(heading().textContent).toBe('Nothing suits everyone');
  expect(screen.queryByRole('button', { name: 'Watch this one' })).toBeNull();
  await press('Try 8 more');
  expect(screen.getByText('There are no more movies on this list to vote on.')).toBeTruthy();

  await press('Start over');
  expect(screen.getByText('This ends the vote for everyone in it and deletes the answers.')).toBeTruthy();
  expect(document.activeElement).toBe(button('Cancel'));
  await press('Cancel');
  expect(heading().textContent).toBe('Nothing suits everyone');
  await press('Start over', 'Yes, start over');
  expect(heading().textContent).toBe('Who’s watching?');
});

it('stops asking about a vote that another one replaced', async () => {
  await open();
  await press('Start', 'Yes, tonight', 'Yes, tonight', 'Yes, tonight', 'Start over');
  const { vote } = await asBen('GET', 'vote');
  await asBen('DELETE', `vote/${vote.id}`);
  await asBen('POST', 'vote', { memberIds: [server.world.idOf('ana')] });
  await pass(5_000);
  expect(heading().textContent).toBe('Movie 1 Movie 1 of 3');
  expect(screen.queryByRole('button', { name: 'Yes, start over' })).toBeNull();
  expect(button('Start over')).toBeTruthy();
});

it('says when the vote can’t load, is someone else’s or the list is gone', async () => {
  server.fail = () => new Response('Oops', { status: 500 });
  await open();
  expect(heading().textContent).toBe('We couldn’t load the vote');
  server.fail = null;
  server.world.join('cat', 'Cat');
  await asBen('POST', 'vote', { memberIds: [server.world.idOf('cat')] });
  await press('Try again');
  expect(heading().textContent).toBe('A vote is open');
  expect(screen.getByText('Ben and Cat are choosing a movie. You weren’t asked this time.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
  server.world.leave('ana');
  await pass(10_000);
  expect(heading().textContent).toBe('This list isn’t available');
});

it('shows on the list what is going on tonight, also after coming back to the page', async () => {
  const list = { accountId: `ana-${accounts}`, listId: LIST };
  await open(<><TonightRow {...list} /><TonightButton {...list} /></>);
  // One of the two at a time: the button until there is something to say.
  const row = () => screen.queryByRole('link')?.textContent;
  expect(screen.getByRole('link').getAttribute('href')).toBe(`/watchlist/${LIST}/tonight`);
  expect(row()).toBe('Pick for tonight');
  await asBen('POST', 'vote', { memberIds: [server.world.idOf('ana')] });
  await benFinishes('yes');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await pass();
  expect(row()).toContain('Ben is waiting for you');
  await asBen('PUT', 'pick', { tmdbId: 603 });
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await pass();
  expect(row()).toContain('Tonight: Movie 3');
  server.world.leave('ben');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await pass();
  expect(row()).toBeUndefined();
});

/** To a result where all three movies suit Ana and Ben. */
async function openResult() {
  await open();
  await press('Start', 'Yes, tonight', 'Yes, tonight', 'Yes, tonight');
  await benFinishes('yes');
  await pass(5_000);
  expect(heading().textContent).toBe('Best for tonight');
}
const CROSS = 'Cross them out, taking turns on this device until one movie is left';
const UNDO = 'Undo the last one crossed out';

it('lets people cross movies out in turns, undo, and pick the one left', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.9);
  await openResult();
  const sent = server.changes.length;
  await press(CROSS);
  expect(heading().textContent).toBe('Ben, cross one out. Left: Movie 1, Movie 2, and Movie 3');
  expect(document.activeElement).toBe(heading());
  expect(screen.getByText('3 movies left')).toBeTruthy();
  expect(screen.queryByRole('button', { name: UNDO })).toBeNull();

  await press('Cross out Movie 2 You both said yes');
  expect(heading().textContent).toBe('Ana, cross one out. Left: Movie 1 and Movie 3');
  expect(document.activeElement).toBe(heading());
  expect(screen.getAllByRole('listitem')[1].textContent).toContain('Crossed out: Movie 2');
  // The second click of a double click takes nobody's turn.
  fireEvent.click(button('Cross out Movie 1 You both said yes'), { detail: 2 });
  expect(heading().textContent).toContain('Ana');

  await press('Cross out Movie 1 You both said yes');
  expect(heading().textContent).toBe('Movie 3 is the one left');
  expect(screen.queryByRole('button', { name: /^Cross out/ })).toBeNull();
  await press(UNDO);
  expect(heading().textContent).toBe('Ana, cross one out. Left: Movie 1 and Movie 3');
  await press('Cross out Movie 3 You both said yes');
  expect(server.changes).toHaveLength(sent);

  // A pick that can't be saved stays here, with the reason.
  server.fail = () => new Response('Oops', { status: 500 });
  await press('Watch this one');
  expect(screen.getByText('That didn’t work. Check your connection, then try again.')).toBeTruthy();
  expect(heading().textContent).toBe('Movie 1 is the one left');
  server.fail = null;
  await press('Watch this one');
  expect(server.changes.at(-1)).toBe('PUT pick {"tmdbId":601}');
  expect(heading().textContent).toBe('Best for tonight');
  expect(document.activeElement).toBe(heading());
  expect(button('✓ Tonight’s pick')).toBeTruthy();
});

it('forgets what was crossed out when people go back to the result, or another vote takes its place', async () => {
  await openResult();
  const sent = server.changes.length;
  await press(CROSS, 'Cross out Movie 1 You both said yes', 'Back to the result');
  expect(heading().textContent).toBe('Best for tonight');
  expect(screen.getByRole('radio', { checked: true }).closest('label')!.textContent).toContain('Movie 1');
  await press(CROSS);
  expect(screen.getByText('3 movies left')).toBeTruthy();
  expect(server.changes).toHaveLength(sent);

  const { vote } = await asBen('GET', 'vote');
  await asBen('DELETE', `vote/${vote.id}`);
  await pass(10_000);
  expect(heading().textContent).toBe('Who’s watching?');
});

it('doesn’t offer crossing out when one movie suits everyone', async () => {
  await open();
  await press('Start', 'Yes, tonight', 'Not tonight', 'Not tonight');
  await benFinishes('yes');
  await pass(5_000);
  expect(screen.getAllByRole('radio')).toHaveLength(1);
  expect(screen.queryByRole('button', { name: /Cross them out/ })).toBeNull();
});

it('leaves out what ran out in a vote for a theater that someone else started', async () => {
  [30, 60, 90].forEach((minutes, index) => server.world.playing.set(601 + index, [minutes]));
  await asBen('POST', 'vote', {
    date: new Date().toISOString().slice(0, 10), memberIds: [server.world.idOf('ana')], place: 'theater', zip: '72712',
  });
  await benFinishes('yes');
  await open();
  await press('Yes, tonight', 'Yes, tonight', 'Yes, tonight');
  expect(screen.getAllByRole('radio')).toHaveLength(3);
  await press(CROSS);
  await pass(60 * 60_000);
  expect(heading().textContent).toBe('Movie 3 is the one left');
  await pass(30 * 60_000);
  expect(heading().textContent).toBe('Nothing left tonight');
  await press('Start another vote');
  expect(heading().textContent).toBe('Who’s watching?');
});
