import type { OrderChange } from './arrange';
import type { ItemInList } from './types';

/**
 * `movie` is the one being placed, `other` the one that has a place. `closeEnough` goes
 * with the answers so far, in the middle of what is left.
 */
export type PlacingAnswer = 'cantChoose' | 'closeEnough' | 'movie' | 'other';

export const MOST_QUESTIONS_FOR_ONE_MOVIE = 3;

/**
 * The questions that find one movie's place among the ones already placed: each asks
 * which of two the person would rather watch, starting in the middle and halving. The
 * iPhone app asks the same ones (`PlacingQuestions.swift`), so both are tested with
 * `ios/MoviecalTests/Watchlist/PlacingQuestionsExamples.json`.
 */
export interface PlacingQuestions {
  answers: PlacingAnswer[];
  movie: ItemInList;
  /** The placed movies the person can see, first one first, without `movie`. */
  placed: ItemInList[];
}

export function startPlacing(movie: ItemInList, placed: readonly ItemInList[]): PlacingQuestions {
  return { answers: [], movie, placed: placed.filter((item) => item.id !== movie.id) };
}

export const withAnswer = (questions: PlacingQuestions, answer: PlacingAnswer): PlacingQuestions => (
  { ...questions, answers: [...questions.answers, answer] }
);

export const withoutLastAnswer = (questions: PlacingQuestions): PlacingQuestions => (
  { ...questions, answers: questions.answers.slice(0, -1) }
);

/** How many questions it can take from the start. Each one halves the places that are left. */
export const mostQuestionsFor = ({ placed }: PlacingQuestions): number => (
  Math.min(MOST_QUESTIONS_FOR_ONE_MOVIE, Math.ceil(Math.log2(placed.length + 1)))
);

/** Which movie to ask about next, or the change that puts this one in its place. */
export function nextInPlacing(
  { answers, movie, placed }: PlacingQuestions,
): { change: OrderChange; other?: undefined } | { change?: undefined; other: ItemInList } {
  const below = (above: number, roughly: boolean) => ({
    change: { afterItemId: placed[above - 1]?.id ?? null, itemId: movie.id, kind: 'place', roughly },
  } as const);
  // How many movies can still be above it.
  let fewest = 0;
  let most = placed.length;

  for (const answer of answers) {
    const middle = Math.floor((fewest + most) / 2);

    if (answer === 'cantChoose') return below(middle + 1, true);
    if (answer === 'closeEnough') return below(middle, true);
    if (answer === 'movie') most = middle;
    else fewest = middle + 1;
  }

  if (fewest === most) return below(fewest, false);

  const middle = Math.floor((fewest + most) / 2);

  return answers.length === MOST_QUESTIONS_FOR_ONE_MOVIE ? below(middle, true) : { other: placed[middle] };
}
