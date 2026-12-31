import { readLookupsLeft, readStoredAreas, saveLookupsLeft, saveRegionList } from '../supabase/area-checks';
import type { ServerSupabaseClient } from '../supabase/server';
import { loadTheaterCheck } from '../supabase/theater-checks';
import { findAmcProgram, readAmcApiKey, type AmcProgram } from './amc';
import {
  findAreaPrograms,
  findMoviePrograms,
  findRegionTheaters,
  findTitleListings,
  isAmcTheater,
  nextWeeklyReset,
  readApiCinemaKey,
  WeeklyLimitError,
  type LocalWindow,
  type ProgramShowing,
  type TheaterProgram,
} from './api-cinema';
import { findWeekStart, isMonthOld, isTooBig } from './check-areas';
import { findMoment } from './clock';
import { keep, readKept } from './kept-answers';
import { LookupBudget, TooFewLookupsError } from './lookup-budget';
import { findRegionsNear, isNear, listAreasNear, type RegionList } from './nearby-theaters';
import {
  SHOWTIMES_RADIUS_MILES,
  ShowtimesBusyError,
  type Showing,
  type TheaterShowtimes,
  type TheaterStatus,
} from './shared';
import { isFreshCheck, isTitlePlaying, simplifyTitle } from './theater-status';
import { isNewMovie, judgeListings, type MovieByTitle, type TitleAnswer, type TitleVerdict } from './title-listings';
import { findZipCoordinates, milesBetween, type Coordinates } from './zip-codes';

/** Which movies still have a showing to come on one day near a ZIP code. */

/** Of the 100 lookups a week, for the ordinary showtimes search. */
export const LOOKUPS_KEPT_FOR_SEARCHES = 10;
/** Areas that take more together are too big: then each movie is asked about. */
const MAX_AREA_LOOKUPS = 10;
/** Asking movie by movie stops at either. */
const MAX_MOVIE_LOOKUPS = 16;
const ENOUGH_MOVIES = 8;
/** Of titles without a TMDb id at theaters nearby, where the areas were read. */
const MAX_TITLE_LOOKUPS = 3;
/** Time to get there. */
const HEAD_START_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface MovieToFind extends MovieByTitle {
  /** As TMDb has it. Without one, AMC's own times can't be used for the movie. */
  imdbId?: string;
  theaterStatus: TheaterStatus;
}

export interface ShowingToCome extends Showing {
  /** The exact moment of `startsAt`, ISO 8601. */
  startsAtMoment: string;
}

export interface TheaterToGoTo extends Omit<TheaterShowtimes, 'showings'> {
  source: 'amc' | 'api-cinema';
  /** At least one, earliest first. */
  showings: ShowingToCome[];
}

export interface MovieStillPlaying {
  tmdbId: number;
  /** At least one, nearest first. */
  theaters: TheaterToGoTo[];
}

export type TonightAnswer = { /** How many lookups this took. */ lookups: number } & (
  | {
    status: 'found';
    /** In the order asked. Empty only when it is certain that none plays. */
    movies: MovieStillPlaying[];
    /** TMDb ids of movies this can't tell about, such as those after the first eight found in a big metro. */
    notChecked: number[];
  }
  /** `resetsAt` is when lookups start again, ISO 8601. */
  | { status: 'limit-reached'; resetsAt: string }
  /** `mayStart` said no, and the answers already kept weren't enough. */
  | { status: 'too-many-lookups' }
  | { status: 'busy' | 'unavailable' | 'unknown-zip' }
);

export interface TonightQuestion {
  /** YYYY-MM-DD. A showing after midnight belongs to the next day. */
  date: string;
  /** Asked once, before the first lookup, and never when kept answers are enough. Without a yes, nothing is looked up. */
  mayStart?: () => Promise<boolean>;
  /** Best first. */
  movies: readonly MovieToFind[];
  now?: Date;
  zip: string;
}

class TooManyLookupsError extends Error {
  constructor() {
    super('The daily limit is reached.');
  }
}

