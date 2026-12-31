import { normalizeName } from '../friends';
import { readId } from '../friends/read-id';
import { mapWatchlistMovieRow, toUtcIsoString, type WatchlistMovieRow } from '../watchlist';
import { VoteError, listNotFound, tryAgain, voteOver } from './errors';
import { chooseMovies, rankMovies, toOfferedMovie } from './movies';
import { chooseMoviesAtTheater, creditsFor, readTheaterArea } from './theater';
import type {
  ListPerson, MoviePlace, MoviePlaces, OfferedMovie, PickView, ShowtimesCredit, StoredVote, TheaterArea, VoteAnswer,
  VoteRepository, VoteShowings, VoteView,
} from './types';

export { VoteError } from './errors';
export { voteNews, type VoteNews } from './news';
export type * from './types';

/** `repository` acts for the person who is asking. */
interface OnList {
  repository: VoteRepository;
  watchlistId: string;
}

type OnVote = OnList & { voteId: string };

/** As sent. Without a `place` it is home, and a theater needs the others. */
interface Whereabouts {
  date?: unknown;
  place?: unknown;
  zip?: unknown;
}

const NAME_LENGTH = 40;
const ANSWERS: readonly unknown[] = ['yes', 'fine', 'no'];

const noMovies = () => new VoteError('no_movies', 'There are no movies on this list to vote on.');
const nameRequired = () =>
  new VoteError('name_required', 'Choose the name others on this list will see first.');

function requireListId({ watchlistId }: OnList): string {
  const id = readId(watchlistId);

  if (!id) {
    throw listNotFound();
  }

  return id;
}

/** The movies keep the order they were offered in. Their places are as they are now. */
async function toView(
  repository: VoteRepository,
  listId: string,
  vote: StoredVote,
): Promise<VoteView> {
  const [found, places] = await Promise.all([
    repository.listMovies(vote.movies.map(({ movieId }) => movieId)),
    vote.movies.length > 0 ? repository.listPlaces(listId) : new Map<number, MoviePlace>(),
  ]);
  const rows = new Map(found.map((row) => [row.id, row]));
  const movies = vote.movies.flatMap(({ movieId, showings, totals, yourAnswer }) => {
    const row = rows.get(movieId);

    return row ? [{ offered: toOfferedMovie(row, places, showings), totals, yourAnswer }] : [];
  });

  return {
    everyoneFinished: vote.everyoneFinished,
    id: vote.id,
    movies: movies.map(({ offered, yourAnswer }) => ({ ...offered, yourAnswer })),
    people: vote.people,
    place: vote.place,
    result: vote.youAreInIt && vote.everyoneFinished
      ? rankMovies(movies.flatMap(({ offered, totals }) =>
        (totals ? [{ tmdbId: offered.movie.tmdbId, ...totals }] : [])))
      : null,
    startedAt: toUtcIsoString(vote.startedAt),
    youAreInIt: vote.youAreInIt,
    ...(vote.theater && {
      ...vote.theater, credits: creditsFor(movies.flatMap(({ offered }) => offered.showings ?? [])),
    }),
  };
}

/** Everyone on the list, with the names they chose. */
export async function listPeople(args: OnList): Promise<ListPerson[]> {
  return args.repository.listPeople(requireListId(args));
}

export async function setOwnName(args: OnList & { name: unknown }): Promise<ListPerson[]> {
  const listId = requireListId(args);
  // Before the name, so that an outsider gets the same answer whatever they send.
  await args.repository.listPeople(listId);
  await args.repository.setName(listId, normalizeName(args.name, 'Your name', NAME_LENGTH));

  return args.repository.listPeople(listId);
}

/** The people voting: the caller, and one or more others on the list. */
async function requireVoters(args: OnList & { memberIds: unknown }) {
  const listId = requireListId(args);
  const people = await args.repository.listPeople(listId);
  const me = people.find(({ isYou }) => isYou);

  if (!me) {
    throw listNotFound();
  }

  const askedIds = Array.isArray(args.memberIds) ? args.memberIds.map(readId) : [];
  const memberIds = people.map(({ id }) => id).filter((id) => id === me.id || askedIds.includes(id));

  if (askedIds.some((id) => !people.some((person) => person.id === id))) {
    throw new VoteError('member_not_found', 'That person is not on this list.');
  }

  if (memberIds.length < 2) {
    throw new VoteError('invalid_input', 'Ask one or more other people on the list.');
  }

  return { listId, me, memberIds };
}

/**
 * The next movies to offer, with their showings for a theater, and the places they were
 * chosen by. Refuses when there are none.
 */
