'use client';

import { useEffect, useState, type FormEvent } from 'react';

import {
  formatShowingTime,
  isZipCode,
  SHOWTIMES_CREDITS,
  SHOWTIMES_RADIUS_MILES,
  SHOWTIMES_SOURCE_NAMES,
  type ShowtimesResponse,
  type TheaterShowtimes,
} from '../../lib/showtimes/shared';
import type { WatchlistItem } from '../../lib/watchlist';
import { Button, ButtonLink, TextField, TextLink } from '../ui';

const ZIP_STORAGE_KEY = 'moviecal:showtimes-zip';

type Search =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'done'; response: ShowtimesResponse };

// Storage can be turned off in the browser. The ZIP code is then asked for each time.
function readSavedZip(): string {
  try {
    const zip = window.localStorage.getItem(ZIP_STORAGE_KEY) ?? '';
    return isZipCode(zip) ? zip : '';
  } catch {
    return '';
  }
}

function saveZip(zip: string) {
  try {
    window.localStorage.setItem(ZIP_STORAGE_KEY, zip);
  } catch {
    // It still works for this visit.
  }
}

function ZipForm({ initialZip, onSubmit }: { initialZip: string; onSubmit(zip: string): void }) {
  const [zip, setZip] = useState(initialZip);
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();

    if (isZipCode(zip.trim())) {
      onSubmit(zip.trim());
    } else {
      setError('Enter a five-digit ZIP code.');
    }
  }

  return (
    <form className="flex items-start gap-3" noValidate onSubmit={submit}>
      <TextField
        label="ZIP code"
        name="zip"
        autoComplete="postal-code"
        autoFocus
        inputMode="numeric"
        maxLength={5}
        value={zip}
        onChange={(event) => {
          setZip(event.target.value);
          setError(null);
        }}
        error={error}
        hint="Saved in this browser only."
        className="w-40"
      />
      <Button type="submit" className="mt-[1.625rem] shrink-0">Find theaters</Button>
    </form>
  );
}

function Theater({ date, heading: Heading, movieTitle, theater }: {
  date: string;
  heading: 'h3' | 'h4';
  movieTitle: string;
  theater: TheaterShowtimes;
}) {
  const distance = theater.distanceMiles === null ? null : `${theater.distanceMiles.toFixed(1)} miles away`;

  return (
    <li>
      <Heading className="font-semibold text-ink">{theater.name}</Heading>
      <p>{[theater.city, distance].filter(Boolean).join(' · ')}</p>
      <ul className="mt-2 flex flex-wrap gap-x-2 gap-y-3">
        {theater.showings.map((showing) => (
          <li key={showing.id} className="flex flex-col items-start gap-1">
            {showing.bookingUrl ? (
              <ButtonLink href={showing.bookingUrl} prefetch={false} target="_blank" rel="noopener noreferrer">
                {formatShowingTime(showing.startsAt, date)}{' '}
                <span className="sr-only">({movieTitle} at {theater.name}, opens in a new tab)</span>
              </ButtonLink>
            ) : (
              <span className="inline-flex min-h-11 items-center rounded-lg bg-subtle px-4 text-sm text-muted">
                {formatShowingTime(showing.startsAt, date)}{showing.soldOut ? ' · Sold out' : ''}
              </span>
            )}
            {showing.format ? <span className="text-xs text-muted">{showing.format}</span> : null}
          </li>
        ))}
      </ul>
      {theater.ticketsUrl && theater.showings.some(({ bookingUrl, soldOut }) => !bookingUrl && !soldOut) ? (
        <p className="mt-2">
          <TextLink href={theater.ticketsUrl} prefetch={false} target="_blank" rel="noopener noreferrer">
            Get tickets <span className="sr-only">at {theater.name} (opens in a new tab)</span>
          </TextLink>
        </p>
      ) : null}
    </li>
  );
}

const LIMIT_REACHED = 'This week’s searches for theaters other than AMC are used up. They start again on Monday.';

function describeSearch(search: Search, zip: string, theaterCount: number): string {
  if (search.status === 'loading') return 'Looking for showtimes…';
  if (search.status === 'failed') return 'We couldn’t get showtimes. Try again.';
  if (theaterCount > 0) return `Showtimes at ${theaterCount} ${theaterCount === 1 ? 'theater' : 'theaters'}.`;

  const { sources } = search.response;

  if (sources.every(({ status }) => status === 'limit-reached')) return LIMIT_REACHED;

  if (sources.every(({ status }) => status === 'unavailable' || status === 'limit-reached')) {
    return 'Showtimes aren’t available right now. Try again in a few minutes.';
  }

  if (sources.some(({ nearestFarther }) => nearestFarther)) {
    return `No showtimes found within ${SHOWTIMES_RADIUS_MILES} miles of ${zip} on this day. `
      + 'This is the nearest theater we found with this movie.';
  }

  return sources.some(({ status }) => status === 'ok')
    ? `No showtimes found near ${zip} on this day.`
    : `We couldn’t find ZIP code ${zip}. Check it and try again.`;
}

