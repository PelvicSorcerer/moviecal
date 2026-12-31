import { keepPlaying, type OnePhoneTheater } from './still-playing';
import type { ListPerson, OfferedMovie, RankedMovie, ShowtimesCredit, VoteAnswer, VoteView } from './types';

/** By TMDb id. */
export type Answers = Readonly<Record<number, VoteAnswer>>;

/** One person going through the movies. */
export interface Ballot {
  answers: Answers;
  /** The movie on screen. As many as there are movies once all have an answer. */
  index: number;
  movies: OfferedMovie[];
}

/** Opens at the movie the person went back to, otherwise at the first without an answer. */
export function openBallot(
  movies: OfferedMovie[], answers: Answers, wentBackTo: number | null,
): Ballot {
  const found = [
    movies.findIndex(({ movie }) => movie.tmdbId === wentBackTo),
    movies.findIndex(({ movie }) => !answers[movie.tmdbId]),
  ].find((index) => index >= 0);

  return { answers, index: found ?? movies.length, movies };
}

/** The movie before the one on screen. */
export const previousIn = ({ index, movies }: Ballot): number | null =>
  movies[index - 1]?.movie.tmdbId ?? null;

/**
 * The result, best first: movies nobody turned down, then the most yes, then the
 * order they were offered in, which is the order given.
 */
export function rankMovies(
  offered: RankedMovie[],
): { movies: RankedMovie[]; nothingSuitsEveryone: boolean } {
  return {
    movies: [...offered].sort((left, right) =>
      Number(left.no > 0) - Number(right.no > 0) || right.yes - left.yes),
    nothingSuitsEveryone: offered.every(({ no }) => no > 0),
  };
}

const idsOf = (movies: OfferedMovie[]) => movies.map(({ movie }) => movie.tmdbId);

/** The vote as the server would tell it now. A vote at home stays as it is. */
export function keepVotePlaying(vote: VoteView, now: number): VoteView {
  const movies = vote.place === 'theater' ? keepPlaying(vote.movies, now) : vote.movies;

  if (movies === vote.movies) return vote;

  return {
    ...vote,
    movies,
    ranOut: (vote.ranOut ?? 0) + vote.movies.length - movies.length,
    result: vote.result && rankMovies(vote.result.movies
      .filter(({ tmdbId }) => movies.some(({ movie }) => movie.tmdbId === tmdbId))),
  };
}

/** A vote where people pass one phone around. Its answers never leave the browser. */
export interface OnePhoneVote {
  /** One for each person. */
  answers: Answers[];
  /** The next person has yet to say that they have the phone. */
  isHandingOver: boolean;
  movies: OfferedMovie[];
  people: ListPerson[];
  startedAt: number;
  /** Left out of a vote at home. */
  theater?: OnePhoneTheater;
  /** Whose turn it is. As many as there are people once everyone has answered. */
  turn: number;
  wentBackTo: number | null;
}

export const startOnePhone = (
  people: ListPerson[], movies: OfferedMovie[], startedAt: number,
  theater?: Pick<OnePhoneTheater, 'credits' | 'date' | 'zip'>,
): OnePhoneVote => ({
  answers: people.map(() => ({})), isHandingOver: true, movies, people, startedAt, turn: 0, wentBackTo: null,
  ...(theater && { theater: { ...theater, offered: idsOf(movies), ranOut: 0 } }),
});

/** Like any vote, it's only for tonight. */
export const isOnePhoneOver = ({ startedAt }: OnePhoneVote, now: number) =>
  now - startedAt >= 12 * 60 * 60 * 1000;

/** Also once none of its movies plays any more. */
export const isOnePhoneFinished = ({ movies, people, turn }: OnePhoneVote) =>
  turn >= people.length || movies.length === 0;

export const onePhoneBallot = ({ answers, movies, turn, wentBackTo }: OnePhoneVote) =>
  openBallot(movies, answers[turn] ?? {}, wentBackTo);

/** Hands over to the next person with something to answer, if this one has nothing left. */
function endTurnIfDone(vote: OnePhoneVote): OnePhoneVote {
  let next = vote;

  while (!isOnePhoneFinished(next) && onePhoneBallot(next).index >= next.movies.length) {
    const turn = next.turn + 1;
    next = { ...next, isHandingOver: turn < next.people.length, turn };
  }

  return next;
}

export function answerOnOnePhone(vote: OnePhoneVote, answer: VoteAnswer): OnePhoneVote {
  const { index, movies } = onePhoneBallot(vote);
  const offered = movies[index];

  if (!offered || vote.isHandingOver || isOnePhoneFinished(vote)) return vote;

  const answers = vote.answers.map((given, turn) =>
    (turn === vote.turn ? { ...given, [offered.movie.tmdbId]: answer } : given));

  return endTurnIfDone({ ...vote, answers, wentBackTo: null });
}

/** The same vote if nothing has started. One at home stays as it is. */
export function keepOnePhonePlaying(vote: OnePhoneVote, now: number): OnePhoneVote {
  const { theater } = vote;
  const movies = theater ? keepPlaying(vote.movies, now) : vote.movies;

  if (!theater || movies === vote.movies) return vote;

  const ranOut = theater.ranOut + vote.movies.length - movies.length;

  return endTurnIfDone({ ...vote, movies, theater: { ...theater, ranOut } });
}

/** Everyone goes through these too. Earlier answers stay. */
export const addToOnePhone = (
  vote: OnePhoneVote, more: OfferedMovie[], credits: ShowtimesCredit[] = [],
): OnePhoneVote => ({
  ...vote, isHandingOver: true, movies: [...vote.movies, ...more], turn: 0,
  ...(vote.theater && {
    theater: {
      ...vote.theater,
      credits: [...vote.theater.credits, ...credits.filter(({ name }) =>
        !vote.theater!.credits.some((known) => known.name === name))],
      offered: [...vote.theater.offered, ...idsOf(more)],
    },
  }),
});

export const onePhoneResult = ({ answers, movies }: OnePhoneVote) =>
  rankMovies(movies.map(({ movie: { tmdbId } }) => {
    const count = (answer: VoteAnswer) => answers.filter((given) => given[tmdbId] === answer).length;

    return { fine: count('fine'), no: count('no'), tmdbId, yes: count('yes') };
  }));

/** "Ana, Sam and 2 other people", for those who have no name yet. */
export function namesOf(people: ListPerson[]): string {
  const named = people.flatMap(({ name }) => name ?? []);
  const others = people.length - named.length;
  const all = [
    ...named, ...(others === 0 ? [] : [others === 1 ? 'one other person' : `${others} other people`]),
  ];

  return [all.slice(0, -1).join(', '), all[all.length - 1]].filter(Boolean).join(' and ');
}

/** For a movie nobody turned down. */
export function describeTotals({ fine, yes }: RankedMovie): string {
  const isPair = yes + fine === 2;

  if (fine === 0) return isPair ? 'You both said yes' : 'Everyone said yes';
  if (yes === 0) return isPair ? 'You’re both fine with it' : 'Everyone’s fine with it';

  return isPair ? 'One yes, one fine with it' : `${yes} yes, ${fine} fine with it`;
}