async function requireMovies({ area, listId, memberIds, offeredItemIds, offeredTmdbIds, repository }: {
  /** Null for a vote at home. */
  area: TheaterArea | null;
  listId: string;
  memberIds: string[];
  offeredItemIds?: ReadonlySet<string>;
  offeredTmdbIds: ReadonlySet<number>;
  repository: VoteRepository;
}): Promise<{
  movies: WatchlistMovieRow[]; places: MoviePlaces; showings?: VoteShowings;
}> {
  const [items, places] = await Promise.all([
    repository.listItems(listId), repository.listPlaces(listId),
  ]);
  const from = {
    items,
    offeredItemIds,
    offeredTmdbIds,
    places,
    watchedMovieIds: await repository.listWatchedMovieIds(
      listId, memberIds, items.flatMap(({ movie }) => movie?.id ?? []),
    ),
  };
  const chosen = area
    ? await chooseMoviesAtTheater(from, area, repository)
    : { movies: await chooseMovies({ ...from, lookUpAtHome: repository.lookUpAtHome }) };

  if (chosen.movies.length === 0) {
    throw noMovies();
  }

  return { ...chosen, places };
}

/**
 * Tonight's vote on a list, or null when none is open. Also null for someone who wasn't
 * asked once every movie ran out: nothing is being decided, and they can start another.
 */
export async function getVote(args: OnList): Promise<VoteView | null> {
  const { repository } = args;
  const listId = requireListId(args);
  const vote = await repository.readVote(listId);

  if (vote && !vote.youAreInIt && vote.place === 'theater' && !await repository.isUnderWay(listId)) {
    return null;
  }

  return vote && toView(repository, listId, vote);
}

/**
 * Starts a vote, or opens the one that is already going, whoever was asked and wherever
 * they are watching this time. One whose movies all ran out isn't going any more.
 */
export async function startVote(
  args: OnList & Whereabouts & { memberIds: unknown },
): Promise<{ started: boolean; vote: VoteView }> {
  const { repository } = args;
  const current = await getVote(args);

  // Only a theater vote without movies can have run out, and `getVote` has asked already
  // for someone who isn't in it.
  if (current && (
    current.place === 'home' || !current.youAreInIt || current.movies.length > 0
    || await repository.isUnderWay(requireListId(args))
  )) {
    return { started: false, vote: current };
  }

  const { listId, me, memberIds } = await requireVoters(args);
  const area = readTheaterArea(args);

  if (me.name === null) {
    throw nameRequired();
  }

  const { movies, showings } = await requireMovies({
    area, listId, memberIds, offeredTmdbIds: new Set(), repository,
  });
  const started = await repository.start(
    listId, memberIds.filter((id) => id !== me.id), movies.map(({ id }) => id),
    area && showings ? { ...area, showings } : undefined,
  );
  const vote = await getVote(args);

  if (!vote) {
    throw tryAgain();
  }

  return { started, vote };
}

/**
 * The movies for a vote on one phone, whose answers never leave it. `offered` are the
 * TMDb ids it has shown already.
 */
export async function chooseForOnePhone(
  args: OnList & Whereabouts & { memberIds: unknown; offered: unknown },
): Promise<{ /** Only for a theater. */ credits?: ShowtimesCredit[]; movies: OfferedMovie[] }> {
  const { listId, memberIds } = await requireVoters(args);
  const area = readTheaterArea(args);
  const offered = args.offered ?? [];

  if (!Array.isArray(offered) || !offered.every(Number.isInteger)) {
    throw new VoteError('invalid_input', 'The movies offered so far must be a list of TMDb ids.');
  }

  const { movies, places, showings } = await requireMovies({
    area, listId, memberIds, offeredTmdbIds: new Set(offered), repository: args.repository,
  });

  return {
    movies: movies.map((row) => toOfferedMovie(row, places, showings?.get(row.id))),
    ...(showings && { credits: creditsFor([...showings.values()].flat()) }),
  };
}

/** The list's open vote, if it is this one and the caller is in it. */
async function requireVote(args: OnVote): Promise<StoredVote> {
  const vote = await args.repository.readVote(requireListId(args));

  if (!vote || vote.id !== readId(args.voteId)) {
    throw voteOver();
  }

  if (!vote.youAreInIt) {
    throw new VoteError('not_in_vote', 'You were not asked to this vote.');
  }

  return vote;
}

async function requireCurrentView(args: OnList): Promise<VoteView> {
  const vote = await getVote(args);

  if (!vote) {
    throw voteOver();
  }

  return vote;
}

