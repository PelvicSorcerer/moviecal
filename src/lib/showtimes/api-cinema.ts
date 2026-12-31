import type { AreaTheater, RegionTheater } from '../supabase/database';
import { readAmcApiKey } from './amc';
import type { LookupBudget } from './lookup-budget';
import { simplifyTitle, type TheaterCheck } from './theater-status';
import {
  isZipCode,
  SHOWTIMES_RADIUS_MILES,
  ShowtimesBusyError,
  type Showing,
  type ShowtimesQuery,
  type ShowtimesSourceResult,
  type TheaterShowtimes,
} from './shared';
import { findZipCoordinates, milesBetween, type Coordinates } from './zip-codes';

/** Showtimes of most US theaters, from API Cinéma (https://api-cinema.com/en/docs). */
const API_BASE_URL = 'https://api.api-cinema.com';
/** Its own redirect to a booking page. Its terms and documentation prefer it to the plain address. */
const LINK_ORIGIN = 'https://go.api-cinema.com';
const PLACEHOLDER_KEY = 'your-api-cinema-key';
const REQUEST_TIMEOUT_MS = 12_000;

/** The free plan: 50 showings per request, 100 requests a week, and 10 km around a point. */
const PAGE_SIZE = 50;
/** Most movies need one page. A new blockbuster around Memphis took seven. */
const MAX_AREA_PAGES = 8;
const MAX_NEAR_PAGES = 4;
const MAX_NEAR_KM = 10;
/** The most a list of movies gives at once, on every plan. */
const MOVIES_PAGE_SIZE = 200;
const MAX_MOVIES_PAGES = 15;
/** The most cinemas of a region it gives at once. */
const CINEMAS_PAGE_SIZE = 200;
const MAX_CINEMAS_PAGES = 6;
/** An area that takes more is not checked. */
const MAX_CHECK_PAGES = 10;
/** A movie can have a row for each way theaters write its title. */
const MAX_ROWS_WITHOUT_ID = 3;
/** How long before or after its release a title is taken to be the new movie's. */
const NEW_MOVIE_DAYS = 90;
/** Theaters often round, or count in some of the trailers. */
const RUNTIME_MARGIN_MINUTES = 15;
/** Theaters are read again every one to three days, so asking more often gains nothing. */
const CACHE_SECONDS = 12 * 60 * 60;

interface CinemaPage {
  data: Record<string, unknown>[];
  /** The page size it used, which can be smaller than asked for. Null when the answer doesn't say. */
  limit: number | null;
  /** Of this week's requests. Null when the answer doesn't say. */
  requestsLeft: number | null;
  /** Null when the answer doesn't say. */
  total: number | null;
}

type JsonRecord = Record<string, unknown>;

export class WeeklyLimitError extends Error {}

/** The weekly limit starts over on Monday at 00:00 UTC. */
export function nextWeeklyReset(now = new Date()): string {
  const daysLeft = 7 - ((now.getUTCDay() + 6) % 7);

  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + daysLeft),
  ).toISOString();
}

export function readApiCinemaKey(): string | null {
  const key = process.env.API_CINEMA_KEY?.trim();
  return key && key !== PLACEHOLDER_KEY ? key : null;
}

