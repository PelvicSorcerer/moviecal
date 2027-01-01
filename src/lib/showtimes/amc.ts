import { readImdbId } from '../imdb';
import { normalizeTitle } from '../movie-title';
import {
  SHOWTIMES_RADIUS_MILES,
  ShowtimesBusyError,
  type Showing,
  type ShowtimesQuery,
  type ShowtimesSourceResult,
  type TheaterShowtimes,
} from './shared';

/**
 * Showtimes from AMC's catalog API (https://developers.amctheatres.com).
 * Every list it returns is one array under "_embedded", with a total "count".
 */
const AMC_API_BASE_URL = 'https://api.amctheatres.com';
const PLACEHOLDER_KEY = 'your-amc-api-key';
const REQUEST_TIMEOUT_MS = 8_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

const MAX_THEATERS = 5;

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const CACHE_SECONDS = {
  area: 7 * DAY,
  theaters: DAY,
  movies: 6 * 60 * MINUTE,
  showtimes: 30 * MINUTE,
};

/** Of the many attributes a showing has, the ones that say how it is shown. */
const FORMAT_ATTRIBUTE =
  /imax|dolby cinema|3d|prime|screenx|4dx|bigd|70mm|open caption|sensory friendly|dubbed|subtitle/i;

type JsonRecord = Record<string, unknown>;

export function readAmcApiKey(): string | null {
  const key = process.env.AMC_API_KEY?.trim();
  return key && key !== PLACEHOLDER_KEY ? key : null;
}

function asRecord(value: unknown): JsonRecord {
  return typeof value === 'object' && value !== null ? value as JsonRecord : {};
}

function asText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function embeddedList(payload: unknown): JsonRecord[] {
  const list = Object.values(asRecord(asRecord(payload)._embedded)).find(Array.isArray);
  return (list ?? []).map(asRecord);
}

/** Null when AMC has nothing at that address. `label` stands in for the address in logs. */
async function requestAmc(
  label: keyof typeof CACHE_SECONDS,
  path: string,
  params: Record<string, string | number>,
): Promise<unknown> {
  const url = new URL(path, AMC_API_BASE_URL);

  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }

  const response = await fetch(url, {
    headers: { accept: 'application/json', 'X-AMC-Vendor-Key': readAmcApiKey() ?? '' },
    next: { revalidate: CACHE_SECONDS[label] },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (response.status === 404) return null;
  if (response.status === 429) throw new ShowtimesBusyError(`AMC limited the ${label} request.`);
  if (!response.ok) throw new Error(`AMC answered the ${label} request with ${response.status}.`);

  return response.json();
}

async function requestAll(
  label: keyof typeof CACHE_SECONDS,
  path: string,
): Promise<JsonRecord[]> {
  const items: JsonRecord[] = [];

  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const payload = await requestAmc(label, path, { 'page-number': page, 'page-size': PAGE_SIZE });
    const pageItems = embeddedList(payload);
    items.push(...pageItems);

    if (pageItems.length === 0 || items.length >= Number(asRecord(payload).count)) break;
  }

  return items;
}

/** AMC finds theaters by coordinates, and gives a ZIP code's in a link. */
async function findArea(zip: string): Promise<{ latitude: string; longitude: string } | null> {
  const payload = await requestAmc('area', '/v2/location-suggestions', { query: zip });
  const match = embeddedList(payload).find((suggestion) => (
    asText(suggestion.type)?.toLowerCase() === 'zipcode' && asText(suggestion.title)?.startsWith(zip)
  ));

  for (const link of Object.values(asRecord(match?._links))) {
    const href = asText(asRecord(link).href);
    const params = href ? new URL(href, AMC_API_BASE_URL).searchParams : null;
    const latitude = params?.get('latitude');
    const longitude = params?.get('longitude');

    if (latitude && longitude) return { latitude, longitude };
  }

  return null;
}

async function findTheaters(area: { latitude: string; longitude: string }) {
  const payload = await requestAmc('theaters', '/v2/locations', {
    ...area, radius: SHOWTIMES_RADIUS_MILES, 'page-size': MAX_THEATERS * 2,
  });

  return embeddedList(payload).flatMap((location) => {
    const theater = asRecord(asRecord(location._embedded).theatre);
    const name = asText(theater.longName) ?? asText(theater.name);
    const distance = Number(location.distance ?? NaN);

    return typeof theater.id === 'number' && name && theater.isClosed !== true
      ? [{
        id: theater.id,
        name,
        city: asText(asRecord(theater.location).city),
        distanceMiles: Number.isFinite(distance) ? distance : null,
      }]
      : [];
  })
    .sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity))
    .slice(0, MAX_THEATERS);
}

/** IMDb ids by AMC movie id. Titles still match without them, so a failure is not passed on. */
async function findImdbIds(): Promise<Map<unknown, string>> {
  const lists = await Promise.all(
    ['now-playing', 'advance'].map((view) => (
      requestAll('movies', `/v2/movies/views/${view}`).catch(() => [])
    )),
  );

  return new Map(lists.flat().flatMap((movie) => {
    const imdbId = readImdbId(movie.imdbId);
    return imdbId ? [[movie.id, imdbId] as const] : [];
  }));
}