function readAnswers(value: unknown): Map<string, VoteAnswer> {
  const answers = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.entries(value) : [];

  if (
    answers.length === 0
    || !answers.every(([id, answer]) => /^[1-9]\d*$/.test(id) && ANSWERS.includes(answer))
  ) {
    throw new VoteError('invalid_input', 'Answer yes, fine or no for one or more movies.');
  }

  return new Map(answers);
}

/** Saves answers by TMDb id. Movies not named keep theirs, and ones not in the vote are skipped. */
export async function saveAnswers(args: OnVote & { answers: unknown }): Promise<VoteView> {
  const vote = await requireVote(args);
  const answers = readAnswers(args.answers);

  if (vote.people.find(({ isYou }) => isYou)?.name == null) {
    throw nameRequired();
  }

  const rows = await args.repository.listMovies(vote.movies.map(({ movieId }) => movieId));
  const changed = vote.movies.flatMap(({ movieId, yourAnswer }) => {
    const tmdbId = rows.find(({ id }) => id === movieId)?.tmdb_id;
    const answer = answers.get(String(tmdbId));

    return answer && answer !== yourAnswer ? [[movieId, answer] as const] : [];
  });

  // The same answers again change nothing, so they are fine also once answers are closed.
  if (changed.length > 0) {
    await args.repository.saveAnswers(vote.id, Object.fromEntries(changed));
  }

  return requireCurrentView(args);
}

/**
 * Says that the caller has answered everything. The result opens once everyone has.
 * `openedResult` is whether that happened with this request, and never for a repeat.
 */
export async function finishVote(args: OnVote): Promise<{ openedResult: boolean; vote: VoteView }> {
  const { id, people } = await requireVote(args);
  await args.repository.finish(id);
  const vote = await requireCurrentView(args);
  const hadFinished = people.some(({ finished, isYou }) => isYou && finished);

  return { openedResult: vote.id === id && vote.everyoneFinished && !hadFinished, vote };
}

/**
 * Offers more movies once everyone has finished. Before that it changes nothing, so
 * two people who ask at once, or a request sent twice, get one set and not two. A
 * theater vote looks again near its own ZIP code.
 */
export async function addMoreMovies(args: OnVote): Promise<{ added: boolean; vote: VoteView }> {
  const { repository } = args;
  const vote = await requireVote(args);
  let added = false;

  if (vote.everyoneFinished) {
    const offered = await repository.listMovies(vote.movies.map(({ movieId }) => movieId));
    const { movies, showings } = await requireMovies({
      area: vote.theater,
      listId: requireListId(args),
      memberIds: vote.people.map(({ id }) => id),
      // Movies that ran out are not among the vote's movies any more.
      offeredItemIds: vote.theater ? await repository.listOfferedItemIds(vote.id) : undefined,
      offeredTmdbIds: new Set(offered.map((row) => row.tmdb_id)),
      repository,
    });
    added = await repository.addMovies(vote.id, movies.map(({ id }) => id), showings);
  }

  return { added, vote: await requireCurrentView(args) };
}

/** Ends the vote for everyone and deletes the answers. Fine when it is over already. */
export async function endVote(args: OnVote): Promise<void> {
  try {
    await args.repository.end((await requireVote(args)).id);
  } catch (error) {
    if (!(error instanceof VoteError && error.code === 'vote_over')) {
      throw error;
    }
  }
}

/** Tonight's pick, or null. */
export async function getPick(args: OnList): Promise<PickView | null> {
  const pick = await args.repository.readPick(requireListId(args));
  const [row] = pick ? await args.repository.listMovies([pick.movieId]) : [];

  return pick && row
    ? {
        movie: mapWatchlistMovieRow(row),
        pickedAt: toUtcIsoString(pick.pickedAt),
        pickedBy: pick.pickedBy,
      }
    : null;
}

/** Picks a movie on the list for tonight, with or without a vote. A later pick replaces it. */
export async function setPick(args: OnList & { tmdbId: unknown }): Promise<PickView | null> {
  const listId = requireListId(args);
  await args.repository.listPeople(listId);

  if (!Number.isInteger(args.tmdbId)) {
    throw new VoteError('invalid_input', 'Name the movie by its TMDb id.');
  }

  const movie = (await args.repository.listItems(listId))
    .find(({ movie: row }) => row?.tmdb_id === args.tmdbId)?.movie;

  if (!movie) {
    throw new VoteError('movie_not_found', 'That movie is not on this list.');
  }

  await args.repository.setPick(listId, movie.id);

  return getPick(args);
}
