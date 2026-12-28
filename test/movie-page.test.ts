import { describe, expect, it } from 'vitest';

import { formatRuntime, moviePageHref, readMoviePageOrigin } from '../src/lib/movie-page';
import { parseMovieId } from '../src/lib/tmdb/movie-id';

describe('movie page addresses', () => {
  it.each([
    '/friends',
    '/search',
    '/search?q=the%20matrix%20%26%20more',
    '/watchlist/list-1?show=watched&sort=title',
  ])('carries %s to the page and back', (from) => {
    const { searchParams } = new URL(moviePageHref(603, from), 'https://moviecal.test');

    expect(readMoviePageOrigin(searchParams.get('from')!)?.href).toBe(from);
  });

  it('names the list it came from', () => {
    expect(readMoviePageOrigin('/watchlist/list-1')).toMatchObject({ kind: 'list', watchlistId: 'list-1' });
  });

  it.each([
    undefined,
    '',
    ['/search', '/search'],
    'https://evil.test/search',
    '//evil.test/search',
    '/\\evil.test/search',
    'javascript:alert(1)',
    '/watchlist',
    '/friends/circle',
    '/watchlist/invite/secret',
    '/watchlist/../auth/sign-out',
    '//[',
  ])('ignores %j', (from) => {
    expect(readMoviePageOrigin(from)).toBeNull();
  });

  it.each([
    ['603', 603], ['2147483647', 2147483647],
    ['0', null], ['2147483648', null], ['-1', null], ['6.3', null], ['603abc', null], ['', null],
  ])('reads the movie id %j as %j', (value, expected) => {
    expect(parseMovieId(value)).toBe(expected);
  });
});

it.each([[136, '2h 16m'], [120, '2h'], [45, '45m']])('formats %i minutes as %s', (minutes, expected) => {
  expect(formatRuntime(minutes)).toBe(expected);
});
