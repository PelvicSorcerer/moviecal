import zipCoordinates from 'us-zips/object';

import { readAmcApiKey } from './amc';
import { simplifyTitle, type TheaterCheck } from './theater-status';
import {
  SHOWTIMES_RADIUS_MILES,
  ShowtimesBusyError,
  type Showing,
  type ShowtimesQuery,
  type ShowtimesSourceResult,
  type TheaterShowtimes,
} from './shared';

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
/** Of the 100 a week. A check that would leave fewer is not made. */
const REQUESTS_KEPT_FOR_PEOPLE = 40;
/** Theaters are read again every one to three days, so asking more often gains nothing. */
const CACHE_SECONDS = 12 * 60 * 60;

const EARTH_RADIUS_MILES = 3_959;

interface Coordinates {
  latitude: number;
  longitude: number;
}

interface CinemaPage {
  data: Record<string, unknown>[];
  /** Of this week's requests. Null when the answer doesn't say. */
  requestsLeft: number | null;
  /** Null when the answer doesn't say. */
  total: number | null;
}

type JsonRecord = Record<string, unknown>;

class WeeklyLimitError extends Error {}

/** The weekly limit starts over on Monday at 00:00 UTC. */
function nextWeeklyReset(now = new Date()): string {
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
    if (asRecord(body.error).code === 'weekly_quota_exceeded') throw new WeeklyLimitError();
    // The other limit is 60 requests a minute.
    throw new ShowtimesBusyError('API Cinéma got too many requests at once.');
  }

  if (!response.ok) throw new Error(`API Cinéma answered with ${response.status}.`);

  const body = asRecord(await response.json());
  const data = Array.isArray(body.data) ? body.data.map(asRecord) : [];

  const requestsLeft = response.headers.get('x-weekly-quota-remaining');
  const { total } = asRecord(body.meta);

  return {
    data,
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

/**
 * Every movie with showtimes ahead in US theaters. It takes a request for each 200
 * movies, about 10 in December 2026. It throws rather than give part of the answer,
 * which would make movies look as if they had left, or use what people need.
 */
export async function findPlayingMovies(): Promise<Omit<TheaterCheck, 'checkedAt'>> {
  const movies = new Map<string, JsonRecord>();
  let pageCount = 1;
  let firstTotal: number | null = null;

  for (let page = 0; page < pageCount; page += 1) {
    const { data, requestsLeft, total } = await request('/v1/movies', {
      playing: 'true',
      limit: String(MOVIES_PAGE_SIZE),
      offset: String(page * MOVIES_PAGE_SIZE),
    }, { cache: 'no-store' });

    if (total === null) throw new Error('The number of playing movies is missing.');

    if (page === 0) {
      firstTotal = total;
      pageCount = Math.ceil(total / MOVIES_PAGE_SIZE);

      if (pageCount > MAX_MOVIES_PAGES) throw new Error(`Too many movies are playing (${total}).`);
      if (requestsLeft !== null && requestsLeft - (pageCount - 1) < REQUESTS_KEPT_FOR_PEOPLE) {
        throw new Error(`Too few requests are left this week (${requestsLeft}).`);
      }
    }

    // A list that changes between pages can skip a movie.
    if (total !== firstTotal) throw new Error('The playing movies changed during the check.');

    const expected = Math.min(MOVIES_PAGE_SIZE, total - page * MOVIES_PAGE_SIZE);
    if (data.length === 0 || data.length < expected) throw new Error('A page of playing movies is incomplete.');
    for (const movie of data) movies.set(String(movie.id), movie);
  }

  const playingTmdbIds = new Set<number>();
  const unmatchedTitles = new Set<string>();

  for (const { rawTitle, title, tmdbId } of movies.values()) {
    if (Number.isSafeInteger(tmdbId)) {
      playingTmdbIds.add(tmdbId as number);
    } else {
      for (const name of [title, rawTitle]) {
        const simplified = simplifyTitle(asText(name) ?? '');
        if (simplified) unmatchedTitles.add(simplified);
      }
    }
  }

  if (playingTmdbIds.size === 0) throw new Error('No playing movie has a TMDb id.');

  return { playingTmdbIds, unmatchedTitles };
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
): Promise<{ showtimes: JsonRecord[]; isPartial: boolean }> {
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

  return { showtimes: [first, ...rest].flatMap(({ data }) => data), isPartial: isTooWide };
}

function distanceMiles(from: Coordinates, cinema: JsonRecord): number | null {
  if (typeof cinema.lat !== 'number' || typeof cinema.lng !== 'number') return null;

  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitude = radians(cinema.lat - from.latitude);
  const longitude = radians(cinema.lng - from.longitude);
  const a = Math.sin(latitude / 2) ** 2
    + Math.cos(radians(from.latitude)) * Math.cos(radians(cinema.lat)) * Math.sin(longitude / 2) ** 2;

  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(a));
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
      || (leaveOutAmc && distance <= SHOWTIMES_RADIUS_MILES && /^AMC\b/i.test(name))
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
  const center = (zipCoordinates as Record<string, Coordinates | undefined>)[query.zip];

  if (!center) return { status: 'unknown-area', theaters: [] };

  try {
    const { isPartial, showtimes } = await requestShowings(query, center);
    const found = groupByTheater(showtimes, center);
    const theaters = found.filter((theater) => (theater.distanceMiles ?? 0) <= SHOWTIMES_RADIUS_MILES);

    return {
      status: 'ok',
      isPartial,
      theaters,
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
