import { describe, expect, it } from 'vitest';

import {
  getResultCountLabel,
  getSearchHref,
  getWatchlistSignInHref,
  getWatchlistStatusMessage,
  shouldSyncSubmittedQuery,
} from '../src/app/search/search-page-client';
import { formatReleaseDate } from '../src/lib/format-release-date';

describe('search page helpers', () => {
  it('formats known release dates for result cards', () => {
    expect(formatReleaseDate('1999-03-31')).toBe('Mar 31, 1999');
  });

  it('falls back when a release date is missing or invalid', () => {
    expect(formatReleaseDate(null)).toBe('Release date TBA');
    expect(formatReleaseDate('not-a-date')).toBe('Release date TBA');
  });

  it('builds a clean search href from trimmed user input', () => {
    expect(getSearchHref('/search', '  fight club  ')).toBe('/search?q=fight%20club');
    expect(getSearchHref('/search', '   ')).toBe('/search');
  });

  it('builds a sign-in link that returns to the current search', () => {
    expect(getWatchlistSignInHref('/search', 'fight club')).toBe(
      '/sign-in?next=%2Fsearch%3Fq%3Dfight%2520club',
    );
  });

  it('only syncs URL-driven search state when the submitted query changes', () => {
    expect(shouldSyncSubmittedQuery('matrix', 'matrix')).toBe(false);
    expect(shouldSyncSubmittedQuery('matrix', 'fight club')).toBe(true);
  });

  it('renders result count labels for singular and plural result sets', () => {
    expect(getResultCountLabel(1)).toBe('1 match');
    expect(getResultCountLabel(2)).toBe('2 matches');
    expect(getResultCountLabel(1234)).toBe((1234).toLocaleString() + ' matches');
  });

  it('describes watchlist save states without exposing implementation details', () => {
    expect(getWatchlistStatusMessage(undefined, 'My watchlist')).toBe('');
    expect(getWatchlistStatusMessage({ status: 'saved' }, null)).toBe('Saved to your watchlist.');
    expect(
      getWatchlistStatusMessage(
        {
          status: 'saved',
          watchlistName: 'Friday movie night',
        },
        'My watchlist',
      ),
    ).toBe(
      'Saved to Friday movie night.',
    );
    expect(getWatchlistStatusMessage({ status: 'error' }, 'My watchlist')).toBe(
      'Could not add this movie right now.',
    );
  });
});