interface Search extends Required<Omit<TonightQuestion, 'mayStart'>> {
  adminClient: ServerSupabaseClient;
  budget: LookupBudget;
  home: Coordinates;
  /** Call before anything that makes lookups. Refuses when none may be made. */
  start: () => Promise<void>;
  window: LocalWindow;
}

/** What was found, and the movies nothing can be said about, with the reason if one stopped the search. */
interface Outcome {
  movies: MovieStillPlaying[];
  notChecked: number[];
  stoppedBy?: unknown;
}

/**
 * The rest of the day, or null when it is over. The source reads the times on each
 * theater's own clock, which isn't known yet. By the sun, less an hour, is never later
 * than any clock in the US, and leaves most of what has started out of the lookups.
 */
function findWindow(date: string, home: Coordinates, now: Date): LocalWindow | null {
  const sunTime = new Date(now.getTime() + (home.longitude / 15 - 1) * HOUR_MS).toISOString().slice(0, 16);
  const from = sunTime > `${date}T00:00` ? sunTime : `${date}T00:00`;
  const to = `${date}T23:59`;

  return from <= to ? { from, to } : null;
}

/** The theaters around, by the stored lists where there are any. */
async function readRegions(
  { adminClient, budget, home, now, start }: Search,
  stored: RegionList[],
): Promise<RegionList[]> {
  const lists: RegionList[] = [];

  for (const region of findRegionsNear(home)) {
    let list = stored.find((each) => each.region === region);

    if (!list || isMonthOld(list.readAt, now)) {
      await start();
      list = { readAt: now.toISOString(), region, theaters: await findRegionTheaters(region, budget) };
      await saveRegionList(adminClient, list);
    }

    lists.push(list);
  }

  return lists;
}

/** Null when the areas take too many lookups. */
async function readAreas(
  { budget, date, now, start, window }: Search,
  areas: string[],
): Promise<TheaterProgram[] | null> {
  const programs: TheaterProgram[] = [];
  const missing: string[] = [];

  for (const area of areas) {
    const kept = await readKept<TheaterProgram[]>(`program ${area} ${date}`, now);

    if (kept) programs.push(...kept);
    else missing.push(area);
  }

  if (missing.length === 0) return programs;

  const tooBigKey = `too big ${missing.join(' ')} ${date}`;

  if (await readKept<boolean>(tooBigKey, now)) return null;

  await start();
  const read = await findAreaPrograms(missing, window, { budget, maxLookups: MAX_AREA_LOOKUPS });

  if (!read) {
    await keep(tooBigKey, true, now);

    return null;
  }

  for (const [area, theaters] of read) {
    await keep(`program ${area} ${date}`, theaters, now);
    programs.push(...theaters);
  }

  return programs;
}

const isSoonEnough = (moment: number, now: Date) => moment >= now.getTime() + HEAD_START_MS;

/**
 * A movie's showings that count, or null without any. `sourceIds` are the source's own
 * ids for the movie where it has no TMDb id.
 */
