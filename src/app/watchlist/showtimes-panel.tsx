'use client';

import { useEffect, useState, type FormEvent } from 'react';

import {
  formatShowingTime,
  isZipCode,
  SHOWTIMES_SOURCE_NAMES,
  type Showing,
  type ShowtimesResponse,
  type TheaterShowtimes,
} from '../../lib/showtimes/shared';
import type { WatchlistItem } from '../../lib/watchlist';
import { Button, ButtonLink, TextField } from '../ui';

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

function ShowingTime({
  date,
  movieTitle,
  showing,
  theaterName,
}: {
  date: string;
  movieTitle: string;
  showing: Showing;
  theaterName: string;
}) {
  const time = formatShowingTime(showing.startsAt, date);
  const format = showing.format ? <span className="text-xs text-muted">{showing.format}</span> : null;

  return (
    <li className="flex flex-col items-start gap-1">
      {showing.bookingUrl ? (
        <ButtonLink
          href={showing.bookingUrl}
          prefetch={false}
          target="_blank"
          rel="noopener noreferrer"
        >
          {time}{' '}
          <span className="sr-only">({movieTitle} at {theaterName}, opens in a new tab)</span>
        </ButtonLink>
      ) : (
        <span className="inline-flex min-h-11 items-center rounded-lg bg-subtle px-4 text-sm text-muted">
          {time}{showing.soldOut ? ' · Sold out' : ''}
        </span>
      )}
      {format}
    </li>
  );
}

function Theater({
  date,
  movieTitle,
  theater,
}: {
  date: string;
  movieTitle: string;
  theater: TheaterShowtimes;
}) {
  const place = [
    theater.city,
    theater.distanceMiles === null ? null : `${theater.distanceMiles.toFixed(1)} miles away`,
  ].filter(Boolean).join(' · ');

  return (
    <li>
      <h4 className="font-semibold text-ink">{theater.name}</h4>
      {place ? <p>{place}</p> : null}
      <ul className="mt-2 flex flex-wrap gap-x-2 gap-y-3">
        {theater.showings.map((showing) => (
          <ShowingTime
            key={showing.id}
            date={date}
            movieTitle={movieTitle}
            showing={showing}
            theaterName={theater.name}
          />
        ))}
      </ul>
    </li>
  );
}

function describeSearch(search: Search, zip: string, theaterCount: number): string {
  if (search.status === 'loading') return 'Looking for showtimes…';
  if (search.status === 'failed') return 'We couldn’t get showtimes. Try again.';
  if (theaterCount > 0) return `Showtimes at ${theaterCount} ${theaterCount === 1 ? 'theater' : 'theaters'}.`;

  const { sources } = search.response;

  if (sources.every(({ status }) => status === 'unavailable')) {
    return 'Showtimes aren’t available right now. Try again in a few minutes.';
  }

  return sources.some(({ status }) => status === 'ok')
    ? `No showtimes found near ${zip} on this day.`
    : `We couldn’t find ZIP code ${zip}. Check it and try again.`;
}

/** Where and when one movie plays nearby. Nothing is looked up until this is on screen. */
export function ShowtimesPanel({
  id,
  movie,
  today,
}: {
  id: string;
  movie: WatchlistItem['movie'];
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

  if (!zip || isEditingZip) {
    return (
      <section id={id} aria-label={`Showtimes for ${movie.title}`} className="border-t border-line pt-4">
        <ZipForm
          initialZip={zip}
          onSubmit={(nextZip) => {
            saveZip(nextZip);
            setZip(nextZip);
            setIsEditingZip(false);
          }}
        />
      </section>
    );
  }

  const sources = search.status === 'done' ? search.response.sources : [];
  const theaters = sources
    .flatMap((result) => result.theaters)
    .sort((a, b) => (a.distanceMiles ?? Infinity) - (b.distanceMiles ?? Infinity));
  const missing = sources
    .filter(({ status }) => status === 'unavailable')
    .map(({ source }) => SHOWTIMES_SOURCE_NAMES[source]);
  const canRetry = search.status === 'failed' || missing.length > 0;

  return (
    <section
      id={id}
      aria-label={`Showtimes for ${movie.title}`}
      className="flex flex-col gap-4 border-t border-line pt-4"
    >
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

      {theaters.length > 0 ? (
        <ul className="flex flex-col gap-5">
          {theaters.map((theater) => (
            <Theater key={theater.id} date={date} movieTitle={movie.title} theater={theater} />
          ))}
        </ul>
      ) : null}

      {theaters.length > 0 && missing.length > 0 ? (
        <p>{missing.join(' and ')} times aren’t available right now.</p>
      ) : null}

      {canRetry ? (
        <div><Button onClick={() => setAttempt((current) => current + 1)}>Try again</Button></div>
      ) : null}

      {theaters.length > 0 ? <p>Times can change. Check with the theater before you go.</p> : null}
    </section>
  );
}
