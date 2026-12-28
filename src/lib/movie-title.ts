/**
 * Comparing movie titles that people type from memory, and searching again when
 * the title as typed finds nothing. Pure apart from the search passed in.
 */

/** Titles at least this alike are treated as a likely slip of the keyboard. */
export const CLOSE_TITLE = 0.65;

const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'and']);
const MAX_SHORTENED_QUERIES = 3;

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

/** The words that carry a title, or every word when it has only small ones. */
function mainWords(title: string): string[] {
  const words = normalizeTitle(title).split(' ').filter(Boolean);
  const main = words.filter((word) => !SMALL_WORDS.has(word));

  return main.length > 0 ? main : words;
}

/** The part shared by singular and plural: "bandit(s)", "bod(y/ies)", "gentlem(a/en)". */
function stem(word: string): string {
  return /m[ae]n$/.test(word)
    ? word.slice(0, -2)
    : word.replace(/(?<=.{3})(?:ies?|y|es|e|(?<!s)s)$/, '');
}

/** True when titles differ at most by small words and singular or plural. */
export function isSameTitle(a: string, b: string): boolean {
  const key = (title: string) => mainWords(title).map(stem).join(' ');

  return key(a) === key(b);
}

function letterPairs(title: string): string[] {
  const text = mainWords(title).join(' ');

  return Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2));
}

/** How alike two titles are, from 0 to 1 (Dice coefficient over letter pairs). */
export function titleCloseness(a: string, b: string): number {
  if (isSameTitle(a, b)) return 1;

  const pairs = letterPairs(a);
  const others = letterPairs(b);
  const total = pairs.length + others.length;
  let shared = 0;

  for (const pair of pairs) {
    const index = others.indexOf(pair);
    if (index >= 0) {
      others.splice(index, 1);
      shared += 1;
    }
  }

  return total === 0 ? 0 : (2 * shared) / total;
}

/**
 * TMDb finds a film only when every word typed is in its title, in any order, and
 * it accepts an unfinished word only at the end. So `plain` leaves out small words
 * and trims the last ending, and each of `shortened` puts one doubtful word last,
 * cut short: "Shawshenk Redemption" becomes "redemption shawsh".
 */
export function looserQueries(title: string): { plain: string | null; shortened: string[] } {
  const typed = normalizeTitle(title);
  // "Schindler's" is searched as "schindler".
  const words = mainWords(title.replace(/['’]\p{L}{1,2}(?!\p{L})/gu, ''));

  if (words.length === 0) return { plain: null, shortened: [] };

  const usable = (query: string) => query.length >= 3 && query !== typed;
  const plain = [...words.slice(0, -1), stem(words[words.length - 1])].join(' ');
  const shortened = words
    .map((word, index) => {
      const cut = word.slice(0, Math.max(4, Math.ceil(word.length * 0.6)));
      const ending = stem(word);
      const start = ending.length < cut.length ? ending : cut;

      return { word, start, others: words.filter((_, other) => other !== index) };
    })
    .filter(({ word, start }) => start !== word)
    .sort((a, b) => b.word.length - a.word.length)
    .slice(0, MAX_SHORTENED_QUERIES)
    .map(({ start, others }) => [...others, start].join(' '))
    .filter((query) => usable(query) && query !== plain);

  return { plain: usable(plain) ? plain : null, shortened: [...new Set(shortened)] };
}

/**
 * The search without "and" between words, or null when it has none. TMDb ignores
 * "&" but matches "and" as a word, so "pride and prejudice" ranks Pride & Prejudice
 * far below films spelled with "and".
 */
export function queryWithoutAnd(query: string): string | null {
  const without = query.replace(/(?<=\S\s+)and\s+(?=\S)/giu, '');

  return without === query ? null : without;
}

/**
 * Add the films that TMDb misses, or move up those it ranks low, because their title
 * has "&", "+" or a comma where `typed` has "and". They must have the typed words
 * side by side. Each goes before the first film that `withoutAnd`, the search
 * without "and", ranks below it. No other film changes its order.
 */
export function placeAmpersandTitles<T extends { tmdbId: number; title: string }>(
  typed: string,
  found: T[],
  withoutAnd: T[],
): T[] {
  const spelledOut = (title: string) => ` ${normalizeTitle(title.replace(/&/g, ' '))}`;
  const withoutAnds = (title: string) => spelledOut(title).replace(/ and(?= |$)/g, '');
  const placed = [...found];

  withoutAnd.forEach((movie, rank) => {
    if (!withoutAnds(movie.title).includes(withoutAnds(typed))) return;

    const from = placed.findIndex(({ tmdbId }) => tmdbId === movie.tmdbId);
    if (from >= 0 && spelledOut(movie.title).includes(spelledOut(typed))) return;

    const below = new Set(withoutAnd.slice(rank + 1).map(({ tmdbId }) => tmdbId));
    const to = placed.findIndex(({ tmdbId }) => below.has(tmdbId));

    if (from < 0) {
      placed.splice(to < 0 ? placed.length : to, 0, movie);
    } else if (to >= 0 && to < from) {
      placed.splice(to, 0, ...placed.splice(from, 1));
    }
  });

  return placed;
}

/** Films that looser searches find beyond `known`, stopping once a close title turns up. */
export async function searchNearTitles<T extends { tmdbId: number; title: string }>(
  title: string,
  known: T[],
  search: (query: string) => Promise<T[]>,
): Promise<T[]> {
  const { plain, shortened } = looserQueries(title);
  const films = new Map(known.map((movie) => [movie.tmdbId, movie]));
  const add = async (query: string) => {
    for (const movie of await search(query)) {
      if (!films.has(movie.tmdbId)) films.set(movie.tmdbId, movie);
    }
  };

  if (plain) await add(plain);

  for (const query of shortened) {
    if ([...films.values()].some((movie) => titleCloseness(title, movie.title) >= CLOSE_TITLE)) break;
    await add(query);
  }

  return [...films.values()].slice(new Set(known.map((movie) => movie.tmdbId)).size);
}