function findShowingsToCome(
  { home, now }: Pick<Search, 'home' | 'now'>,
  { imdbId, tmdbId }: MovieToFind,
  programs: readonly TheaterProgram[],
  amc: AmcProgram | null,
  sourceIds: readonly string[] = [],
): MovieStillPlaying | null {
  const isInTime = ({ soldOut, startsAtMoment }: ShowingToCome) =>
    !soldOut && isSoonEnough(Date.parse(startsAtMoment), now);
  const isOfMovie = ({ tmdbId: shownId, unmatched }: Pick<ProgramShowing, 'tmdbId' | 'unmatched'>) =>
    shownId === tmdbId || (unmatched?.movieId != null && sourceIds.includes(unmatched.movieId));
  const amcKnowsIt = imdbId !== undefined && amc !== null && amc.imdbIds.has(imdbId);
  const theaters = programs
    .filter((theater) => isNear(home, theater) && theater.showings.some(isOfMovie))
    .map(({ latitude, longitude, showings, timeZone, ...theater }): TheaterToGoTo => ({
      ...theater,
      distanceMiles: milesBetween(home, { latitude, longitude }),
      source: 'api-cinema',
      showings: showings.flatMap(({ tmdbId: shownId, unmatched, ...showing }) => {
        const moment = isOfMovie({ tmdbId: shownId, unmatched }) ? findMoment(showing.startsAt, timeZone) : null;

        return moment === null ? [] : [{ ...showing, startsAtMoment: new Date(moment).toISOString() }];
      }),
    }));

  // Only the source makes a movie count. AMC then only has better times.
  if (theaters.length === 0) return null;

  const best = amcKnowsIt ? [
    ...theaters.filter(({ name }) => !isAmcTheater(name)),
    ...amc.theaters
      .filter(({ distanceMiles }) => distanceMiles !== null && distanceMiles <= SHOWTIMES_RADIUS_MILES)
      .map((theater): TheaterToGoTo => ({
        ...theater,
        source: 'amc',
        showings: theater.showings.flatMap(({ imdbId: shownId, ...showing }) => (shownId === imdbId ? [showing] : [])),
      })),
  ] : theaters;
  const open = best
    .map((theater) => ({
      ...theater,
      showings: theater.showings.filter(isInTime)
        .sort((a, b) => a.startsAtMoment.localeCompare(b.startsAtMoment)),
    }))
    .filter(({ showings }) => showings.length > 0)
    .sort((a, b) => a.distanceMiles! - b.distanceMiles!);

  return open.length > 0 ? { tmdbId, theaters: open } : null;
}

/** The source's ids of what theaters nearby list with this title and no TMDb id, with a showing to come. */
function findIdsByTitle(
  { home, now }: Search,
  { title }: MovieToFind,
  programs: readonly TheaterProgram[],
): (string | null)[] {
  const wanted = simplifyTitle(title);

  return programs.filter((theater) => isNear(home, theater)).flatMap(({ showings, timeZone }) =>
    showings.flatMap(({ startsAt, unmatched }) => {
      if (!unmatched?.titles.includes(wanted)) return [];
      const moment = findMoment(startsAt, timeZone);

      return moment !== null && isSoonEnough(moment, now) ? [unmatched.movieId] : [];
    }));
}

/** Null when that takes a lookup and `maxLookups` leaves none. */
async function readVerdict(
  { budget, date, now, start }: Search,
  movie: MovieToFind,
  maxLookups: number,
): Promise<TitleVerdict | null> {
  const key = `title ${simplifyTitle(movie.title)}`;
  let answer = await readKept<TitleAnswer>(key, now);

  if (!answer) {
    if (maxLookups < 1) return null;
    await start();
    answer = await findTitleListings(movie.title, budget);
    await keep(key, answer, now);
  }

  return judgeListings(movie, date, answer);
}

/** By the programs of every area nearby. A failure keeps what was found before it. */
async function findInPrograms(
  search: Search,
  programs: readonly TheaterProgram[],
  amc: AmcProgram | null,
): Promise<Outcome> {
  const { budget, date, movies: asked } = search;
  const lookupsBefore = budget.used;
  const outcome: Outcome = { movies: [], notChecked: [] };

  for (const movie of asked) {
    let playing = findShowingsToCome(search, movie, programs, amc);
    const sourceIds = playing ? [] : findIdsByTitle(search, movie, programs);

    if (sourceIds.length > 0) {
      let verdict: TitleVerdict | null = null;

      if (!outcome.stoppedBy && outcome.movies.length < ENOUGH_MOVIES && isNewMovie(movie, date)) {
        try {
          verdict = await readVerdict(search, movie, MAX_TITLE_LOOKUPS - (budget.used - lookupsBefore));
        } catch (error) {
          outcome.stoppedBy = error;
        }
      }

      playing = verdict && findShowingsToCome(search, movie, programs, amc, verdict.ids);
      const known = [...verdict?.ids ?? [], ...verdict?.otherIds ?? []];

      if (!playing && !sourceIds.every((id) => id !== null && known.includes(id))) {
        outcome.notChecked.push(movie.tmdbId);
      }
    }

    if (playing) outcome.movies.push(playing);
  }

  return outcome;
}

