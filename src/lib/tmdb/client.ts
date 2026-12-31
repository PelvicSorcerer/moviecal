import { RATE_LIMITED } from '../api/rate-limit';
import { readImdbId } from '../imdb';
import { placeAmpersandTitles, queryWithoutAnd } from '../movie-title';
import { keepUsReleases, readFirstHomeRelease, readShowtimesDates } from '../showtimes/dates';
import type { ShowtimesDates } from '../showtimes/shared';
import type { Json } from '../supabase/database';
import { createTMDbCacheKey, TMDbResponseCache } from './cache';
import { getServerTMDbEnv, TMDbEnvironmentError } from './env';

const TMDB_API_BASE_URL = 'https://api.themoviedb.org/3';
const MAX_ATTEMPTS = 3;
const REQUEST_BUDGET_MS = 10_000;
const RETRY_AFTER_CAP_MS = 2_000;
const BACKOFF_BASE_MS = 250;
export const TMDB_SEARCH_CACHE_TTL_MS = 60_000;
export const TMDB_DETAILS_CACHE_TTL_MS = 10 * 60_000;
/** TMDb gets where movies can be watched from JustWatch once a day. */
export const TMDB_HOME_VIEWING_CACHE_TTL_MS = 24 * 60 * 60_000;

const CAST_LIMIT = 15;
const YOUTUBE_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const defaultTMDbResponseCache = new TMDbResponseCache();

export interface TMDbRetryOptions {
  sleep?: (delayMs: number) => Promise<void>;
  random?: () => number;
}

export interface TMDbRequestOptions extends TMDbRetryOptions {
  cache?: TMDbResponseCache | null;
}

export function clearTMDbResponseCache(): void {
  defaultTMDbResponseCache.clear();
}

export interface NormalizedMovieSummary {
  overview: string | null;
  posterPath: string | null;
  releaseDate: string | null;
  title: string;
  tmdbId: number;
}

type MovieCandidate = NormalizedMovieSummary & { voteCount: number };

export interface NormalizedMovieDetail extends NormalizedMovieSummary {
  rawJson: Json;
}

export interface MovieCastMember {
  character: string | null;
  name: string;
  profilePath: string | null;
}

/** Everything the movie page shows about a movie. It is never stored. */
export interface MoviePageDetails extends NormalizedMovieSummary {
  cast: MovieCastMember[];
  directors: string[];
  genres: string[];
  imdbId: string | null;
  runtimeMinutes: number | null;
  /** Null when it has none to expect, such as a movie that is only streaming. */
  showtimesDates: ShowtimesDates | null;
  trailerUrl: string | null;
}

/** What TMDb knows about watching a movie at home in the US. Providers come from JustWatch. */
export interface HomeViewing {
  /** The first digital, disc or TV release, which can be ahead. */
  firstHomeRelease: string | null;
  /** A shop sells it. That can be a preorder, which nobody can watch yet. */
  isSold: boolean;
  /** It can be streamed, rented or watched free now. */
  isWatchable: boolean;
}

export interface MovieSearchPage {
  results: NormalizedMovieSummary[];
  page: number;
  totalPages: number;
  totalResults: number;
}

export class TMDbRequestError extends Error {
  readonly status: number;
  /** Set when TMDb refused because we asked too often. */
  readonly code?: typeof RATE_LIMITED;

  constructor(message: string, status = 502, code?: typeof RATE_LIMITED) {
    super(message);
    this.name = 'TMDbRequestError';
    this.code = code;
    this.status = status;
  }
}

type TMDbFetch = typeof fetch;

