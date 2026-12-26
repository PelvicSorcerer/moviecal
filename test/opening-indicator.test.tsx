// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { OpeningIndicator } from '../src/app/ui/opening-indicator';

const { useLinkStatus } = vi.hoisted(() => ({ useLinkStatus: vi.fn() }));

vi.mock('next/link', () => ({ useLinkStatus }));

afterEach(cleanup);

describe('OpeningIndicator', () => {
  it('says nothing until the row is tapped', () => {
    useLinkStatus.mockReturnValue({ pending: false });
    render(<OpeningIndicator label="Opening list…" />);

    expect(screen.getByRole('status').textContent).toBe('');
  });

  it('announces and tints the row while the list opens', () => {
    useLinkStatus.mockReturnValue({ pending: true });
    render(<OpeningIndicator label="Opening list…" />);

    expect(screen.getByRole('status').textContent).toBe('Opening list…');
  });
});
