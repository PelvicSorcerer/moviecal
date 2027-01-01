'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { RateLimitedError, readRequestError } from '../../lib/api/rate-limit';
import {
  describeReset,
  formatShowingTime,
  isZipCode,
  SHOWTIMES_BUSY,
  SHOWTIMES_CREDITS,
  SHOWTIMES_RADIUS_MILES,
  SHOWTIMES_SOURCE_NAMES,
  type Showing,
  type ShowtimesResponse,
  type ShowtimesSourceResult,
  type TheaterShowtimes,
} from '../../lib/showtimes/shared';
import { describeRows, findSeatNote, tidyAuditorium } from '../../lib/seat-notes';
import type { WatchlistItem } from '../../lib/watchlist';
import { BestSeatsButton, BestSeatsProblem } from '../best-seats/theater-seats';
import { useBestSeats, type BestSeats } from '../best-seats/use-best-seats';
import {
  findZipHere, loadHomeZip, readBrowserZip, saveBrowserZip, saveHomeZip, ZipMessageError,
} from '../home-zip-client';
import { Button, ButtonLink, buttonClasses, TextField, TextLink } from '../ui';

/** For choosing showings for a movie plan instead of buying tickets. */
export interface ShowingChoice {
  /** The day to search, and what to choose another with. */
  date: string;
  days: ReactNode;
  showing: (showing: Showing, at: {
    /** The day that was searched. A showing after midnight starts the day after. */
    date: string;
    /** The id of what stands under the time: its format, auditorium and the person's rows. */
    describedBy: string;
    source: ShowtimesSourceResult['source'];
    theater: TheaterShowtimes;
    zip: string;
  }) => ReactNode;
}

type Search =
  | { status: 'loading' }
  | { status: 'failed'; isLimited: boolean }
  | { status: 'done'; response: ShowtimesResponse };

/** The home ZIP code. "unknown" means that it couldn't be loaded. */
type Home = 'loading' | 'unknown' | { zip: string | null };

function LocationButton({ isLocating, onClick }: { isLocating: boolean; onClick(): void }) {
  return (
    <Button variant="quiet" onClick={onClick}>
      {isLocating ? 'Finding your location…' : 'Use my current location'}
    </Button>
  );
}

function ZipForm({ backTo, hint, initialZip, isLocating, onBack, onLocate, onSubmit, onType, problem }: {
  /** The ZIP code to go back to, if any. */
  backTo: string;
  hint: string;
  initialZip: string;
  isLocating: boolean;
  onBack(): void;
  onLocate(): void;
  onSubmit(zip: string): void;
  onType(): void;
  /** Why the location couldn't be used. */
  problem: string | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [zip, setZip] = useState(initialZip);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (problem) formRef.current?.querySelector('input')?.focus();
  }, [problem]);

  function submit(event: FormEvent) {
    event.preventDefault();

    if (isZipCode(zip.trim())) {
      onSubmit(zip.trim());
    } else {
      setError('Enter a five-digit ZIP code.');
    }
  }

  return (
    <form ref={formRef} className="flex flex-col gap-2" noValidate onSubmit={submit}>
      {problem ? <p role="alert" className="mb-2 font-medium text-ink">{problem}</p> : null}
      <div className="flex items-start gap-3">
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
            onType();
          }}
          onFocus={(event) => event.target.select()}
          error={error}
          hint={hint}
          className="w-40"
        />
        <Button type="submit" className="mt-[1.625rem] shrink-0">Find theaters</Button>
      </div>
      <div className="-ml-4 flex flex-wrap">
        <LocationButton isLocating={isLocating} onClick={onLocate} />
        {backTo ? <Button variant="quiet" onClick={onBack}>Back to {backTo}</Button> : null}
      </div>
    </form>
  );
}

