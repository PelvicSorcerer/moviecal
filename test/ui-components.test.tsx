// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  MovieCard,
  PageHeader,
  Select,
  TextField,
} from '../src/app/ui';

afterEach(cleanup);

describe('Button and ButtonLink', () => {
  it.each([
    ['primary', 'bg-accent'],
    ['secondary', 'border-line-strong'],
    ['quiet', 'text-accent'],
    ['danger', 'bg-danger'],
  ] as const)('styles the %s variant with a 44px minimum height', (variant, expectedClass) => {
    render(<Button variant={variant}>Save</Button>);

    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.className).toContain(expectedClass);
    expect(button.className).toContain('min-h-11');
  });

  it('defaults to a secondary, non-submitting button and passes attributes through', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick} disabled={false} fullWidth className="extra">Go</Button>);

    const button = screen.getByRole('button', { name: 'Go' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.className).toContain('border-line-strong');
    expect(button.className).toContain('w-full');
    expect(button.className).toContain('extra');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('allows submit buttons and disabled buttons', () => {
    render(<Button type="submit" disabled>Send</Button>);

    const button = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(button.type).toBe('submit');
    expect(button.disabled).toBe(true);
  });

  it('renders ButtonLink as a link with the same look', () => {
    render(<ButtonLink href="/search" variant="primary">Search movies</ButtonLink>);

    const link = screen.getByRole('link', { name: 'Search movies' });
    expect(link.getAttribute('href')).toBe('/search');
    expect(link.className).toContain('bg-accent');
    expect(link.className).toContain('min-h-11');
  });
});

describe('Alert', () => {
  it.each([
    ['error', 'alert', 'bg-danger-soft'],
    ['success', 'status', 'bg-success-soft'],
    ['info', 'status', 'bg-accent-soft'],
  ] as const)('announces the %s tone with role=%s', (tone, role, expectedClass) => {
    render(<Alert tone={tone} title="Heads up">Details here.</Alert>);

    const alert = screen.getByRole(role);
    expect(alert.className).toContain(expectedClass);
    expect(alert.getAttribute('data-tone')).toBe(tone);
    expect(within(alert).getByText('Heads up')).toBeDefined();
    expect(within(alert).getByText('Details here.')).toBeDefined();
  });

  it('defaults to info, renders an action, and lets the role be overridden', () => {
    render(<Alert role="note" action={<Button>Try again</Button>}>Saved for later.</Alert>);

    const alert = screen.getByRole('note');
    expect(alert.getAttribute('data-tone')).toBe('info');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeDefined();
  });
});