/** For big metros. A failure keeps what was found before it. `areas` are those with a theater nearby. */
async function askMovieByMovie(search: Search, areas: string[], amc: AmcProgram | null): Promise<Outcome> {
  const { adminClient, budget, date, home, movies: asked, now, start, window, zip } = search;
  // The check of the whole US has none of the others playing anywhere.
  const candidates = asked.filter(({ theaterStatus }) => theaterStatus === 'playing' || theaterStatus === 'unknown');
  // A movie is only searched in the ZIP code's own region, so it can still play across the edge.
  const hasTheatersElsewhere = areas.some((area) => !area.startsWith(zip.slice(0, 2)));
  const lookupsBefore = budget.used;
  const lookupsLeft = () => MAX_MOVIE_LOOKUPS - (budget.used - lookupsBefore);
  const found = new Map<number, MovieStillPlaying>();
  /** What is certain not to play. */
  const ruledOut = new Set<number>();
  const byTitle: { isPartial: boolean; movie: MovieToFind }[] = [];

  type Programs = NonNullable<Awaited<ReturnType<typeof findMoviePrograms>>>;

  /** Null when it takes too many lookups. */
  async function readMovie(movie: { movieId: string } | { tmdbId: number }): Promise<Programs | null> {
    const name = 'tmdbId' in movie ? movie.tmdbId : `without id ${movie.movieId}`;
    const keyFor = (place: string) => `movie ${name} ${place} ${date}`;
    const kept = await readKept<Programs>(keyFor(zip.slice(0, 2)), now) ?? await readKept<Programs>(keyFor(zip), now);

    if (kept || lookupsLeft() < 1) return kept;

    await start();
    const programs = await findMoviePrograms({ center: home, movie, zip }, window, { budget, maxLookups: lookupsLeft() });
    // One that only looked close by is no answer for the rest of the region.
    if (programs) await keep(keyFor(programs.isPartial ? zip : zip.slice(0, 2)), programs, now);

    return programs;
  }

  async function askAll(): Promise<void> {
    for (const movie of candidates) {
      if (found.size === ENOUGH_MOVIES) return;

      const programs = await readMovie({ tmdbId: movie.tmdbId });
      if (!programs) return;

      const playing = findShowingsToCome(search, movie, programs.theaters, amc);
      if (playing) {
        found.set(movie.tmdbId, playing);
        continue;
      }

      const check = await loadTheaterCheck(adminClient);
      if (isTitlePlaying(movie, check, now)) byTitle.push({ isPartial: programs.isPartial, movie });
      else if (check && isFreshCheck(check.checkedAt, now) && !programs.isPartial && !hasTheatersElsewhere) {
        ruledOut.add(movie.tmdbId);
      }
    }
  }

  /** After the others, because it takes more lookups for each movie. */
  async function askByTitle(): Promise<void> {
    for (const { isPartial, movie } of byTitle) {
      if (found.size === ENOUGH_MOVIES) return;
      if (!isNewMovie(movie, date)) continue;

      const verdict = await readVerdict(search, movie, lookupsLeft());
      if (!verdict) return;

      const theaters: TheaterProgram[] = [];
      let isComplete = !verdict.isUncertain && !isPartial && !hasTheatersElsewhere;

      for (const movieId of verdict.ids) {
        const programs = await readMovie({ movieId });
        isComplete &&= programs !== null && !programs.isPartial;
        theaters.push(...programs?.theaters ?? []);
      }

      const playing = findShowingsToCome(search, movie, theaters, amc, verdict.ids);
      if (playing) found.set(movie.tmdbId, playing);
      else if (isComplete) ruledOut.add(movie.tmdbId);
    }
  }

  let stoppedBy: unknown;

  try {
    await askAll();
    await askByTitle();
  } catch (error) {
    stoppedBy = error;
  }

  return {
    movies: candidates.flatMap(({ tmdbId }) => found.get(tmdbId) ?? []),
    notChecked: candidates.map(({ tmdbId }) => tmdbId).filter((tmdbId) => !found.has(tmdbId) && !ruledOut.has(tmdbId)),
    stoppedBy,
  };
}