function retryDelay(response: Response | undefined, attempt: number, random: () => number): number {
  const retryAfter = response?.status === 429 ? response.headers.get('retry-after')?.trim() : null;

  if (retryAfter && /^\d+$/.test(retryAfter)) {
    return Math.min(Number(retryAfter) * 1_000, RETRY_AFTER_CAP_MS);
  }

  const backoff = BACKOFF_BASE_MS * 2 ** attempt;
  return backoff * (0.5 + random() * 0.5);
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeReleaseDate(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmedValue = value.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmedValue);

  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // setUTCFullYear (unlike Date.UTC/the Date constructor) has no two-digit
  // year special case, and it normalizes out-of-range month/day components
  // instead of throwing, so a round-trip check reliably detects impossible
  // calendar dates such as 2023-02-30 or 2023-02-29 (non-leap).
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);

  const isValidCalendarDate =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;

  return isValidCalendarDate ? trimmedValue : null;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmedValue = value.trim();

  return trimmedValue ? trimmedValue : null;
}

function isValidTMDbId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function normalizeMovieSummary(
  value: unknown,
): NormalizedMovieSummary | null {
  if (!isJsonRecord(value) || !isValidTMDbId(value.id)) {
    return null;
  }

  const title =
    normalizeOptionalString(value.title) ??
    normalizeOptionalString(value.original_title);

  if (!title) {
    return null;
  }

  return {
    tmdbId: value.id,
    title,
    releaseDate: normalizeReleaseDate(value.release_date),
    posterPath: normalizeOptionalString(value.poster_path),
    overview: normalizeOptionalString(value.overview),
  };
}

function createTMDbUrl(
  path: string,
  searchParams: Record<string, string | number>,
): URL {
  const url = new URL(`${TMDB_API_BASE_URL}${path}`);
  const { apiKey } = getServerTMDbEnv();

  url.searchParams.set('api_key', apiKey);

  for (const [key, value] of Object.entries(searchParams)) {
    url.searchParams.set(key, String(value));
  }

  return url;
}

async function fetchTMDbJson(
  path: string,
  searchParams: Record<string, string | number>,
  fetchImpl: TMDbFetch,
  ttlMs: number,
  options: TMDbRequestOptions,
): Promise<unknown> {
  const cache = options.cache === undefined ? defaultTMDbResponseCache : options.cache;

  if (!cache) {
    return fetchTMDbJsonUncached(path, searchParams, fetchImpl, options);
  }

  return cache.getOrLoad(
    createTMDbCacheKey(path, searchParams),
    ttlMs,
    () => fetchTMDbJsonUncached(path, searchParams, fetchImpl, options),
  );
}

async function fetchTMDbJsonUncached(
  path: string,
  searchParams: Record<string, string | number>,
  fetchImpl: TMDbFetch,
  retryOptions: TMDbRetryOptions,
): Promise<unknown> {
  const url = createTMDbUrl(path, searchParams);
  const { sleep = (delayMs) => new Promise<void>((resolve) => setTimeout(resolve, delayMs)),
    random = Math.random } = retryOptions;
  const controller = new AbortController();
  const deadline = Date.now() + REQUEST_BUDGET_MS;
  let lastError = new TMDbRequestError('TMDb request failed.');
  let timeout: ReturnType<typeof setTimeout> | undefined;

  const budget = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      reject(lastError);
      controller.abort();
    }, REQUEST_BUDGET_MS);
  });

  const request = async (): Promise<unknown> => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      if (controller.signal.aborted || Date.now() >= deadline) {
        throw lastError;
      }

      let response: Response | undefined;

      try {
        response = await fetchImpl(url, {
          headers: { accept: 'application/json' },
          signal: controller.signal,
        });
      } catch {
        if (controller.signal.aborted) {
          throw lastError;
        }
      }

      if (controller.signal.aborted || Date.now() >= deadline) {
        throw lastError;
      }

      if (response?.ok) {
        try {
          return await response.json();
        } catch {
          throw new TMDbRequestError('TMDb returned an invalid response.');
        }
      }

      if (response?.status === 404) {
        throw new TMDbRequestError('Movie not found.', 404);
      }

      lastError = response?.status === 429
        ? new TMDbRequestError('TMDb is temporarily unavailable.', 503, RATE_LIMITED)
        : new TMDbRequestError('TMDb request failed.');

      if (response?.body) {
        void response.body.cancel().catch(() => undefined);
      }

      const transient = !response || response.status === 429
        || (response.status >= 500 && response.status <= 599);

      if (!transient || attempt === MAX_ATTEMPTS - 1) {
        throw lastError;
      }

      // A missing response (network failure) is transient and gets the same backoff.
      const delay = retryDelay(response, attempt, random);
      if (delay >= deadline - Date.now()) {
        throw lastError;
      }

      await sleep(delay);
      // The next iteration re-checks abort/deadline before issuing another fetch.
    }

    throw lastError;
  };

  try {
    return await Promise.race([request(), budget]);
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeSearchResponse(payload: unknown): NormalizedMovieSummary[] {
  if (!isJsonRecord(payload) || !Array.isArray(payload.results)) {
    throw new TMDbRequestError('TMDb returned an invalid response.');
  }

  return payload.results.flatMap((movie): NormalizedMovieSummary[] => {
    const normalizedMovie = normalizeMovieSummary(movie);

    return normalizedMovie ? [normalizedMovie] : [];
  });
}

function normalizeDetailResponse(payload: unknown): NormalizedMovieDetail {
  const normalizedMovie = normalizeMovieSummary(payload);

  if (!normalizedMovie || !isJsonRecord(payload)) {
    throw new TMDbRequestError('TMDb returned an invalid response.');
  }

  return {
    ...normalizedMovie,
    // Undefined drops out when this is stored.
    rawJson: { ...payload, release_dates: keepUsReleases(payload.release_dates) } as Json,
  };
}

function readRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isJsonRecord) : [];
}

