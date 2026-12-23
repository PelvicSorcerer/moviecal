/**
 * Reading a pasted movie list and deciding which search result each line means.
 * Pure functions: safe to use in both the browser and server routes.
 */
import type { NormalizedMovieSummary } from '../tmdb/client';

export const MAX_IMPORT_LINES = 200;
export const MAX_IMPORT_SUGGESTIONS = 5;

export interface ImportQuery {
  /** The pasted line, as typed. */
  line: string;
  title: string;
  year: number | null;
}

export type RankableMovie = NormalizedMovieSummary & { voteCount?: number };

export interface ImportMatch {
  /** Best suggestions first. */
  candidates: NormalizedMovieSummary[];
  /** Set only when one suggestion is clearly the film that was meant. */
  confidentId: number | null;
}

const YEAR = '(?:18|19|20)\\d{2}';

export function parseImportLine(rawLine: string): ImportQuery | null {
  const line = rawLine.trim();
  let title = line
    // Bullets, checkboxes and "1." / "2)" numbering. "12 Angry Men" is untouched.
    .replace(/^(?:[-*•–—+>]\s+)+/, '')
    .replace(/^\[[ xX✓]?\]\s*/, '')
    .replace(/^\d{1,3}[.)]\s+/, '')
    .replace(/\*\*|__/g, '')
    .trim();
  let year: number | null = null;

  // A year counts only when it is set apart, so "Blade Runner 2049" keeps its number.
  // Anything after a bracketed year is a note or a rating: "Heat (1995) ★★★★".
  const match = new RegExp(
    `^(.+?)(?:\\s*[([](${YEAR})[)\\]].*|\\s*[,|\\t]\\s*(${YEAR})|\\s+[-–—]\\s+(${YEAR}))$`,
  ).exec(title);

  if (match) {
    title = match[1].trim();
    year = Number(match[2] ?? match[3] ?? match[4]);
  }

  title = title.replace(/^["“](.+)["”]$/, '$1').trim();

  return /[\p{L}\p{N}]/u.test(title) ? { line, title, year } : null;
}

export function parseImportList(text: string): ImportQuery[] {
  return text.split(/\r?\n/).flatMap((line) => parseImportLine(line) ?? []);
}

/** "Alien 1979" read as a title and a year, for when the whole line matches nothing. */
export function splitTrailingYear(title: string): { title: string; year: number } | null {
  const match = new RegExp(`^(.+?)\\s+(${YEAR})$`).exec(title);

  return match ? { title: match[1], year: Number(match[2]) } : null;
}

export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function releaseYear(movie: RankableMovie): number | null {
  return movie.releaseDate ? Number(movie.releaseDate.slice(0, 4)) : null;
}

const votes = (movie: RankableMovie): number => movie.voteCount ?? 0;

export function matchImportQuery(
  query: { title: string; year: number | null },
  results: RankableMovie[],
): ImportMatch {
  const wanted = normalizeTitle(query.title);
  const exact = results
    .filter((movie) => normalizeTitle(movie.title) === wanted)
    .sort((a, b) => votes(b) - votes(a));
  let pool = exact;

  if (query.year !== null) {
    const sameYear = exact.filter((movie) => releaseYear(movie) === query.year);
    // Lists often carry a festival or local release year that is one off.
    pool = sameYear.length > 0 ? sameYear : exact.filter((movie) => {
      const year = releaseYear(movie);
      return year !== null && Math.abs(year - query.year!) === 1;
    });
  }

  const [best, next] = pool;
  // Films that share a title are common. Pick one only when it is far better known.
  const standsOut = best !== undefined && (
    next === undefined || (votes(best) >= 100 && votes(best) >= votes(next) * 10)
  );
  // An obscure exact title is not safe next to a much better known near match.
  const overshadowed = best !== undefined && query.year === null && votes(best) < 100
    && results.some((movie) => votes(movie) >= Math.max(100, votes(best) * 10));
  const confident = standsOut && !overshadowed ? best : null;

  const ordered = [...new Set([...(confident ? [confident] : []), ...pool, ...exact, ...results])];

  return {
    candidates: ordered.slice(0, MAX_IMPORT_SUGGESTIONS).map((movie) => ({
      tmdbId: movie.tmdbId,
      title: movie.title,
      releaseDate: movie.releaseDate,
      posterPath: movie.posterPath,
      overview: movie.overview,
    })),
    confidentId: confident?.tmdbId ?? null,
  };
}