/** Where and when one movie plays nearby. Nothing is looked up until this is on screen. */
export function ShowtimesPanel({
  id,
  isOnMoviePage = false,
  movie,
  today,
}: {
  id: string;
  /** There the panel stands on its own, so it carries a heading. */
  isOnMoviePage?: boolean;
  movie: Pick<WatchlistItem['movie'], 'releaseDate' | 'title' | 'tmdbId'>;
  today: string;
}) {
  const [zip, setZip] = useState(readSavedZip);
  const [isEditingZip, setIsEditingZip] = useState(false);
  const [date, setDate] = useState(
    movie.releaseDate && movie.releaseDate > today ? movie.releaseDate : today,
  );
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState<Search>({ status: 'loading' });
  const { tmdbId } = movie;

  useEffect(() => {
    // The date is empty while someone is typing it.
    if (!zip || !date) return undefined;

    const controller = new AbortController();
    setSearch({ status: 'loading' });

    void (async () => {
      try {
        const params = new URLSearchParams({ date, tmdb_id: String(tmdbId), zip });
        const response = await fetch(`/api/showtimes?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error('Showtimes request failed.');
        const body = await response.json() as ShowtimesResponse;
        if (!controller.signal.aborted) setSearch({ status: 'done', response: body });
      } catch {
        if (!controller.signal.aborted) setSearch({ status: 'failed' });
      }
    })();

    return () => controller.abort();
  }, [attempt, date, tmdbId, zip]);

  function changeZip(nextZip: string) {
    saveZip(nextZip);
    setZip(nextZip);
    setIsEditingZip(false);
  }

  const heading = isOnMoviePage
    ? <h2 className="mb-4 text-lg font-semibold text-ink">Showtimes</h2>
    : null;

  if (!zip || isEditingZip) {
    return (
      <section id={id} aria-label={`Showtimes for ${movie.title}`} className="border-t border-line pt-4">
        {heading}
        <ZipForm initialZip={zip} onSubmit={changeZip} />
      </section>
    );
  }

  const sources = search.status === 'done' ? search.response.sources : [];
  const byDistance = (a: TheaterShowtimes, b: TheaterShowtimes) =>
    (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity);
  const theaters = sources.flatMap((result) => result.theaters).sort(byDistance);
  // Offered only when no source has a theater nearby.
  const farther = theaters.length === 0
    ? sources.flatMap(({ nearestFarther }) => nearestFarther ?? []).sort(byDistance).slice(0, 1)
    : [];
  const shown = theaters.length > 0 ? theaters : farther;
  const missing = sources
    .filter(({ status }) => status === 'unavailable')
    .map(({ source }) => SHOWTIMES_SOURCE_NAMES[source]);
  const isLimitReached = sources.some(({ status }) => status === 'limit-reached');
  const credits = sources
    .filter((result) => result.theaters.length > 0
      || (farther.length > 0 && result.nearestFarther === farther[0]))
    .flatMap(({ source }) => SHOWTIMES_CREDITS[source] ?? []);
  const canRetry = search.status === 'failed' || missing.length > 0;

  return (
    <section
      id={id}
      aria-label={`Showtimes for ${movie.title}`}
      className="flex flex-col gap-4 border-t border-line pt-4"
    >
      {heading}
      <div className="flex flex-wrap items-end gap-3">
        <TextField
          label="Date"
          type="date"
          min={today}
          value={date}
          onChange={(event) => setDate(event.target.value)}
          className="w-40"
        />
        <Button variant="quiet" onClick={() => setIsEditingZip(true)}>
          Change ZIP ({zip})
        </Button>
      </div>

      {date ? (
        <p role="status" className={theaters.length > 0 ? 'sr-only' : undefined}>
          {describeSearch(search, zip, theaters.length)}
        </p>
      ) : null}

      {shown.length > 0 ? (
        <>
          <ul className="flex flex-col gap-5">
            {shown.map((theater) => (
              <Theater
                key={theater.id}
                date={date}
                heading={isOnMoviePage ? 'h3' : 'h4'}
                movieTitle={movie.title}
                theater={theater}
              />
            ))}
          </ul>
          {missing.length > 0 ? <p>{missing.join(' and ')} times aren’t available right now.</p> : null}
          {sources.some(({ isPartial }) => isPartial)
            ? <p>There are too many showings nearby to list them all, so some theaters are missing.</p>
            : null}
          <p>Times can change. Check with the theater before you go.</p>
          {credits.map(({ name, url }) => (
            <p key={name}>
              Some showtimes by{' '}
              <TextLink href={url} prefetch={false} target="_blank" rel="noopener noreferrer">
                {name}<span className="sr-only"> (opens in a new tab)</span>
              </TextLink>
            </p>
          ))}
        </>
      ) : null}

      {isLimitReached && sources.some(({ status }) => status !== 'limit-reached')
        ? <p>{LIMIT_REACHED}</p>
        : null}

      {canRetry ? (
        <div><Button onClick={() => setAttempt((current) => current + 1)}>Try again</Button></div>
      ) : null}
    </section>
  );
}
