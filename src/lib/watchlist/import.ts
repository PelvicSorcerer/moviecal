/**
 * Reading a pasted movie list and deciding which search result each line means.
 * Pure functions: safe to use in both the browser and server routes.
 */
import { CLOSE_TITLE, isSameTitle, normalizeTitle, titleCloseness } from '../movie-title';
import type { NormalizedMovieSummary } from '../tmdb/client';

export const MAX_IMPORT_LINES = 200;
export const MAX_IMPORT_SUGGESTIONS = 5;
/** The most of a title that is searched for. */
export const MAX_IMPORT_TITLE_LENGTH = 200;
/** Below this many TMDb votes a film is too little known to trust on its title alone. */
export const WELL_KNOWN_VOTES = 100;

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

function releaseYear(movie: RankableMovie): number | null {
  return movie.releaseDate ? Number(movie.releaseDate.slice(0, 4)) : null;
}

const votes = (movie: RankableMovie): number => movie.voteCount ?? 0;

/** Films from the year given, or one off: lists often carry a festival or local release year. */
function fromYear(movies: RankableMovie[], wanted: number | null): RankableMovie[] {
  if (wanted === null) return movies;

  const sameYear = movies.filter((movie) => releaseYear(movie) === wanted);

  return sameYear.length > 0 ? sameYear : movies.filter((movie) => {
    const year = releaseYear(movie);
    return year !== null && Math.abs(year - wanted) === 1;
  });
}

/**
 * `results` come from searching the title as typed, best first. `nearResults` come
 * from looser searches, so they count only when their title is nearly the same.
 */
export function matchImportQuery(
  query: { title: string; year: number | null },
  results: RankableMovie[],
  nearResults: RankableMovie[] = [],
): ImportMatch {
  const wanted = normalizeTitle(query.title);
  const all = [...results, ...nearResults];
  const sameTitle = all
    .filter((movie) => isSameTitle(movie.title, query.title))
    .sort((a, b) => votes(b) - votes(a));
  const exact = fromYear(
    sameTitle.filter((movie) => normalizeTitle(movie.title) === wanted),
    query.year,
  );
  // "Land of the Bad" for Land of Bad: used only when no film has the title as typed.
  const pool = exact.length > 0 ? exact : fromYear(sameTitle, query.year);
  const [best, next] = pool;
  const isWellKnown = best !== undefined && votes(best) >= WELL_KNOWN_VOTES;
  // Films that share a title are common. Pick one only when it is far better known.
  const standsOut = best !== undefined && (
    next === undefined
      ? isWellKnown || exact.length > 0
      : isWellKnown && votes(best) >= votes(next) * 10
  );
  // An obscure or inexact title is not safe next to a much better known near match.
  const overshadowed = best !== undefined && query.year === null
    && (!isWellKnown || exact.length === 0)
    && [...results, ...sameTitle].some((movie) => (
      votes(movie) >= Math.max(WELL_KNOWN_VOTES, votes(best) * 10)
    ));
  const confident = standsOut && !overshadowed ? best : null;

  const closeness = (movie: RankableMovie) => {
    const value = titleCloseness(query.title, movie.title);
    return value >= CLOSE_TITLE ? value : 0;
  };
  const others = all
    .map((movie) => ({ movie, closeness: closeness(movie) }))
    .sort((a, b) => b.closeness - a.closeness)
    .map(({ movie }) => movie);
  const ordered = [
    ...new Set([
      ...(confident ? [confident] : []),
      ...fromYear(sameTitle, query.year),
      ...sameTitle,
      ...others,
    ]),
  ];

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
