import { readLookupsLeft, readStoredAreas, saveLookupsLeft, saveRegionList } from '../supabase/area-checks';
import type { ServerSupabaseClient } from '../supabase/server';
import { findAmcProgram, readAmcApiKey, type AmcProgram } from './amc';
import {
  findAreaPrograms,
  findMoviePrograms,
  findRegionTheaters,
  isAmcTheater,
  nextWeeklyReset,
  readApiCinemaKey,
  WeeklyLimitError,
  type LocalWindow,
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
import { findZipCoordinates, milesBetween, type Coordinates } from './zip-codes';

/** Which movies still have a showing to come on one day near a ZIP code. */

/** Of the 100 lookups a week, for the ordinary showtimes search. */
export const LOOKUPS_KEPT_FOR_SEARCHES = 10;
/** Areas that take more together are too big: then each movie is asked about. */
const MAX_AREA_LOOKUPS = 10;
/** Asking movie by movie stops at either. */
const MAX_MOVIE_LOOKUPS = 16;
const ENOUGH_MOVIES = 8;
/** Time to get there. */
const HEAD_START_MS = 15 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export interface MovieToFind {
  /** As TMDb has it. Without one, AMC's own times can't be used for the movie. */
  imdbId?: string;
  theaterStatus: TheaterStatus;
  tmdbId: number;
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
    const kept = await readKept<TheaterProgram[]>(`area ${area} ${date}`, now);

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
    await keep(`area ${area} ${date}`, theaters, now);
    programs.push(...theaters);
  }

  return programs;
}

/** A movie's showings that count, or null without any. */
function findShowingsToCome(
  { home, now }: Pick<Search, 'home' | 'now'>,
  { imdbId, tmdbId }: MovieToFind,
  programs: readonly TheaterProgram[],
  amc: AmcProgram | null,
): MovieStillPlaying | null {
  const isInTime = ({ soldOut, startsAtMoment }: ShowingToCome) =>
    !soldOut && Date.parse(startsAtMoment) >= now.getTime() + HEAD_START_MS;
  const amcKnowsIt = imdbId !== undefined && amc !== null && amc.imdbIds.has(imdbId);
  const theaters = programs
    .filter((theater) => isNear(home, theater) && theater.showings.some((showing) => showing.tmdbId === tmdbId))
    .map(({ latitude, longitude, showings, timeZone, ...theater }): TheaterToGoTo => ({
      ...theater,
      distanceMiles: milesBetween(home, { latitude, longitude }),
      source: 'api-cinema',
      showings: showings.flatMap(({ tmdbId: shownId, ...showing }) => {
        const moment = shownId === tmdbId ? findMoment(showing.startsAt, timeZone) : null;

        return moment === null ? [] : [{ ...showing, startsAtMoment: new Date(moment).toISOString() }];
      }),
    }));

  // Only the source's TMDb id makes a movie count. AMC then only has better times.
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

/** For big metros. A failure keeps what was found before it. `areas` are those with a theater nearby. */
async function askMovieByMovie(search: Search, areas: string[], amc: AmcProgram | null): Promise<Outcome> {
  const { budget, date, home, movies: asked, now, start, window, zip } = search;
  // The check of the whole US has none of the others playing anywhere.
  const candidates = asked.filter(({ theaterStatus }) => theaterStatus === 'playing' || theaterStatus === 'unknown');
  // A movie is only searched in the ZIP code's own region, so it can still play across the edge.
  const hasTheatersElsewhere = areas.some((area) => !area.startsWith(zip.slice(0, 2)));
  const lookupsBefore = budget.used;
  const outcome: Outcome = { movies: [], notChecked: [] };

  for (const [index, movie] of candidates.entries()) {
    const stop = (stoppedBy?: unknown): Outcome => ({
      ...outcome,
      notChecked: [...outcome.notChecked, ...candidates.slice(index).map(({ tmdbId }) => tmdbId)],
      stoppedBy,
    });

    if (outcome.movies.length === ENOUGH_MOVIES) return stop();

    try {
      const keyFor = (place: string) => `movie ${movie.tmdbId} ${place} ${date}`;
      type Found = NonNullable<Awaited<ReturnType<typeof findMoviePrograms>>>;
      let found = await readKept<Found>(keyFor(zip.slice(0, 2)), now) ?? await readKept<Found>(keyFor(zip), now);

      if (!found) {
        const maxLookups = MAX_MOVIE_LOOKUPS - (budget.used - lookupsBefore);
        if (maxLookups > 0) await start();
        found = maxLookups > 0
          ? await findMoviePrograms({ center: home, tmdbId: movie.tmdbId, zip }, window, { budget, maxLookups })
          : null;

        if (!found) return stop();
        // One that only looked close by is no answer for the rest of the region.
        await keep(keyFor(found.isPartial ? zip : zip.slice(0, 2)), found, now);
      }

      const playing = findShowingsToCome(search, movie, found.theaters, amc);

      if (playing) outcome.movies.push(playing);
      else if (found.isPartial || hasTheatersElsewhere) outcome.notChecked.push(movie.tmdbId);
    } catch (error) {
      return stop(error);
    }
  }

  return outcome;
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

  const movies = asked.flatMap((movie) => findShowingsToCome(search, movie, programs, amc) ?? []);
  // A region without any theaters is one the source doesn't have, so it says nothing.
  const isComplete = regions.every(({ theaters }) => theaters.length > 0);

  return {
    movies,
    notChecked: isComplete ? [] : asked.map(({ tmdbId }) => tmdbId)
      .filter((tmdbId) => !movies.some((movie) => movie.tmdbId === tmdbId)),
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
