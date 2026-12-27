import { isE2ETestModeEnabled } from '../e2e/fixtures';
import { findAmcShowtimes, readAmcApiKey } from './amc';
import { findApiCinemaShowtimes, readApiCinemaKey } from './api-cinema';
import {
  ShowtimesBusyError,
  type ShowtimesQuery,
  type ShowtimesResponse,
  type ShowtimesSourceId,
  type ShowtimesSourceResult,
} from './shared';

interface ShowtimesSource {
  id: ShowtimesSourceId;
  /** Whether this deployment has what the source needs, such as its key. */
  isConfigured(): boolean;
  find(query: ShowtimesQuery): Promise<Omit<ShowtimesSourceResult, 'source'>>;
}

const SOURCES: ShowtimesSource[] = [
  { id: 'amc', isConfigured: () => readAmcApiKey() !== null, find: findAmcShowtimes },
  { id: 'api-cinema', isConfigured: () => readApiCinemaKey() !== null, find: findApiCinemaShowtimes },
];

/** Without a source, the app does not offer showtimes at all. */
export function areShowtimesConfigured(): boolean {
  return isE2ETestModeEnabled() || SOURCES.some((source) => source.isConfigured());
}

/** Asks every configured source. One that fails does not hide the others. */
export async function findShowtimes(query: ShowtimesQuery): Promise<ShowtimesResponse> {
  return {
    sources: await Promise.all(
      SOURCES.filter((source) => source.isConfigured()).map(async ({ find, id }) => {
        try {
          return { source: id, ...await find(query) };
        } catch (error) {
          console.error(`Showtimes from ${id} failed:`, error instanceof Error ? error.message : 'unknown error');
          const status = error instanceof ShowtimesBusyError ? 'busy' as const : 'unavailable' as const;
          return { source: id, status, theaters: [] };
        }
      }),
    ),
  };
}
