import { useEffect, useId, useRef, useState } from 'react';

import { RateLimitedError, readRequestError } from '../../lib/api/rate-limit';
import type { MoviePageDetails } from '../../lib/tmdb/client';
import type { WatchlistMovie } from '../../lib/watchlist';
import { describeMovie, MovieCredits, MovieOverview } from '../movie-info';
import { Alert, Button, buttonClasses } from '../ui';

type Details =
  | { status: 'loading' }
  | { message: string; status: 'failed' }
  | { movie: MoviePageDetails; status: 'loaded' };

async function readDetails(tmdbId: number, signal: AbortSignal): Promise<Details> {
  try {
    const response = await fetch(`/api/movies/${tmdbId}`, { signal });
    if (!response.ok) throw await readRequestError(response);
    const { movie } = await response.json() as { movie: MoviePageDetails };

    return { movie, status: 'loaded' };
  } catch (error) {
    return {
      message: error instanceof RateLimitedError ? error.message : 'We couldn’t load the rest.',
      status: 'failed',
    };
  }
}

/** What the list knows shows at once. The rest follows. */
function AboutDialog({ movie, onClose }: { movie: WatchlistMovie; onClose(): void }) {
  const { tmdbId } = movie;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const [details, setDetails] = useState<Details>({ status: 'loading' });

  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    void readDetails(tmdbId, controller.signal).then((read) => {
      if (!controller.signal.aborted) setDetails(read);
    });

    return () => controller.abort();
  }, [attempt, tmdbId]);

  const loaded = details.status === 'loaded' ? details.movie : null;
  const overview = loaded?.overview ?? movie.overview;
  const facts = describeMovie(loaded ?? movie);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-0 text-left text-ink backdrop:bg-black/50"
      onClick={(event) => {
        // Beside the dialog. The second click of a double click on "About" can land there.
        if (event.target === event.currentTarget && event.detail < 2) ref.current?.close();
      }}
      onClose={onClose}
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-line bg-surface px-4 py-3 sm:px-6">
        <h2 id={titleId} className="min-w-0 self-center text-lg font-semibold [overflow-wrap:anywhere]">{movie.title}</h2>
        <Button className="shrink-0" onClick={() => ref.current?.close()}>Close</Button>
      </div>
      <div className="flex flex-col gap-5 p-4 sm:px-6">
        {facts ? <p className="text-sm text-muted">{facts}</p> : null}
        {/* The rest can still bring one, so "No overview yet" waits for it. */}
        {overview || details.status !== 'loading' ? <MovieOverview heading="h3" overview={overview} /> : null}
        {loaded ? <MovieCredits heading="h3" movie={loaded} /> : null}
        <p role="status" className="text-sm text-muted empty:hidden">
          {details.status === 'loading' ? 'Loading more…' : null}
        </p>
        {details.status === 'failed' ? (
          <div className="flex flex-col items-start gap-3">
            <Alert tone="error">{details.message}</Alert>
            <Button
              onClick={() => {
                setDetails({ status: 'loading' });
                setAttempt(attempt + 1);
              }}
            >
              Try again
            </Button>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}

/** Says what a movie is about, on top of a question about it, which stays as it is. */
export function AboutMovie({ isDisabled, movie }: {
  /** While the question is about to change. */
  isDisabled: boolean;
  movie: WatchlistMovie;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-disabled={isDisabled || undefined}
        aria-haspopup="dialog"
        className={buttonClasses({ fullWidth: true, variant: 'quiet' })}
        onClick={() => {
          if (!isDisabled) setIsOpen(true);
        }}
      >
        About{' '}<span className="sr-only">{movie.title}</span>
      </button>
      {isOpen ? (
        <AboutDialog
          movie={movie}
          onClose={() => {
            setIsOpen(false);
            // Safari doesn't focus a button that is clicked, so it wouldn't return there by itself.
            ref.current?.focus({ preventScroll: true });
          }}
        />
      ) : null}
    </>
  );
}