async function findAmc({ date, zip }: Search): Promise<AmcProgram | null> {
  if (readAmcApiKey() === null) return null;

  try {
    return await findAmcProgram({ date, zip });
  } catch (error) {
    console.error('[showtimes] AMC has no times for tonight:', error instanceof Error ? error.message : 'unknown error');

    return null;
  }
}

async function runSearch(search: Search): Promise<Outcome> {
  const { adminClient, home, movies: asked, now } = search;
  const stored = await readStoredAreas(adminClient, findRegionsNear(home));
  const regions = await readRegions(search, stored.regions);
  const areas = listAreasNear(home, regions);
  const isKnownTooBig = stored.areas.some((check) => areas.includes(check.area) && isTooBig(check, now));
  const programs = isKnownTooBig ? null : await readAreas(search, areas);
  const amc = await findAmc(search);

  if (!programs) return askMovieByMovie(search, areas, amc);

  const outcome = await findInPrograms(search, programs, amc);
  // A region without any theaters is one the source doesn't have, so it says nothing.
  const isComplete = regions.every(({ theaters }) => theaters.length > 0);

  return isComplete ? outcome : {
    ...outcome,
    notChecked: asked.map(({ tmdbId }) => tmdbId)
      .filter((tmdbId) => !outcome.movies.some((movie) => movie.tmdbId === tmdbId)),
  };
}

/**
 * Which of these movies still have a showing to come that day, within 30 miles, that
 * starts in 15 minutes or later. Read "Which movies still play tonight" in
 * `docs/technical/showtimes.md`. It never throws, and never logs the ZIP code.
 */
export async function findStillPlaying(
  adminClient: ServerSupabaseClient,
  { date, mayStart, movies, now = new Date(), zip }: TonightQuestion,
): Promise<TonightAnswer> {
  const home = findZipCoordinates(zip);

  if (!home) return { lookups: 0, status: 'unknown-zip' };
  if (!readApiCinemaKey()) return { lookups: 0, status: 'unavailable' };

  const window = findWindow(date, home, now);

  if (movies.length === 0 || !window) return { lookups: 0, movies: [], notChecked: [], status: 'found' };

  let budget = new LookupBudget(LOOKUPS_KEPT_FOR_SEARCHES);
  let outcome: Outcome;
  let hasStarted = false;
  const start = async () => {
    if (hasStarted) return;
    // First, so that a search the week has no room for doesn't count against the person.
    budget.assertRoomFor(1);
    if (mayStart && !await mayStart()) throw new TooManyLookupsError();
    hasStarted = true;
  };

  try {
    budget = new LookupBudget(
      LOOKUPS_KEPT_FOR_SEARCHES,
      await readLookupsLeft(adminClient, findWeekStart(now)),
    );
    outcome = await runSearch({ adminClient, budget, date, home, movies, now, start, window, zip });
  } catch (error) {
    outcome = { movies: [], notChecked: [], stoppedBy: error };
  }

  const { stoppedBy } = outcome;
  const lookups = budget.used;

  if (stoppedBy instanceof WeeklyLimitError) budget.update(0);
  if (budget.lastAnswer !== null) {
    await saveLookupsLeft(adminClient, { left: budget.lastAnswer, readAt: now })
      .catch((error: Error) => console.error(`[showtimes] ${error.message}`));
  }

  if (lookups > 0) console.info(`[showtimes] Still playing tonight: ${lookups} lookup(s).`);
  if (stoppedBy) {
    console.error('[showtimes] Still playing tonight, stopped:', stoppedBy instanceof Error ? stoppedBy.message : 'unknown error');
  }

  if (outcome.movies.length > 0 || (!stoppedBy && outcome.notChecked.length === 0)) {
    return { lookups, movies: outcome.movies, notChecked: outcome.notChecked, status: 'found' };
  }

  if (stoppedBy instanceof WeeklyLimitError || stoppedBy instanceof TooFewLookupsError) {
    return { lookups, resetsAt: nextWeeklyReset(now), status: 'limit-reached' };
  }

  if (stoppedBy instanceof TooManyLookupsError) return { lookups, status: 'too-many-lookups' };

  return { lookups, status: stoppedBy instanceof ShowtimesBusyError ? 'busy' : 'unavailable' };
}