function asRecord(value: unknown): JsonRecord {
  return typeof value === 'object' && value !== null ? value as JsonRecord : {};
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

async function request(
  path: string,
  params: Record<string, string>,
  caching: Pick<RequestInit, 'cache' | 'next'>,
): Promise<CinemaPage> {
  const url = new URL(path, API_BASE_URL);
  url.search = new URLSearchParams({ ...params, country: 'US' }).toString();

  const response = await fetch(url, {
    headers: { accept: 'application/json', authorization: `Bearer ${readApiCinemaKey() ?? ''}` },
    ...caching,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 429) {
    const body = asRecord(await response.json().catch(() => null));
    if (asRecord(body.error).code === 'weekly_quota_exceeded') throw new WeeklyLimitError('The weekly limit is reached.');
    // The other limit is 60 requests a minute.
    throw new ShowtimesBusyError('API Cinéma got too many requests at once.');
  }

  if (!response.ok) throw new Error(`API Cinéma answered with ${response.status}.`);

  const body = asRecord(await response.json());
  const data = Array.isArray(body.data) ? body.data.map(asRecord) : [];

  const requestsLeft = response.headers.get('x-weekly-quota-remaining');
  const { limit, total } = asRecord(body.meta);

  return {
    data,
    limit: typeof limit === 'number' && limit > 0 ? limit : null,
    requestsLeft: requestsLeft ? Number(requestsLeft) : null,
    total: typeof total === 'number' ? total : null,
  };
}

function requestPage(params: Record<string, string>, page: number): Promise<CinemaPage> {
  return request('/v1/showtimes', {
    ...params,
    limit: String(PAGE_SIZE),
    offset: String(page * PAGE_SIZE),
  }, { next: { revalidate: CACHE_SECONDS } });
}

interface StartedList {
  pageCount: number;
  /** The rows of every page, or of the first few. The first page is not asked for again. */
  readPages(count?: number): Promise<JsonRecord[]>;
}

/** Asks for the first page of a list, which says how long the list is. */
async function startList(
  path: string,
  params: Record<string, string>,
  { budget, pageSize }: { budget: LookupBudget; pageSize: number },
): Promise<StartedList> {
  let size = pageSize;

  async function readPage(page: number) {
    budget.spend();
    const answer = await request(path, {
      ...params,
      limit: String(size),
      offset: String(page * size),
    }, { cache: 'no-store' });
    budget.update(answer.requestsLeft);

    return answer;
  }

  const first = await readPage(0);
  const { total } = first;

  if (total === null) throw new Error('The length of a list is missing.');

  size = Math.min(size, first.limit ?? size);
  const pageCount = Math.ceil(total / size);

  return {
    pageCount,
    async readPages(count = pageCount) {
      const rows: JsonRecord[] = [];
      budget.assertRoomFor(Math.max(count - 1, 0));

      for (let page = 0; page < count; page += 1) {
        const { data, total: totalNow } = page === 0 ? first : await readPage(page);

        // A list that changes between pages can skip a row.
        if (totalNow !== total) throw new Error('A list changed while it was read.');
        if (data.length < Math.min(size, total - page * size)) throw new Error('A page of a list is incomplete.');
        rows.push(...data);
      }

      return rows;
    },
  };
}

/**
 * Every row of a list, or null when that takes more than `maxPages` requests. It
 * throws rather than give part of the answer, or use what people need.
 */
async function requestAll(
  path: string,
  params: Record<string, string>,
  { maxPages, ...options }: { budget: LookupBudget; maxPages: number; pageSize: number },
): Promise<JsonRecord[] | null> {
  const list = await startList(path, params, options);

  return list.pageCount > maxPages ? null : list.readPages();
}

/** The titles of a movie without a TMDb id, as `simplifyTitle` gives them. */
function readUnmatchedTitles({ rawTitle, title }: JsonRecord): string[] {
  return [title, rawTitle].map((name) => simplifyTitle(asText(name) ?? '')).filter(Boolean);
}

/**
 * Every movie with showtimes ahead in US theaters. It takes a request for each 200
 * movies, about 10 in December 2026. Part of the answer would make movies look as if
 * they had left, so it throws instead.
 */
export async function findPlayingMovies(budget: LookupBudget): Promise<Omit<TheaterCheck, 'checkedAt'>> {
  const rows = await requestAll('/v1/movies', { playing: 'true' }, {
    budget, maxPages: MAX_MOVIES_PAGES, pageSize: MOVIES_PAGE_SIZE,
  });

  if (!rows) throw new Error('Too many movies are playing.');

  const playingTmdbIds = new Set<number>();
  const unmatchedTitles = new Set<string>();

  for (const movie of rows) {
    if (Number.isSafeInteger(movie.tmdbId)) {
      playingTmdbIds.add(movie.tmdbId as number);
    } else {
      for (const title of readUnmatchedTitles(movie)) unmatchedTitles.add(title);
    }
  }

  if (playingTmdbIds.size === 0) throw new Error('No playing movie has a TMDb id.');

  return { playingTmdbIds, unmatchedTitles };
}

/** Its own ZIP code, and where it is: the middle of that ZIP code when the source has no place. */
function readTheaterPlace(cinema: JsonRecord): RegionTheater | null {
  const zip = asText(cinema.postalCode)?.slice(0, 5) ?? '';
  const place = typeof cinema.lat === 'number' && typeof cinema.lng === 'number'
    ? { latitude: cinema.lat, longitude: cinema.lng }
    : findZipCoordinates(zip);

  return place && isZipCode(zip)
    ? { latitude: place.latitude, longitude: place.longitude, zip }
    : null;
}

/** The theaters of a region, the first two digits of a ZIP code. */
export async function findRegionTheaters(region: string, budget: LookupBudget): Promise<RegionTheater[]> {
  const rows = await requestAll('/v1/cinemas', { zip_code: region }, {
    budget, maxPages: MAX_CINEMAS_PAGES, pageSize: CINEMAS_PAGE_SIZE,
  });

  if (!rows) throw new Error('A region has too many theaters.');

  return rows.flatMap((cinema) => readTheaterPlace(cinema) ?? []);
}

/**
 * What each theater of an area, the first three digits of a ZIP code, shows on one day.
 * Null when the area takes too many requests. AMC theaters are always included.
 */
export async function findAreaTheaters(
  area: string,
  date: string,
  budget: LookupBudget,
): Promise<AreaTheater[] | null> {
  const rows = await requestAll('/v1/showtimes', { zip_code: area, date }, {
    budget, maxPages: MAX_CHECK_PAGES, pageSize: PAGE_SIZE,
  });

  if (!rows) return null;

  const theaters = new Map<string, { place: RegionTheater; titles: Set<string>; tmdbIds: Set<number> }>();

  for (const showtime of rows) {
    if (showtime.removedAt) continue;

    const cinema = asRecord(showtime.cinema);
    const movie = asRecord(showtime.movie);
    const place = readTheaterPlace(cinema);
    const id = asText(cinema.id);

    // A theater without a place can't be shown as nearby in a person's own search either.
    if (!id || !place) continue;

    const theater = theaters.get(id) ?? { place, titles: new Set(), tmdbIds: new Set() };
    theaters.set(id, theater);

    if (Number.isSafeInteger(movie.tmdbId)) {
      theater.tmdbIds.add(movie.tmdbId as number);
    } else {
      for (const title of readUnmatchedTitles(movie)) theater.titles.add(title);
    }
  }

  return [...theaters.values()].map(({ place, titles, tmdbIds }) => ({
    latitude: place.latitude,
    longitude: place.longitude,
    tmdb_ids: [...tmdbIds],
    unmatched_titles: [...titles],
  }));
}

/** A theater with what it shows of every movie the source has a TMDb id for. */
export interface TheaterProgram extends Coordinates {
  city: string | null;
  id: string;
  name: string;
  showings: (Showing & { tmdbId: number })[];
  ticketsUrl: string | null;
  /** IANA name. Its showings are on this clock. */
  timeZone: string;
}

/** From one minute through another on each theater's own clock, both YYYY-MM-DDTHH:mm. */
export interface LocalWindow {
  from: string;
  to: string;
}

/** Leaves out theaters without a place or a time zone, and movies without a TMDb id. */
function readPrograms(rows: JsonRecord[]): TheaterProgram[] {
  const theaters = new Map<string, TheaterProgram>();

  for (const row of rows) {
    const cinema = asRecord(row.cinema);
    const id = asText(cinema.id);
    const name = asText(cinema.name);
    const timeZone = asText(cinema.timezone);
    const { tmdbId } = asRecord(row.movie);
    const showing = readShowing(row);

    if (!id || !name || !timeZone || !showing || !Number.isSafeInteger(tmdbId)
      || typeof cinema.lat !== 'number' || typeof cinema.lng !== 'number') continue;

    const theater = theaters.get(id) ?? {
      city: asText(cinema.city),
      id: `api-cinema-${id}`,
      latitude: cinema.lat,
      longitude: cinema.lng,
      name,
      showings: [],
      ticketsUrl: readLink(cinema.ticketingLink),
      timeZone,
    };
    theater.showings.push({ ...showing, tmdbId: tmdbId as number });
    theaters.set(id, theater);
  }

  return [...theaters.values()];
}

/**
 * Every showing in some areas, the first three digits of ZIP codes, by area. Null when
 * they take more than `maxLookups` together, which only the first page of each tells.
 */
export async function findAreaPrograms(
  areas: readonly string[],
  window: LocalWindow,
  { budget, maxLookups }: { budget: LookupBudget; maxLookups: number },
): Promise<Map<string, TheaterProgram[]> | null> {
  const lists: { area: string; list: StartedList }[] = [];
  let lookups = 0;

  for (const [index, area] of areas.entries()) {
    const list = await startList('/v1/showtimes', { ...window, zip_code: area }, { budget, pageSize: PAGE_SIZE });
    lists.push({ area, list });
    lookups += Math.max(list.pageCount, 1);

    // Each area still to come takes at least one.
    if (lookups + areas.length - index - 1 > maxLookups) return null;
  }

  budget.assertRoomFor(lookups - areas.length);
  const programs = new Map<string, TheaterProgram[]>();

  for (const { area, list } of lists) programs.set(area, readPrograms(await list.readPages()));

  return programs;
}

/**
 * One movie's showings, searched like `requestShowings` does. `isPartial` means that it
 * only looked close by. Null when `maxLookups` is too few for it.
 */
export async function findMoviePrograms(
  { center, tmdbId, zip }: { center: Coordinates; tmdbId: number; zip: string },
  window: LocalWindow,
  { budget, maxLookups }: { budget: LookupBudget; maxLookups: number },
): Promise<{ isPartial: boolean; theaters: TheaterProgram[] } | null> {
  const query = { ...window, tmdb_id: String(tmdbId) };
  const options = { budget, pageSize: PAGE_SIZE };
  // Should the source ever answer with other movies too, they must not count.
  const read = (rows: JsonRecord[]) => readPrograms(rows.filter(({ movie }) => asRecord(movie).tmdbId === tmdbId));
  const region = await startList('/v1/showtimes', { ...query, zip_code: zip.slice(0, 2) }, options);

  if (region.pageCount <= Math.min(MAX_AREA_PAGES, maxLookups)) {
    return { isPartial: false, theaters: read(await region.readPages()) };
  }

  if (region.pageCount <= MAX_AREA_PAGES || maxLookups < 2) return null;

  const near = await startList('/v1/showtimes', {
    ...query, near: `${center.latitude},${center.longitude}`, radius_km: String(MAX_NEAR_KM),
  }, options);

  return {
    isPartial: true,
    theaters: read(await near.readPages(Math.min(near.pageCount, MAX_NEAR_PAGES, maxLookups - 1))),
  };
}

function countShowings({ data, total }: CinemaPage): number {
  return total ?? data.length;
}

/**
 * Every showing in the first two digits of the ZIP code, which covers a metro
 * area in few requests. Where that is too many, only those closest by.
 */
async function requestShowings(
  { date, movie, zip }: ShowtimesQuery,
  center: Coordinates,
): Promise<{ area: Record<string, string>; showtimes: JsonRecord[]; isPartial: boolean }> {
  const query = { date, tmdb_id: String(movie.tmdbId) };
  let params: Record<string, string> = { ...query, zip_code: zip.slice(0, 2) };
  let maxPages = MAX_AREA_PAGES;
  let first = await requestPage(params, 0);

  const isTooWide = countShowings(first) > MAX_AREA_PAGES * PAGE_SIZE;

  if (isTooWide) {
    params = {
      ...query,
      near: `${center.latitude},${center.longitude}`,
      radius_km: String(MAX_NEAR_KM),
    };
    maxPages = MAX_NEAR_PAGES;
    first = await requestPage(params, 0);
  }

  const pageCount = Math.min(Math.ceil(countShowings(first) / PAGE_SIZE), maxPages);
  const rest = await Promise.all(
    Array.from({ length: Math.max(pageCount - 1, 0) }, (_, index) => requestPage(params, index + 1)),
  );

  const area = { ...params };
  delete area.tmdb_id;

  return { area, showtimes: [first, ...rest].flatMap(({ data }) => data), isPartial: isTooWide };
}

/**
 * The source's own ids for this movie where it has no TMDb id yet. `isUncertain` means
 * that another movie could have the title, so nothing is taken from it. A title counts
 * only for a new movie that also plays under its TMDb id, with no other movie of that
 * title playing, and when the year and length the theater gives don't speak against it.
 */
async function findRowsWithoutId(
  { date, movie }: ShowtimesQuery,
): Promise<{ ids: string[]; isUncertain: boolean }> {
  const { data, total } = await request('/v1/movies', {
    limit: String(MOVIES_PAGE_SIZE), offset: '0', playing: 'true', q: movie.title,
  }, { next: { revalidate: CACHE_SECONDS } });
  const title = simplifyTitle(movie.title);
  const sameTitle = data.filter((row) => readUnmatchedTitles(row).includes(title));
  const identified = sameTitle.filter(({ tmdbId }) => Number.isSafeInteger(tmdbId));
  const releaseYear = Number(movie.releaseDate?.slice(0, 4));
  const candidates = sameTitle.filter(({ durationMin, tmdbId, year }) =>
    !Number.isSafeInteger(tmdbId)
    && !(typeof year === 'number' && releaseYear && Math.abs(year - releaseYear) > 1)
    && !(typeof durationMin === 'number' && durationMin > 0 && movie.runtime
      && Math.abs(durationMin - movie.runtime) > RUNTIME_MARGIN_MINUTES));
  const daysFromRelease = Math.abs(Date.parse(date) - Date.parse(movie.releaseDate ?? '')) / 86_400_000;
  const ids = candidates.flatMap(({ id }) => asText(id) ?? []);
  const isListComplete = data.length >= (total ?? data.length);

  if (ids.length === 0) return { ids, isUncertain: !isListComplete };

  const isThisMovie = isListComplete
    && ids.length <= MAX_ROWS_WITHOUT_ID
    && daysFromRelease <= NEW_MOVIE_DAYS
    && identified.length > 0
    && identified.every(({ tmdbId }) => tmdbId === movie.tmdbId);

  return isThisMovie ? { ids, isUncertain: false } : { ids: [], isUncertain: true };
}

/** The movie's showings at theaters that list it without a TMDb id, in the area already searched. */
async function requestShowingsWithoutId(
  query: ShowtimesQuery,
  area: Record<string, string>,
): Promise<{ showtimes: JsonRecord[]; isUncertain: boolean }> {
  const { ids, isUncertain } = await findRowsWithoutId(query);
  const pages = await Promise.all(ids.map((id) => requestPage({ ...area, movie_id: id }, 0)));

  return {
    // Should the source ever answer with other movies too, they must not count.
    showtimes: pages.flatMap(({ data }) => data)
      .filter(({ movie, movieId }) => ids.includes(String(asRecord(movie).id ?? movieId))),
    isUncertain: isUncertain || pages.some((page) => countShowings(page) > page.data.length),
  };
}

/** Whether AMC's own times are for this theater. */
export function isAmcTheater(name: string): boolean {
  return /^AMC\b/i.test(name);
}

function distanceMiles(from: Coordinates, cinema: JsonRecord): number | null {
  if (typeof cinema.lat !== 'number' || typeof cinema.lng !== 'number') return null;

  return milesBetween(from, { latitude: cinema.lat, longitude: cinema.lng });
}

function readLink(value: unknown): string | null {
  const text = asText(value);
  return text && URL.canParse(text) && new URL(text).origin === LINK_ORIGIN ? text : null;
}

/** The time now on the theater's clock, in the form showings use. */
function localNow(timeZone: string | null): string {
  try {
    return new Date()
      .toLocaleString('sv-SE', { timeZone: timeZone ?? 'America/New_York' })
      .replace(' ', 'T')
      .slice(0, 16);
  } catch {
    return '';
  }
}

function readFormat(showtime: JsonRecord): string | null {
  const names: Record<string, string> = {
    DOLBY: 'Dolby Cinema', SCREENX: 'ScreenX', PLF: 'Large format',
    IMAX: 'IMAX', '4DX': '4DX', RPX: 'RPX', XD: 'XD',
  };
  const parts = [names[String(showtime.format)], showtime.is3d === true ? '3D' : null];

  return parts.filter(Boolean).join(' ') || null;
}

function readShowing(showtime: JsonRecord): Showing | null {
  const startsAt = asText(showtime.startsAt)?.slice(0, 16) ?? '';

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt) || showtime.removedAt) return null;

  return {
    id: `api-cinema-${showtime.id}`,
    startsAt,
    format: readFormat(showtime),
    bookingUrl: readLink(showtime.bookingLink),
    soldOut: false,
  };
}