/** The names in a TMDb list, in its order, without blanks or repeats. */
function readNames(records: Record<string, unknown>[]): string[] {
  return [...new Set(records.flatMap(({ name }) => normalizeOptionalString(name) ?? []))];
}

/** The running time in a movie's TMDb details, which answer 0 when it is unknown. */
export function readRuntimeMinutes(details: unknown): number | null {
  const runtime = isJsonRecord(details) ? details.runtime : null;

  return typeof runtime === 'number' && Number.isInteger(runtime) && runtime > 0 ? runtime : null;
}

/** The names of the genres in a movie's TMDb details, none when they are unknown. */
export function readGenres(details: unknown): string[] {
  return isJsonRecord(details) ? readNames(readRecords(details.genres)) : [];
}

/** The first YouTube trailer, preferring those TMDb marks as official. */
function readTrailerUrl(videos: Record<string, unknown>[]): string | null {
  const trailers = videos.filter(({ key, site, type }) => (
    site === 'YouTube' && type === 'Trailer'
      && typeof key === 'string' && YOUTUBE_VIDEO_ID.test(key)
  ));
  const trailer = trailers.find(({ official }) => official === true) ?? trailers[0];

  return trailer ? `https://www.youtube.com/watch?v=${trailer.key}` : null;
}

function normalizeMoviePageResponse(payload: unknown): MoviePageDetails {
  const movie = normalizeMovieSummary(payload);

  if (!movie || !isJsonRecord(payload)) {
    throw new TMDbRequestError('TMDb returned an invalid response.');
  }

  const credits = isJsonRecord(payload.credits) ? payload.credits : {};
  const videos = isJsonRecord(payload.videos) ? payload.videos : {};

  return {
    ...movie,
    imdbId: readImdbId(payload.imdb_id) ?? null,
    runtimeMinutes: readRuntimeMinutes(payload),
    showtimesDates: readShowtimesDates(movie.releaseDate, payload),
    genres: readGenres(payload),
    directors: readNames(readRecords(credits.crew).filter(({ job }) => job === 'Director')),
    cast: readRecords(credits.cast).flatMap((member): MovieCastMember[] => {
      const name = normalizeOptionalString(member.name);

      return name ? [{
        name,
        character: normalizeOptionalString(member.character),
        profilePath: normalizeOptionalString(member.profile_path),
      }] : [];
    }).slice(0, CAST_LIMIT),
    trailerUrl: readTrailerUrl(readRecords(videos.results)),
  };
}

