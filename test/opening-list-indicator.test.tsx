// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpeningListIndicator } from '../src/app/watchlist/opening-list-indicator';

const { useLinkStatus } = vi.hoisted(() => ({ useLinkStatus: vi.fn() }));

vi.mock('next/link', () => ({ useLinkStatus }));

afterEach(cleanup);

describe('OpeningListIndicator', () => {
  it('says nothing until the row is tapped', () => {
    useLinkStatus.mockReturnValue({ pending: false });
    render(<OpeningListIndicator />);

    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('announces and tints the row while the list opens', () => {
    useLinkStatus.mockReturnValue({ pending: true });
    render(<OpeningListIndicator />);

    expect(screen.getByRole('status').textContent).toBe('Opening list…');
  });
});