export function Theater({ bestSeats, date, heading: Heading, movieTitle, renderShowing, theater }: {
  /** With these, each time has its auditorium and the person's rows there. */
  bestSeats?: BestSeats;
  date: string;
  heading: 'h3' | 'h4';
  movieTitle: string;
  renderShowing?: (showing: Showing, describedBy: string) => ReactNode;
  theater: TheaterShowtimes;
}) {
  const id = useId();
  const distance = theater.distanceMiles === null ? null : `${theater.distanceMiles.toFixed(1)} miles away`;

  return (
    <li>
      <Heading className="font-semibold text-ink">{theater.name}</Heading>
      <p>{[theater.city, distance].filter(Boolean).join(' · ')}</p>
      <ul className="mt-2 flex flex-wrap gap-x-2 gap-y-3">
        {theater.showings.map((showing, index) => {
          const describedBy = `${id}-${index}`;
          const auditorium = bestSeats ? tidyAuditorium(showing.auditorium ?? '') : '';
          const note = bestSeats && findSeatNote(bestSeats.theaters, theater.id, auditorium);

          return (
            <li key={showing.id} className="flex flex-col items-start gap-1">
              {renderShowing ? renderShowing(showing, describedBy) : showing.bookingUrl ? (
                <ButtonLink
                  href={showing.bookingUrl}
                  aria-describedby={describedBy}
                  prefetch={false}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {formatShowingTime(showing.startsAt, date)}{' '}
                  <span className="sr-only">({movieTitle} at {theater.name}, opens in a new tab)</span>
                </ButtonLink>
              ) : (
                <span className="inline-flex min-h-11 items-center rounded-lg bg-subtle px-4 text-sm text-muted">
                  {formatShowingTime(showing.startsAt, date)}{showing.soldOut ? ' · Sold out' : ''}
                </span>
              )}
              <span id={describedBy} className="flex max-w-48 flex-col gap-1 text-xs text-muted [overflow-wrap:anywhere] empty:hidden">
                {showing.format ? <span>{showing.format}</span> : null}
                {auditorium ? <span>Auditorium {auditorium}</span> : null}
                {note ? (
                  <span className="font-semibold text-ink">
                    <span className="sr-only">Your best seats: </span>{describeRows(note)}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {!renderShowing && theater.ticketsUrl && theater.showings.some(({ bookingUrl, soldOut }) => !bookingUrl && !soldOut) ? (
        <p className="mt-2">
          <TextLink href={theater.ticketsUrl} prefetch={false} target="_blank" rel="noopener noreferrer">
            Get tickets <span className="sr-only">at {theater.name} (opens in a new tab)</span>
          </TextLink>
        </p>
      ) : null}
      {bestSeats ? (
        <BestSeatsButton
          bestSeats={bestSeats}
          className="mt-1 -ml-4"
          playing={theater.showings.map(({ auditorium }) => auditorium)}
          theater={theater}
        />
      ) : null}
    </li>
  );
}

export const TIMES_CAN_CHANGE = 'Times can change. Check with the theater before you go.';

/** What the sources of the showings on screen ask for. */
export function ShowtimesCredits({ credits }: { credits: Array<{ name: string; url: string }> }) {
  return credits.map(({ name, url }) => (
    <p key={name}>
      Some showtimes by{' '}
      <TextLink href={url} prefetch={false} target="_blank" rel="noopener noreferrer">
        {name}<span className="sr-only"> (opens in a new tab)</span>
      </TextLink>
    </p>
  ));
}

function describeSearchesReset(sources: ShowtimesSourceResult[]): string {
  const resetsAt = sources.find(({ status }) => status === 'limit-reached')?.resetsAt;

  return resetsAt ? describeReset(resetsAt) : 'on Monday';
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
  if (search.status === 'failed') return search.isLimited ? SHOWTIMES_BUSY : 'We couldn’t get showtimes. Try again.';
  if (theaterCount > 0) return `Showtimes at ${theaterCount} ${theaterCount === 1 ? 'theater' : 'theaters'}.`;

  const { sources } = search.response;

  if (isOnlyLimited(sources)) {
    return 'All of this week’s showtimes searches are used up. '
      + `They start again ${describeSearchesReset(sources)}. Until then, check the theater’s own website.`;
  }

  // One that is busy could still know a ZIP code that another doesn't.
  if (
    sources.some(({ status }) => status === 'busy')
    && sources.every((source) => hasNoAnswer(source) || source.status === 'unknown-area')
  ) {
    return SHOWTIMES_BUSY;
  }

  if (sources.every(hasNoAnswer)) {
    return 'Showtimes aren’t available right now. Try again in a few minutes.';
  }

  if (sources.some(({ isUncertain }) => isUncertain)) {
    return `We couldn’t check every theater near ${zip}, so this movie may still be playing nearby. `
      + `Check the theater’s own website.${sources.some(({ nearestFarther }) => nearestFarther)
        ? ' This is the nearest theater we found with this movie.' : ''}`;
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
  const [home, setHome] = useState<Home>('loading');
  const homeZip = typeof home === 'object' ? home.zip : null;
  /** Searched here instead of the home ZIP code. Gone once the panel closes. */
  const [otherZip, setOtherZip] = useState('');
  const [browserZip] = useState(readBrowserZip);
  const zip = home === 'loading' ? '' : otherZip || homeZip || browserZip;
  const [isEditingZip, setIsEditingZip] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [locationProblem, setLocationProblem] = useState<string | null>(null);
  /** Changes when a location still being looked for is no longer wanted. */
  const locationRunRef = useRef(0);
  const [homeNotice, setHomeNotice] = useState('');
  const [isSavingHome, setIsSavingHome] = useState(false);
  const otherZipButtonRef = useRef<HTMLButtonElement>(null);
  const [focusRuns, setFocusRuns] = useState(0);
  const [ownDate, setDate] = useState(
    movie.releaseDate && movie.releaseDate > today ? movie.releaseDate : today,
  );
  const date = choice?.date ?? ownDate;
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState<Search>({ status: 'loading' });
  /** The days already looked up here, by ZIP code and date. */
  const answersRef = useRef(new Map<string, ShowtimesResponse>());
  const { tmdbId } = movie;
  const bestSeats = useBestSeats();

  useEffect(() => {
    let isCurrent = true;

    loadHomeZip().then(
      (saved) => isCurrent && setHome({ zip: saved }),
      () => isCurrent && setHome('unknown'),
    );

    return () => {
      isCurrent = false;
      locationRunRef.current += 1;
    };
  }, []);

  useEffect(() => {
    // What was tapped has gone away, so the keyboard would lose its place.
    if (focusRuns > 0) otherZipButtonRef.current?.focus();
  }, [focusRuns]);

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

  function stopLocating() {
    locationRunRef.current += 1;
    setIsLocating(false);
  }

  function showZip(nextZip: string) {
    stopLocating();
    // With a home ZIP code, the next visit starts from that one.
    if (!homeZip) saveBrowserZip(nextZip);
    setOtherZip(nextZip === homeZip ? '' : nextZip);
    setLocationProblem(null);
    setHomeNotice('');
    setIsEditingZip(false);
    setFocusRuns((runs) => runs + 1);
  }

  function editZip() {
    stopLocating();
    setLocationProblem(null);
    setHomeNotice('');
    setIsEditingZip(true);
  }

  async function searchNearMe() {
    stopLocating();
    const run = locationRunRef.current;
    setIsLocating(true);
    setLocationProblem(null);
    setHomeNotice('');

    try {
      const nearest = await findZipHere();
      if (run === locationRunRef.current) showZip(nearest);
    } catch (error) {
      if (run === locationRunRef.current) {
        setIsLocating(false);
        setLocationProblem((error as Error).message);
        setIsEditingZip(true);
      }
    }
  }

  async function saveAsHome() {
    if (isSavingHome) return;
    setIsSavingHome(true);
    setHomeNotice('');

    try {
      await saveHomeZip(zip);
      setHome({ zip });
      // Whatever was searched meanwhile stays on screen.
      setOtherZip((current) => (current === zip ? '' : current));
      setHomeNotice(`${zip} is your home ZIP. You can change it on the Account page.`);
      setFocusRuns((runs) => runs + 1);
    } catch (error) {
      setHomeNotice(error instanceof ZipMessageError
        ? error.message : 'We couldn’t save your home ZIP. Try again.');
    } finally {
      setIsSavingHome(false);
    }
  }

  const heading = isOnMoviePage
    ? <h2 className="mb-4 text-lg font-semibold text-ink">Showtimes</h2>
    : null;

  const locatingStatus = (
    <span role="status" className="sr-only">{isLocating ? 'Finding your location…' : ''}</span>
  );

  if (home === 'loading') {
    return (
      <section id={id} aria-label={`Showtimes for ${movie.title}`} className="border-t border-line pt-4">
        {heading}
        <p role="status">Looking for showtimes…</p>
      </section>
    );
  }

  if (!zip || isEditingZip) {
    const backTo = homeZip ?? zip;

    return (
      <section id={id} aria-label={`Showtimes for ${movie.title}`} className="border-t border-line pt-4">
        {heading}
        <ZipForm
          backTo={backTo}
          hint={homeZip ? `Your home ZIP stays ${homeZip}.` : 'Saved in this browser only.'}
          initialZip={zip}
          isLocating={isLocating}
          onBack={() => showZip(backTo)}
          onLocate={searchNearMe}
          onSubmit={showZip}
          onType={stopLocating}
          problem={locationProblem}
        />
        {locatingStatus}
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
  // Not one that no source knows, which is probably mistyped.
  const canSaveAsHome = typeof home === 'object' && !homeZip
    && sources.some(({ status }) => status !== 'unknown-area');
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
        <div className="flex flex-wrap max-sm:-ml-4">
          <button
            ref={otherZipButtonRef}
            type="button"
            className={buttonClasses({ variant: 'quiet' })}
            onClick={editZip}
          >
            Use another ZIP
          </button>
          <LocationButton isLocating={isLocating} onClick={searchNearMe} />
          {homeZip && otherZip ? (
            <Button variant="quiet" onClick={() => showZip(homeZip)}>Back to {homeZip}</Button>
          ) : null}
        </div>
        {locatingStatus}
      </div>

      <div className="flex flex-wrap items-center gap-x-1">
        <p>Near <span className="font-medium text-ink">{zip}</span>{zip === homeZip ? ', your home ZIP' : ''}</p>
        {canSaveAsHome ? (
          <Button variant="quiet" aria-disabled={isSavingHome} onClick={saveAsHome}>Save as home ZIP</Button>
        ) : null}
        <p role="status" className={homeNotice ? 'w-full' : 'sr-only'}>{homeNotice}</p>
      </div>

      {date ? (
        <p role="status" className={theaters.length > 0 ? 'sr-only' : isProblem ? 'font-medium text-ink' : undefined}>
          {describeSearch(search, zip, theaters.length)}
        </p>
      ) : null}

      {shown.length > 0 ? (
        <>
          <BestSeatsProblem bestSeats={bestSeats} />
          <ul className="flex flex-col gap-5">
            {shown.map((theater) => (
              <Theater
                key={theater.id}
                bestSeats={bestSeats}
                date={date}
                heading={isOnMoviePage || choice ? 'h3' : 'h4'}
                movieTitle={movie.title}
                renderShowing={choice && ((showing, describedBy) => choice.showing(showing, {
                  date, describedBy, source: sourceOf(theater), theater, zip,
                }))}
                theater={theater}
              />
            ))}
          </ul>
          {sources.some(({ isPartial }) => isPartial)
            ? <p>There are too many showings nearby to list them all, so some theaters are missing.</p>
            : null}
          <p>{TIMES_CAN_CHANGE}</p>
          <ShowtimesCredits credits={credits} />
        </>
      ) : null}

      {showsMissing ? (
        <p>{missing.join(' and ')} times aren’t available right now.{isBusy ? ` ${SHOWTIMES_BUSY}` : ''}</p>
      ) : null}

      {sources.some(({ status }) => status === 'limit-reached') && !isOnlyLimited(sources) ? (
        <p>
          This week’s searches for theaters other than AMC are used up. They start again{' '}
          {describeSearchesReset(sources)}.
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
