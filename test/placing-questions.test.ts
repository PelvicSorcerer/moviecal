import { expect, it } from 'vitest';

import {
  mostQuestionsFor,
  nextInPlacing,
  startPlacing,
  withAnswer,
  withoutLastAnswer,
  type PlacingAnswer,
} from '../src/lib/watchlist/placing-questions';
// The iPhone app is tested with the same ones.
import shared from '../ios/MoviecalTests/Watchlist/PlacingQuestionsExamples.json';
import { buildWatchlistItem } from './support';

const movie = (id: string) => buildWatchlistItem({ id });
const start = (placed: string) => startPlacing(movie('new'), [...placed].map(movie));

/** What was asked for these answers, and where the movie went. */
function place(placed: string, answers: PlacingAnswer[]) {
  let questions = start(placed);
  let asks = '';

  for (const answer of answers) {
    asks += nextInPlacing(questions).other?.id;
    questions = withAnswer(questions, answer);
  }

  return { asks, change: nextInPlacing(questions).change };
}

it.each(shared.examples)('among "$placed", $answers', ({ after, answers, asks, placed, roughly }) => {
  expect(place(placed, answers as PlacingAnswer[])).toEqual({
    asks, change: { afterItemId: after, itemId: 'new', kind: 'place', roughly },
  });
});

/** The most questions one movie can take. */
function mostQuestions(questions: ReturnType<typeof start>): number {
  if (nextInPlacing(questions).change) return 0;

  return 1 + Math.max(...(['cantChoose', 'movie', 'other'] as const)
    .map((answer) => mostQuestions(withAnswer(questions, answer))));
}

it.each(shared.rounds)('asks $mostQuestions at most for $picked movies after $placed', (round) => {
  const each = Array.from({ length: round.picked }, (_, index) => (
    mostQuestions(startPlacing(movie('new'), Array.from({ length: round.placed + index }, (_entry, id) => movie(`${id}`))))
  ));

  expect(each.reduce((sum, count) => sum + count, 0)).toBe(round.mostQuestions);
});

it('puts a movie exactly right while seven or fewer are placed', () => {
  for (let count = 0; count <= 7; count += 1) {
    const placed = 'abcdefg'.slice(0, count);

    for (let above = 0; above <= count; above += 1) {
      let questions = start(placed);
      let next = nextInPlacing(questions);

      while (next.other) {
        questions = withAnswer(questions, placed.indexOf(next.other.id) < above ? 'other' : 'movie');
        next = nextInPlacing(questions);
      }

      expect(next.change).toMatchObject({ afterItemId: placed[above - 1] ?? null, roughly: false });
    }
  }
});

it.each([[2, 2, 0], [7, 3, 0], [8, 3, 1], [30, 3, 2]])(
  'among %i movies, asks %i questions at most and lands within %i places', (count, questionCount, places) => {
    const ids = Array.from({ length: count }, (_, index) => `${index}`);
    let most = 0;
    let furthest = 0;

    for (let above = 0; above <= count; above += 1) {
      let questions = startPlacing(movie('new'), ids.map(movie));
      let next = nextInPlacing(questions);

      while (next.other) {
        questions = withAnswer(questions, Number(next.other.id) < above ? 'other' : 'movie');
        next = nextInPlacing(questions);
      }

      const change = next.change as { afterItemId: string | null };
      const landed = change.afterItemId === null ? 0 : Number(change.afterItemId) + 1;
      most = Math.max(most, questions.answers.length);
      furthest = Math.max(furthest, Math.abs(landed - above));
    }

    expect({ furthest, most }).toEqual({ furthest: places, most: questionCount });
    expect(mostQuestionsFor(startPlacing(movie('new'), ids.map(movie)))).toBe(questionCount);
  },
);

it('goes back one question, and never asks about the movie itself', () => {
  const answered = withAnswer(withAnswer(start('abcdefg'), 'movie'), 'other');

  expect(nextInPlacing(withoutLastAnswer(answered)).other?.id).toBe('b');
  expect(startPlacing(movie('b'), ['a', 'b', 'c'].map(movie)).placed.map((item) => item.id)).toEqual(['a', 'c']);
});
