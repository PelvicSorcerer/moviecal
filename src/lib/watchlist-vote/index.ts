import { normalizeName } from '../friends';
import { readId } from '../friends/read-id';
import { mapWatchlistMovieRow, toUtcIsoString } from '../watchlist';
import { VoteError, listNotFound } from './errors';
import { chooseMovies, toOfferedMovie } from './movies';
import type { ListPerson, OfferedMovie, PickView, VoteRepository } from './types';

export { VoteError } from './errors';
export type * from './types';

/** `repository` acts for the person who is asking. */
interface OnList {
  repository: VoteRepository;
  watchlistId: string;
}

const NAME_LENGTH = 40;

const noMovies = () => new VoteError('no_movies', 'There are no movies on this list to vote on.');

function requireListId({ watchlistId }: OnList): string {
  const id = readId(watchlistId);

  if (!id) {
    throw listNotFound();
  }

  return id;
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

/** Refuses when there is nothing left to offer. */
async function requireMovies({ listId, memberIds, offeredTmdbIds, repository }: {
  listId: string;
  memberIds: string[];
  offeredTmdbIds: ReadonlySet<number>;
  repository: VoteRepository;
}) {
  const items = await repository.listItems(listId);
  const movies = chooseMovies({
    items,
    offeredTmdbIds,
    watchedMovieIds: await repository.listWatchedMovieIds(
      listId, memberIds, items.flatMap(({ movie }) => movie?.id ?? []),
    ),
  });

  if (movies.length === 0) {
    throw noMovies();
  }

  return movies;
}

/**
 * The movies for a vote on one phone, whose answers never leave it. `offered` are the
 * TMDb ids it has shown already.
 */
export async function chooseForOnePhone(
  args: OnList & { memberIds: unknown; offered: unknown },
): Promise<OfferedMovie[]> {
  const { listId, memberIds } = await requireVoters(args);
  const offered = args.offered ?? [];

  if (!Array.isArray(offered) || !offered.every(Number.isInteger)) {
    throw new VoteError('invalid_input', 'The movies offered so far must be a list of TMDb ids.');
  }

  return (await requireMovies({
    listId, memberIds, offeredTmdbIds: new Set(offered), repository: args.repository,
  })).map(toOfferedMovie);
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
  const movie = (await args.repository.listItems(listId))
    .find(({ movie: row }) => row?.tmdb_id === args.tmdbId)?.movie;

  if (!movie) {
    throw new VoteError('movie_not_found', 'That movie is not on this list.');
  }

  await args.repository.setPick(listId, movie.id);

  return getPick(args);
}