export async function searchMovies(
  query: string,
  fetchImpl: TMDbFetch = fetch,
  options: TMDbRequestOptions = {},
): Promise<NormalizedMovieSummary[]> {
  return (await searchMoviesPage(query, 1, fetchImpl, options)).results;
}

/**
 * Run a search and, when it has "and" between words, the same search without it
 * alongside. A failure of the second leaves the first as it is.
 */
async function searchBothSpellings<T>(
  query: string,
  search: (query: string) => Promise<T>,
): Promise<[T, T | null]> {
  const withoutAnd = queryWithoutAnd(query);

  return Promise.all([
    search(query),
    withoutAnd === null ? null : search(withoutAnd).catch(() => null),
  ]);
}

/** Page 1 can also hold "&" films that TMDb ranks on a later page or leaves out. */
export async function searchMoviesPage(
  query: string,
  page = 1,
  fetchImpl: TMDbFetch = fetch,
  options: TMDbRequestOptions = {},
): Promise<MovieSearchPage> {
  const trimmedQuery = query.trim();

  if (!trimmedQuery) {
    throw new TMDbRequestError('Search query is required.', 400);
  }

  if (!Number.isInteger(page) || page < 1 || page > 500) {
    throw new TMDbRequestError('Page must be an integer between 1 and 500.', 400);
  }

  if (page > 1) {
    return fetchSearchPage(trimmedQuery, page, fetchImpl, options);
  }

  const [found, withoutAnd] = await searchBothSpellings(
    trimmedQuery,
    (text) => fetchSearchPage(text, 1, fetchImpl, options),
  );

  if (!withoutAnd) {
    return found;
  }

  const results = placeAmpersandTitles(trimmedQuery, found.results, withoutAnd.results);

  return {
    ...found,
    results,
    // With more pages, TMDb's total may already count the added films.
    totalResults: found.totalPages > 1
      ? found.totalResults
      : found.totalResults + results.length - found.results.length,
  };
}

async function fetchSearchPage(
  query: string,
  page: number,
  fetchImpl: TMDbFetch,
  options: TMDbRequestOptions,
): Promise<MovieSearchPage> {
  const payload = await fetchTMDbJson(
    '/search/movie',
    { include_adult: 'false', query, page },
    fetchImpl,
    TMDB_SEARCH_CACHE_TTL_MS,
    options,
  );

  const results = normalizeSearchResponse(payload);
  const record = payload as Record<string, unknown>;
  const responsePage = typeof record.page === 'number' && Number.isInteger(record.page)
    && record.page >= 1 && record.page <= 500 ? record.page : page;
  const totalPages = typeof record.total_pages === 'number'
    && Number.isInteger(record.total_pages) && record.total_pages >= 0
    ? Math.min(record.total_pages, 500) : responsePage;
  const totalResults = typeof record.total_results === 'number'
    && Number.isInteger(record.total_results) && record.total_results >= 0
    ? record.total_results : results.length;

  return { results, page: responsePage, totalPages, totalResults };
}

/**
 * One page of search results with TMDb's vote counts, which list import uses to
 * tell a well-known film from others that share its title.
 */
export async function searchMovieCandidates(
  query: string,
  year: number | null = null,
  fetchImpl: TMDbFetch = fetch,
  options: TMDbRequestOptions = {},
): Promise<MovieCandidate[]> {
  const trimmedQuery = query.trim();
  const search = (text: string) => fetchCandidates(text, year, fetchImpl, options);

  // A single year has few films with one title, so the "&" ones are not crowded out.
  if (year !== null) {
    return search(trimmedQuery);
  }

  const [found, withoutAnd] = await searchBothSpellings(trimmedQuery, search);

  return withoutAnd ? placeAmpersandTitles(trimmedQuery, found, withoutAnd) : found;
}