describe('PageHeader', () => {
  it('renders the only h1 with just a title', () => {
    render(<PageHeader title="Watchlists" />);

    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Watchlists');
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('renders the description, actions, back link and title id', () => {
    render(
      <PageHeader
        titleId="page-title"
        title="Friday movie night"
        description="Movies to watch together."
        actions={<Button variant="primary">Invite</Button>}
        back={{ href: '/watchlist', label: 'Watchlists' }}
      />,
    );

    expect(screen.getByRole('heading', { level: 1 }).id).toBe('page-title');
    expect(screen.getByText('Movies to watch together.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Invite' })).toBeDefined();
    expect(screen.getByRole('link', { name: /Watchlists/ }).getAttribute('href')).toBe('/watchlist');
  });
});

describe('MovieCard', () => {
  it('renders poster, title, release date, overview, badges, actions and status', () => {
    render(
      <MovieCard
        title="The Matrix"
        posterPath="/matrix.jpg"
        releaseDate="Mar 31, 1999"
        overview="A hacker learns the truth."
        badges={<Badge tone="accent">Upcoming</Badge>}
        actions={<Button>Remove</Button>}
      >
        Added to My watchlist.
      </MovieCard>,
    );

    const card = screen.getByRole('article');
    expect(card.className).toContain('border-line');
    expect(within(card).getByRole('img', { name: 'The Matrix' })).toBeDefined();
    expect(within(card).getByRole('heading', { level: 3, name: 'The Matrix' })).toBeDefined();
    expect(within(card).getByText('Mar 31, 1999')).toBeDefined();
    expect(within(card).getByText('A hacker learns the truth.').className).toContain('line-clamp-3');
    expect(within(card).getByText('Upcoming')).toBeDefined();
    expect(within(card).getByRole('button', { name: 'Remove' })).toBeDefined();
    expect(within(card).getByText('Added to My watchlist.')).toBeDefined();
  });

  it('links the title to the movie, and keeps the actions outside the link', () => {
    render(
      <MovieCard title="Arrival" posterPath={null} href="/movies/1" actions={<Button>Remove</Button>} />,
    );

    const link = screen.getByRole('link', { name: 'Arrival' });
    expect(link.getAttribute('href')).toBe('/movies/1');
    expect(link.contains(screen.getByRole('button', { name: 'Remove' }))).toBe(false);
  });

  it('renders a borderless list row with only a title and a poster placeholder', () => {
    render(
      <ul>
        <MovieCard as="li" variant="row" headingLevel={2} title="Arrival" posterPath={null} />
      </ul>,
    );

    const row = screen.getByRole('listitem');
    expect(row.className).not.toContain('border');
    expect(within(row).getByRole('heading', { level: 2, name: 'Arrival' })).toBeDefined();
    expect(within(row).getByRole('img', { name: 'No poster available for Arrival' })).toBeDefined();
    expect(within(row).queryByRole('button')).toBeNull();
  });
});

describe('form fields', () => {
  it('labels a TextField and wires hint and error text to the input', () => {
    render(<TextField label="Email" name="email" hint="We never share it." error="Enter an email." />);

    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby')!.split(' ');
    expect(describedBy.map((id) => document.getElementById(id)?.textContent))
      .toEqual(['We never share it.', 'Enter an email.']);
    expect(input.className).toContain('min-h-11');
  });

  it('keeps a hidden label available to assistive technology', () => {
    render(<TextField label="Search movies" hideLabel type="search" id="q" />);

    const input = screen.getByRole('searchbox', { name: 'Search movies' });
    expect(input.id).toBe('q');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(screen.getByText('Search movies').className).toBe('sr-only');
  });

  it('labels a Select and renders its options', () => {
    render(
      <Select label="Add to" defaultValue="b">
        <option value="a">My watchlist</option>
        <option value="b">Friday movie night</option>
      </Select>,
    );

    const select = screen.getByRole('combobox', { name: 'Add to' }) as HTMLSelectElement;
    expect(select.value).toBe('b');
    expect(within(select).getAllByRole('option')).toHaveLength(2);
  });
});

describe('Card, EmptyState and Badge', () => {
  it('renders a titled section card with actions', () => {
    render(
      <Card as="section" aria-label="Members" title="Members" description="People on this list." actions={<Button>Invite</Button>}>
        <p>Body</p>
      </Card>,
    );

    const card = screen.getByRole('region', { name: 'Members' });
    expect(card.className).toContain('rounded-xl');
    expect(card.className).toContain('p-4');
    expect(within(card).getByRole('heading', { level: 2, name: 'Members' })).toBeDefined();
    expect(within(card).getByText('People on this list.')).toBeDefined();
    expect(within(card).getByRole('button', { name: 'Invite' })).toBeDefined();
  });

  it('renders a plain card without a header, and a flush card without padding', () => {
    const { container } = render(<><Card>Plain</Card><Card flush>Flush</Card></>);

    const [plain, flush] = Array.from(container.children);
    expect(plain.querySelector('h2')).toBeNull();
    expect(plain.className).toContain('p-4');
    expect(flush.className).not.toContain('p-4');
  });

  it('renders an empty state with a heading, description and action', () => {
    render(
      <EmptyState
        title="No movies yet"
        description="Search for a movie to add."
        action={<ButtonLink href="/search" variant="primary">Search movies</ButtonLink>}
      />,
    );

    expect(screen.getByRole('heading', { level: 2, name: 'No movies yet' })).toBeDefined();
    expect(screen.getByText('Search for a movie to add.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Search movies' })).toBeDefined();
  });

  it.each([
    ['neutral', 'bg-subtle'],
    ['accent', 'bg-accent-soft'],
    ['success', 'bg-success-soft'],
    ['danger', 'bg-danger-soft'],
  ] as const)('renders the %s badge tone', (tone, expectedClass) => {
    render(<Badge tone={tone}>Shared</Badge>);

    expect(screen.getByText('Shared').className).toContain(expectedClass);
  });
});