function groupByTheater(showtimes: JsonRecord[], center: Coordinates): TheaterShowtimes[] {
  // AMC's own times are fresher than these, so they replace them when set up.
  const leaveOutAmc = readAmcApiKey() !== null;
  const theaters = new Map<string, TheaterShowtimes>();

  for (const showtime of showtimes) {
    const cinema = asRecord(showtime.cinema);
    const id = asText(cinema.id);
    const name = asText(cinema.name);
    const distance = distanceMiles(center, cinema);
    const showing = readShowing(showtime);

    if (
      !id || !name || !showing
      || distance === null
      // AMC is only asked about nearby theaters, so farther ones stay.
      || (leaveOutAmc && distance <= SHOWTIMES_RADIUS_MILES && isAmcTheater(name))
      || showing.startsAt <= localNow(asText(cinema.timezone))
    ) continue;

    const theater = theaters.get(id) ?? {
      id: `api-cinema-${id}`,
      name,
      city: asText(cinema.city),
      distanceMiles: distance,
      ticketsUrl: readLink(cinema.ticketingLink),
      showings: [],
    };
    theater.showings.push(showing);
    theaters.set(id, theater);
  }

  for (const { showings } of theaters.values()) {
    showings.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }

  return [...theaters.values()].sort((a, b) => (a.distanceMiles ?? 0) - (b.distanceMiles ?? 0));
}

