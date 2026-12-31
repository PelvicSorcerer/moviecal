/** MOV-719: who hears about tonight's vote, and in which words. */
import { describe, expect, it } from 'vitest';

import { voteNews, type VoteView } from '../src/lib/watchlist-vote';
import { voteNewsText } from '../src/lib/watchlist-vote/news';

/** A finished vote as Ana sees it, with an answer and a movie that must go nowhere. */
const vote = (...ids: string[]) => ({
  everyoneFinished: true,
  id: 'vote-id',
  movies: [{ movie: { title: 'Dune', tmdbId: 603 }, yourAnswer: 'no' }],
  people: ids.map((id) => ({ finished: true, id, isYou: id === 'ana', name: id === 'dan' ? null : id.toUpperCase() })),
  result: { movies: [{ fine: 0, no: 1, tmdbId: 603, yes: 1 }], nothingSuitsEveryone: true },
  place: 'home',
  startedAt: '2026-12-29T01:00:00.000Z',
  youAreInIt: true,
}) as unknown as VoteView;

it('is everyone in the vote but the person who did it, and nothing else about the vote', () => {
  expect(voteNews('vote-finished', vote('ben', 'ana', 'dan'))).toEqual({
    actorId: 'ana', actorName: 'ANA', kind: 'vote-finished', place: 'home', recipientIds: ['ben', 'dan'],
    startedAt: '2026-12-29T01:00:00.000Z', voteId: 'vote-id',
  });
  expect(voteNews('vote-started', vote('ana'))).toBeNull();
  expect(voteNews('vote-started', vote('ben', 'cat'))).toBeNull();
});

describe('the words', () => {
  it('name the list, and whoever started', () => {
    expect(voteNewsText({ actorName: 'Ana', kind: 'vote-started', place: 'home' }, 'Movie night')).toEqual({
      body: 'Vote on movies from “Movie night”.', title: 'Ana wants to pick a movie for tonight',
    });
    expect(voteNewsText({ actorName: null, kind: 'vote-started', place: 'home' }, 'x'.repeat(80))).toEqual({
      body: `Vote on movies from “${'x'.repeat(39)}…”.`, title: 'Someone wants to pick a movie for tonight',
    });
  });

  it('say that a vote is for a theater, never where', () => {
    const theater = { ...vote('ana', 'ben'), date: '2026-12-30', place: 'theater', ranOut: 0, zip: '72712' } as VoteView;
    const news = voteNews('vote-started', theater)!;
    expect(JSON.stringify(news)).not.toContain('72712');
    expect(voteNewsText(news, 'Movie night')).toEqual({
      body: 'Vote on movies from “Movie night”.', title: 'ANA wants to pick a movie to see at a theater tonight',
    });
  });

  it('name nobody who finished or asked for more, which could hint at an answer', () => {
    expect(voteNewsText({ actorName: 'Ana', kind: 'vote-more', place: 'theater' }, 'Movie night')).toEqual({
      body: 'The vote on “Movie night” goes on.', title: 'More movies to vote on',
    });
    expect(voteNewsText({ actorName: 'Ana', kind: 'vote-finished', place: 'theater' }, 'Movie night')).toEqual({
      body: 'Everyone has voted on “Movie night”.', title: 'The result is ready',
    });
  });
});
