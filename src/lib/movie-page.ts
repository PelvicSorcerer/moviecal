const PATH_BASE = 'https://moviecal.invalid';

/** A movie's page. `from` is the page that its back link returns to. */
export function moviePageHref(tmdbId: number, from?: string): string {
  return `/movies/${tmdbId}${from ? `?from=${encodeURIComponent(from)}` : ''}`;
}

export type MoviePageOrigin =
  | { kind: 'friends'; href: string }
  | { kind: 'search'; href: string }
  | { kind: 'list'; href: string; watchlistId: string };

/**
 * Where a movie's page was opened from. `from` is part of the address, so anyone
 * can write it: only this site's search, list and Friends pages count.
 */
export function readMoviePageOrigin(
  from: string | string[] | undefined,
): MoviePageOrigin | null {
  if (typeof from !== 'string' || !URL.canParse(from, PATH_BASE)) {
    return null;
  }

  const { origin, pathname, search } = new URL(from, PATH_BASE);

  if (origin !== PATH_BASE) {
    return null;
  }

  if (pathname === '/search') {
    return { kind: 'search', href: `${pathname}${search}` };
  }

  if (pathname === '/friends') {
    return { kind: 'friends', href: pathname };
  }

  const watchlistId = /^\/watchlist\/([^/]+)$/.exec(pathname)?.[1];

  return watchlistId ? { kind: 'list', href: `${pathname}${search}`, watchlistId } : null;
}

/** "2h 16m", "2h" or "45m". */
export function formatRuntime(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;

  return [hours ? `${hours}h` : '', rest ? `${rest}m` : ''].filter(Boolean).join(' ');
}
