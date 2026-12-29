'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { RateLimitedError, readRequestError } from '../../lib/api/rate-limit';
import {
  formatShowingTime,
  isZipCode,
  SHOWTIMES_CREDITS,
  SHOWTIMES_RADIUS_MILES,
  SHOWTIMES_SOURCE_NAMES,
  type Showing,
  type ShowtimesResponse,
  type ShowtimesSourceResult,
  type TheaterShowtimes,
} from '../../lib/showtimes/shared';
import type { WatchlistItem } from '../../lib/watchlist';
import { Button, ButtonLink, TextField, TextLink } from '../ui';

const ZIP_STORAGE_KEY = 'moviecal:showtimes-zip';

/** For choosing showings for a movie plan instead of buying tickets. */
export interface ShowingChoice {
  /** The day to search, and what to choose another with. */
  date: string;
  days: ReactNode;
  showing: (showing: Showing, at: {
    /** The day that was searched. A showing after midnight starts the day after. */
    date: string;
    source: ShowtimesSourceResult['source'];
    theater: TheaterShowtimes;
    zip: string;
  }) => ReactNode;
}

type Search =
  | { status: 'loading' }
  | { status: 'failed'; isLimited: boolean }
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

function Theater({ date, heading: Heading, movieTitle, renderShowing, theater }: {
  date: string;
  heading: 'h3' | 'h4';
  movieTitle: string;
  renderShowing?: (showing: Showing) => ReactNode;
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
            {renderShowing ? renderShowing(showing) : showing.bookingUrl ? (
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
      {!renderShowing && theater.ticketsUrl && theater.showings.some(({ bookingUrl, soldOut }) => !bookingUrl && !soldOut) ? (
        <p className="mt-2">
          <TextLink href={theater.ticketsUrl} prefetch={false} target="_blank" rel="noopener noreferrer">
            Get tickets <span className="sr-only">at {theater.name} (opens in a new tab)</span>
          </TextLink>
        </p>
      ) : null}
    </li>
  );
}

const BUSY = 'Too many people are looking up showtimes right now. Wait a few minutes, then try again.';

/** Such as "on Sunday, January 3, at 6:00 PM", on the visitor's own clock. */
function describeReset(sources: ShowtimesSourceResult[]): string {
  const resetsAt = sources.find(({ status }) => status === 'limit-reached')?.resetsAt;

  if (!resetsAt) return 'on Monday';

  const moment = new Date(resetsAt);
  const day = moment.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const time = moment.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
    .replace(/\s/g, ' ');

  return `on ${day}, at ${time}`;
}

/**
 * Whether the weekly limit is all there is to say. A source that reached it knew
 * the ZIP code, so it counts for more than another that doesn't.
 */
function isOnlyLimited(sources: ShowtimesSourceResult[]): boolean {
  return sources.some(({ status }) => status === 'limit-reached')
    && sources.every(({ status }) => status === 'limit-reached' || status === 'unknown-area');
}

const hasNoAnswer = ({ status }: ShowtimesSourceResult) =>
  status === 'unavailable' || status === 'busy' || status === 'limit-reached';

function describeSearch(search: Search, zip: string, theaterCount: number): string {
  if (search.status === 'loading') return 'Looking for showtimes…';
  if (search.status === 'failed') return search.isLimited ? BUSY : 'We couldn’t get showtimes. Try again.';
  if (theaterCount > 0) return `Showtimes at ${theaterCount} ${theaterCount === 1 ? 'theater' : 'theaters'}.`;

  const { sources } = search.response;

  if (isOnlyLimited(sources)) {
    return 'All of this week’s showtimes searches are used up. '
      + `They start again ${describeReset(sources)}. Until then, check the theater’s own website.`;
  }

  // One that is busy could still know a ZIP code that another doesn't.
  if (
    sources.some(({ status }) => status === 'busy')
    && sources.every((source) => hasNoAnswer(source) || source.status === 'unknown-area')
  ) {
    return BUSY;
  }

  if (sources.every(hasNoAnswer)) {
    return 'Showtimes aren’t available right now. Try again in a few minutes.';
  }

  if (sources.some(({ nearestFarther }) => nearestFarther)) {
    return `No showtimes found within ${SHOWTIMES_RADIUS_MILES} miles of ${zip} on this day. `
      + 'This is the nearest theater we found with this movie.';
  }

  if (sources.some(({ status }) => status === 'ok')) {
    return sources.some(hasNoAnswer)
      ? `The theaters we could check near ${zip} have no showtimes on this day.`
      : `No showtimes found near ${zip} on this day.`;
  }

  return `We couldn’t find ZIP code ${zip}. Check it and try again.`;
}

/** Where and when one movie plays nearby. Nothing is looked up until this is on screen. */
export function ShowtimesPanel({
  choice,
  id,
  isOnMoviePage = false,
  movie,
  today,
}: {
  choice?: ShowingChoice;
  id: string;
  /** There the panel stands on its own, so it carries a heading. */
  isOnMoviePage?: boolean;
  movie: Pick<WatchlistItem['movie'], 'releaseDate' | 'title' | 'tmdbId'>;
  today: string;
}) {
  const [zip, setZip] = useState(readSavedZip);
  const [isEditingZip, setIsEditingZip] = useState(false);
  const [ownDate, setDate] = useState(
    movie.releaseDate && movie.releaseDate > today ? movie.releaseDate : today,
  );
  const date = choice?.date ?? ownDate;
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState<Search>({ status: 'loading' });
  /** The days already looked up here, by ZIP code and date. */
  const answersRef = useRef(new Map<string, ShowtimesResponse>());
  const { tmdbId } = movie;

  useEffect(() => {
    // The date is empty while someone is typing it.
    if (!zip || !date) return undefined;

    const key = `${zip} ${date}`;
    const known = answersRef.current.get(key);

    if (known) {
      setSearch({ status: 'done', response: known });
      return undefined;
    }

    const controller = new AbortController();
    setSearch({ status: 'loading' });

    void (async () => {
      try {
        const params = new URLSearchParams({ date, tmdb_id: String(tmdbId), zip });
        const response = await fetch(`/api/showtimes?${params}`, { signal: controller.signal });
        if (!response.ok) throw await readRequestError(response);
        const body = await response.json() as ShowtimesResponse;
        if (!controller.signal.aborted) {
          answersRef.current.set(key, body);
          setSearch({ status: 'done', response: body });
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setSearch({ status: 'failed', isLimited: error instanceof RateLimitedError });
        }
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
  const sourceOf = (theater: TheaterShowtimes) => sources.find(
    ({ nearestFarther, theaters: nearby }) => nearestFarther === theater || nearby.includes(theater),
  )!.source;
  const theaters = sources.flatMap((result) => result.theaters).sort(byDistance);
  // Offered only when no source has a theater nearby.
  const farther = theaters.length === 0
    ? sources.flatMap(({ nearestFarther }) => nearestFarther ?? []).sort(byDistance).slice(0, 1)
    : [];
  const shown = theaters.length > 0 ? theaters : farther;
  const missing = sources
    .filter(({ status }) => status === 'unavailable' || status === 'busy')
    .map(({ source }) => SHOWTIMES_SOURCE_NAMES[source]);
  const isBusy = sources.some(({ status }) => status === 'busy');
  // Without theaters, the message above already says it when no source answered.
  const showsMissing = missing.length > 0
    && (shown.length > 0 || sources.some(({ status }) => status === 'ok'));
  const credits = sources
    .filter((result) => result.theaters.length > 0
      || (farther.length > 0 && result.nearestFarther === farther[0]))
    .flatMap(({ source }) => SHOWTIMES_CREDITS[source] ?? []);
  const isProblem = search.status === 'failed' || sources.some(hasNoAnswer);
  const canRetry = search.status === 'failed' || missing.length > 0;

  return (
    <section
      id={id}
      aria-label={`Showtimes for ${movie.title}`}
      className="flex flex-col gap-4 border-t border-line pt-4"
    >
      {heading}
      <div className="flex flex-wrap items-end gap-3">
        {choice?.days ?? (
          <TextField
            label="Date"
            type="date"
            min={today}
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="w-40"
          />
        )}
        <Button variant="quiet" onClick={() => setIsEditingZip(true)}>
          Change ZIP ({zip})
        </Button>
      </div>

      {date ? (
        <p role="status" className={theaters.length > 0 ? 'sr-only' : isProblem ? 'font-medium text-ink' : undefined}>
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
                heading={isOnMoviePage || choice ? 'h3' : 'h4'}
                movieTitle={movie.title}
                renderShowing={choice && ((showing) => choice.showing(showing, {
                  date, source: sourceOf(theater), theater, zip,
                }))}
                theater={theater}
              />
            ))}
          </ul>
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

      {showsMissing ? (
        <p>{missing.join(' and ')} times aren’t available right now.{isBusy ? ` ${BUSY}` : ''}</p>
      ) : null}

      {sources.some(({ status }) => status === 'limit-reached') && !isOnlyLimited(sources) ? (
        <p>
          This week’s searches for theaters other than AMC are used up. They start again{' '}
          {describeReset(sources)}.
        </p>
      ) : null}

      {canRetry ? (
        <div>
          <Button
            onClick={() => {
              answersRef.current.delete(`${zip} ${date}`);
              setAttempt((current) => current + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}
    </section>
  );
}