export async function findApiCinemaShowtimes(
  query: ShowtimesQuery,
): Promise<Omit<ShowtimesSourceResult, 'source'>> {
  const center = findZipCoordinates(query.zip);

  if (!center) return { status: 'unknown-area', theaters: [] };

  try {
    const { area, isPartial, showtimes } = await requestShowings(query, center);
    const isNearby = (theater: TheaterShowtimes) => (theater.distanceMiles ?? 0) <= SHOWTIMES_RADIUS_MILES;
    let found = groupByTheater(showtimes, center);
    let isUncertain = isPartial;

    if (query.titleLacksId) {
      try {
        const more = await requestShowingsWithoutId(query, area);
        found = groupByTheater([...showtimes, ...more.showtimes], center);
        isUncertain ||= more.isUncertain;
      } catch (error) {
        // With nothing nearby so far, there is no answer. Otherwise a few theaters are missing.
        if (!found.some(isNearby)) throw error;
        console.error('[showtimes] Could not look for a movie by title:', error instanceof Error ? error.message : 'unknown error');
      }
    }

    const theaters = found.filter(isNearby);

    return {
      status: 'ok',
      isPartial,
      theaters,
      ...(theaters.length === 0 && isUncertain ? { isUncertain } : {}),
      // A partial search only looked close by, so it cannot say what is nearest farther out.
      ...(theaters.length === 0 && !isPartial && found.length > 0 ? { nearestFarther: found[0] } : {}),
    };
  } catch (error) {
    if (error instanceof WeeklyLimitError) {
      return { status: 'limit-reached', resetsAt: nextWeeklyReset(), theaters: [] };
    }

    throw error;
  }
}