async function fetchCandidates(
  query: string,
  year: number | null,
  fetchImpl: TMDbFetch,
  options: TMDbRequestOptions,
): Promise<MovieCandidate[]> {
  const payload = await fetchTMDbJson(
    '/search/movie',
    {
      include_adult: 'false',
      query,
      ...(year === null ? {} : { primary_release_year: year }),
    },
    fetchImpl,
    TMDB_SEARCH_CACHE_TTL_MS,
    options,
  );
  const counts = new Map<unknown, unknown>(
    isJsonRecord(payload) && Array.isArray(payload.results)
      ? payload.results.filter(isJsonRecord).map((movie) => [movie.id, movie.vote_count])
      : [],
  );

  return normalizeSearchResponse(payload).map((movie) => ({
    ...movie,
    voteCount: Number(counts.get(movie.tmdbId)) || 0,
  }));
}

export async function getMovieDetails(
  tmdbId: number,
  fetchImpl: TMDbFetch = fetch,
  options: TMDbRequestOptions = {},
): Promise<NormalizedMovieDetail> {
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    throw new TMDbRequestError('A valid TMDb movie id is required.', 400);
  }

  const payload = await fetchTMDbJson(
    `/movie/${tmdbId}`,
    { append_to_response: 'release_dates' },
    fetchImpl,
    TMDB_DETAILS_CACHE_TTL_MS,
    options,
  );

  return normalizeDetailResponse(payload);
}

/**
 * A movie's details, credits, videos and release types in one TMDb call, for the movie page.
 * Kept apart from `getMovieDetails`, whose raw answer goes into the database.
 */
export async function getMoviePageDetails(
  tmdbId: number,
  fetchImpl: TMDbFetch = fetch,
  options: TMDbRequestOptions = {},
): Promise<MoviePageDetails> {
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    throw new TMDbRequestError('A valid TMDb movie id is required.', 400);
  }

  const payload = await fetchTMDbJson(
    `/movie/${tmdbId}`,
    { append_to_response: 'credits,videos,release_dates' },
    fetchImpl,
    TMDB_DETAILS_CACHE_TTL_MS,
    options,
  );

  return normalizeMoviePageResponse(payload);
}

function normalizeHomeViewing(payload: unknown): HomeViewing {
  const providers = isJsonRecord(payload) ? payload['watch/providers'] : null;

  // Without them, "nowhere" would be a guess.
  if (!isJsonRecord(providers) || !isJsonRecord(providers.results)) {
    throw new TMDbRequestError('TMDb returned an invalid response.');
  }

  const us = isJsonRecord(providers.results.US) ? providers.results.US : {};
  const has = (kind: string) => readRecords(us[kind]).length > 0;

  return {
    firstHomeRelease: readFirstHomeRelease(payload),
    isSold: has('buy'),
    isWatchable: ['flatrate', 'free', 'ads', 'rent'].some(has),
  };
}

/** One TMDb call. Only the short answer is kept, because the full one covers every country. */
export async function getHomeViewing(
  tmdbId: number,
  fetchImpl: TMDbFetch = fetch,
  options: TMDbRequestOptions = {},
): Promise<HomeViewing> {
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    throw new TMDbRequestError('A valid TMDb movie id is required.', 400);
  }

  const path = `/movie/${tmdbId}`;
  const searchParams = { append_to_response: 'release_dates,watch/providers' };
  const load = async () =>
    normalizeHomeViewing(await fetchTMDbJsonUncached(path, searchParams, fetchImpl, options));
  const cache = options.cache === undefined ? defaultTMDbResponseCache : options.cache;

  return cache
    ? cache.getOrLoad(createTMDbCacheKey(path, searchParams), TMDB_HOME_VIEWING_CACHE_TTL_MS, load)
    : load();
}

export async function getFreshMovieDetails(
  tmdbId: number,
  fetchImpl: TMDbFetch = fetch,
): Promise<NormalizedMovieDetail> {
  return getMovieDetails(tmdbId, fetchImpl, { cache: null });
}

export { TMDbEnvironmentError };