function isSameMovie(
  showtime: JsonRecord,
  movie: ShowtimesQuery['movie'],
  imdbIds: Map<unknown, string>,
): boolean {
  const imdbId = imdbIds.get(showtime.movieId);

  if (imdbId && movie.imdbId) return imdbId === movie.imdbId;

  // AMC adds the year to some titles: "Elf (2003)".
  const [, name, year] = /^(.*?)(?:\s*\((\d{4})\))?$/.exec(asText(showtime.movieName) ?? '') ?? [];

  return normalizeTitle(name ?? '') === normalizeTitle(movie.title)
    && (!year || !movie.releaseDate || movie.releaseDate.startsWith(year));
}

function readBookingUrl(value: unknown): string | null {
  const text = asText(value);
  const url = text && URL.canParse(text) ? new URL(text) : null;

  if (!url || !/(^|\.)amctheatres\.com$/.test(url.hostname)) return null;

  url.protocol = 'https:';
  return url.href;
}

function readFormat(showtime: JsonRecord): string | null {
  const attributes = Array.isArray(showtime.attributes) ? showtime.attributes : [];
  const names = attributes
    .map((attribute) => asText(asRecord(attribute).name))
    .filter((name): name is string => name !== null && FORMAT_ATTRIBUTE.test(name));

  return names.length > 0 ? [...new Set(names)].join(', ') : asText(showtime.premiumFormat);
}

/** In milliseconds, or null when AMC doesn't say. */
function readStart(showtime: JsonRecord): number | null {
  // Read as UTC even when AMC leaves the Z out.
  const start = Date.parse(asText(showtime.showDateTimeUtc)?.replace(/Z?$/, 'Z') ?? '');

  return Number.isNaN(start) ? null : start;
}

function hasStarted(showtime: JsonRecord, now: number): boolean {
  const start = readStart(showtime);

  return start !== null && start <= now;
}

function readShowing(showtime: JsonRecord): Showing | null {
  const startsAt = asText(showtime.showDateTimeLocal)?.slice(0, 16) ?? '';

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) return null;

  const soldOut = showtime.isSoldOut === true;

  return {
    id: `amc-${showtime.id}`,
    startsAt,
    format: readFormat(showtime),
    // AMC's documentation has one, but its answers haven't been seen yet (MOV-798).
    auditorium: null,
    bookingUrl: soldOut ? null : readBookingUrl(showtime.purchaseUrl) ?? readBookingUrl(showtime.mobilePurchaseUrl),
    soldOut,
  };
}

type AmcTheater = Awaited<ReturnType<typeof findTheaters>>[number];

/** What the nearest theaters show on one day, of every movie. Null for a ZIP code AMC doesn't know. */
async function readDay({ date, zip }: Pick<ShowtimesQuery, 'date' | 'zip'>): Promise<{
  imdbIds: Map<unknown, string>;
  theaters: { showtimes: JsonRecord[]; theater: AmcTheater }[];
} | null> {
  const area = await findArea(zip);

  if (!area) return null;

  const [year, month, day] = date.split('-').map(Number);
  const [imdbIds, theaters] = await Promise.all([
    findImdbIds(),
    findTheaters(area).then((found) => Promise.all(found.map(async (theater) => ({
      theater,
      showtimes: (await requestAll(
        'showtimes',
        `/v2/theatres/${theater.id}/showtimes/${month}-${day}-${year}`,
      )).filter(({ isCanceled, isEmbargoed }) => isCanceled !== true && isEmbargoed !== true),
    })))),
  ]);

  return { imdbIds, theaters };
}

export async function findAmcShowtimes(
  query: ShowtimesQuery,
): Promise<Omit<ShowtimesSourceResult, 'source'>> {
  const day = await readDay(query);

  if (!day) return { status: 'unknown-area', theaters: [] };

  const now = Date.now();

  return {
    status: 'ok',
    theaters: day.theaters.map(({ showtimes, theater }) => ({
      ...theater,
      id: `amc-${theater.id}`,
      showings: showtimes
        .filter((showtime) => !hasStarted(showtime, now) && isSameMovie(showtime, query.movie, day.imdbIds))
        .flatMap((showtime) => readShowing(showtime) ?? [])
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    })).filter(({ showings }) => showings.length > 0),
  };
}

export interface AmcProgram {
  /** Every movie AMC gives an IMDb id for, playing nearby or not. */
  imdbIds: ReadonlySet<string>;
  theaters: (Omit<TheaterShowtimes, 'showings'> & {
    showings: (Showing & { imdbId: string; startsAtMoment: string })[];
  })[];
}

/**
 * What the nearest theaters show on one day, by IMDb id alone: a title can be another
 * movie's. Null when AMC can't tell. It takes the same few requests however many movies
 * are asked about.
 */
export async function findAmcProgram(query: Pick<ShowtimesQuery, 'date' | 'zip'>): Promise<AmcProgram | null> {
  const day = await readDay(query);

  if (!day || day.imdbIds.size === 0) return null;

  return {
    imdbIds: new Set(day.imdbIds.values()),
    theaters: day.theaters.map(({ showtimes, theater }) => ({
      ...theater,
      id: `amc-${theater.id}`,
      showings: showtimes.flatMap((showtime) => {
        const imdbId = day.imdbIds.get(showtime.movieId);
        const showing = readShowing(showtime);
        const start = readStart(showtime);

        return imdbId && showing?.startsAt.startsWith(query.date) && start !== null
          ? [{ ...showing, imdbId, startsAtMoment: new Date(start).toISOString() }] : [];
      }),
    })),
  };
}
