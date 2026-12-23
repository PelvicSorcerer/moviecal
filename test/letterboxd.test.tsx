// @vitest-environment jsdom

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RateOnLetterboxdLink } from '../src/app/watchlist/rate-on-letterboxd-link';
import { letterboxdMovieUrl } from '../src/lib/letterboxd';

describe('letterboxdMovieUrl', () => {
  it('looks the movie up by its TMDb id, without a trailing slash', () => {
    expect(letterboxdMovieUrl(27205)).toBe('https://letterboxd.com/tmdb/27205');
  });
});

describe('RateOnLetterboxdLink', () => {
  it('names the movie and opens it in a new tab', () => {
    render(<RateOnLetterboxdLink movie={{ title: 'Inception', tmdbId: 27205 }} />);

    const link = screen.getByRole('link', {
      name: 'Rate on Letterboxd (Inception, opens in a new tab)',
    });

    expect(link.getAttribute('href')).toBe('https://letterboxd.com/tmdb/27205');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});
