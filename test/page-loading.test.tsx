// @vitest-environment jsdom

import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import PageLoading from '../src/app/page-loading';
import FriendsLoading from '../src/app/friends/(index)/loading';
import SearchLoading from '../src/app/search/loading';
import AccountLoading from '../src/app/settings/account/loading';
import CalendarLoading from '../src/app/settings/calendar/loading';
import WatchlistsLoading from '../src/app/watchlist/(index)/loading';

afterEach(cleanup);

describe('PageLoading', () => {
  it.each([
    ['search', 'Loading search…'],
    ['watchlists', 'Loading watchlists…'],
    ['watchlist', 'Loading watchlist…'],
    ['friends', 'Loading friends…'],
    ['calendar', 'Loading calendar…'],
  ] as const)('announces the %s page with a visually hidden status label', (page, label) => {
    render(<PageLoading page={page} />);

    const status = screen.getByRole('status');
    const statusLabel = within(status).getByText(label);
    expect(statusLabel.className).toContain('sr-only');
    expect(status.closest('[aria-busy="true"]')).not.toBeNull();
    expect(status.closest('[aria-hidden="true"]')).toBeNull();
  });

  it('hides decorative placeholders from assistive technology', () => {
    const { container } = render(<PageLoading page="search" />);

    const decoration = container.querySelector('[aria-hidden="true"]');
    expect(decoration).not.toBeNull();
    expect(decoration?.textContent).toBe('');
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('wires the search route fallback to its own announcement', () => {
    render(<SearchLoading />);

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toBe('Loading search…');
  });

  it.each([
    ['Watchlists', WatchlistsLoading, 'Loading watchlists…'],
    ['Friends', FriendsLoading, 'Loading friends…'],
    ['Calendar', CalendarLoading, 'Loading calendar…'],
    ['Account', AccountLoading, 'Loading account…'],
  ] as const)('wires the %s route fallback to its own announcement', (_name, Loading, label) => {
    render(<Loading />);

    expect(screen.getByRole('status').textContent).toBe(label);
  });
});
