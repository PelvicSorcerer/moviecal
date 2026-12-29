'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { RateLimitedError, readRequestError, TOO_MANY_LOOKUPS } from '../../../lib/api/rate-limit';
import { formatReleaseDate } from '../../../lib/format-release-date';
import type { NormalizedMovieSummary } from '../../../lib/tmdb/client';
import type { ChangeableOrder, WatchlistSummary } from '../../../lib/watchlist';
import {
  MAX_IMPORT_LINES,
  MAX_IMPORT_TITLE_LENGTH,
  parseImportList,
  type ImportMatch,
  type ImportQuery,
} from '../../../lib/watchlist/import';
import { findPlacingOrder } from '../../../lib/watchlist/list-order';
import { readListToPlaceIn } from '../../search/use-placing-offer';
import { Alert, Button, ButtonLink, Card, MovieCard, Select } from '../../ui';
import { MoviePicker } from './movie-picker';

const PARALLEL_MATCHES = 4;

export interface ImportRow extends ImportQuery {
  id: number;
  status: 'matching' | 'ready' | 'failed' | 'limited';
  /** The film that will be saved for this line. */
  movie: NormalizedMovieSummary | null;
  suggestions: NormalizedMovieSummary[];
  isChanging: boolean;
  saveFailed: boolean;
}

/** Run `task` over `items`, at most `limit` at a time. */
async function inParallel<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
  const queue = [...items];

  await Promise.all(Array.from({ length: limit }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await task(item);
    }
  }));
}

const count = (total: number, noun: string) => `${total} ${noun}${total === 1 ? '' : 's'}`;

export function ImportClient({
  arrangedWatchlistIds = [],
  watchlists,
  initialWatchlistId,
}: {
  /** The lists that have an order of their own. */
  arrangedWatchlistIds?: string[];
  /** Lists the person can add to. */
  watchlists: WatchlistSummary[];
  initialWatchlistId: string | null;
}) {
  const [text, setText] = useState('');
  const [watchlistId, setWatchlistId] = useState(() => (
    (watchlists.find((list) => list.id === initialWatchlistId)
      ?? watchlists.find((list) => list.kind === 'personal')
      ?? watchlists[0])?.id ?? ''
  ));
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [inputError, setInputError] = useState('');
  /** How many movies the current save has worked through, or null when not saving. */
  const [savingDone, setSavingDone] = useState<number | null>(null);
  const isSaving = savingDone !== null;
  const [saved, setSaved] = useState<{
    added: number;
    existing: number;
    /** Whether some weren't saved because of too many lookups. */
    isLimited: boolean;
    listId: string;
    /** The order the new movies wait below, if the person can place them in one. */
    order: ChangeableOrder | null;
  } | null>(null);
  const router = useRouter();
  const run = useRef(0);
  const checkList = useRef<HTMLUListElement>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);
  const listName = watchlists.find((list) => list.id === watchlistId)?.name ?? '';

  function update(id: number, changes: Partial<ImportRow>) {
    setRows((current) => current && current.map((row) => (
      row.id === id ? { ...row, ...changes } : row
    )));
  }

  /** Take a line out of the "Check these" list, moving keyboard focus to the next one. */
  function settle(row: ImportRow, movie: NormalizedMovieSummary | null) {
    const headings = [...(checkList.current?.querySelectorAll('h3') ?? [])];
    const index = headings.findIndex((heading) => heading.id === `import-line-${row.id}`);
    const next = headings[index + 1] ?? headings[index - 1] ?? statusLine.current;

    if (movie) {
      update(row.id, { movie, status: 'ready' });
    } else {
      remove(row.id);
    }

    next?.focus({ preventScroll: true });
  }

  function remove(id: number) {
    setRows((current) => current && current.filter((row) => row.id !== id));
  }

  async function matchRows(targets: ImportRow[]) {
    const currentRun = run.current;

    await inParallel(targets, PARALLEL_MATCHES, async (row) => {
      if (run.current !== currentRun) return;

      let changes: Partial<ImportRow>;

      try {
        const params = new URLSearchParams({ title: row.title.slice(0, MAX_IMPORT_TITLE_LENGTH) });
        if (row.year !== null) params.set('year', String(row.year));
        const response = await fetch(`/api/watchlist/import/match?${params}`, { cache: 'no-store' });

        if (!response.ok) throw await readRequestError(response);

        const match = (await response.json()) as ImportMatch;
        changes = {
          status: 'ready',
          suggestions: match.candidates,
          movie: match.candidates.find((movie) => movie.tmdbId === match.confidentId) ?? null,
        };
      } catch (error) {
        changes = { status: error instanceof RateLimitedError ? 'limited' : 'failed' };
      }

      if (run.current === currentRun) update(row.id, changes);
    });
  }

  function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Read the field itself: a paste made before the page was ready is not in state yet.
    const pasted = String(new FormData(event.currentTarget).get('titles') ?? '');
    const queries = parseImportList(pasted);

    if (queries.length === 0) {
      setInputError('Paste at least one movie title.');
      return;
    }

    if (queries.length > MAX_IMPORT_LINES) {
      setInputError(`That is ${queries.length} titles. Paste up to ${MAX_IMPORT_LINES} at a time.`);
      return;
    }

    const nextRows: ImportRow[] = queries.map((query, id) => ({
      ...query,
      id,
      status: 'matching',
      movie: null,
      suggestions: [],
      isChanging: false,
      saveFailed: false,
    }));
    run.current += 1;
    setText(pasted);
    setInputError('');
    setSaved(null);
    setRows(nextRows);
    void matchRows(nextRows);
  }

  function startOver() {
    run.current += 1;
    if (rows?.length === 0) setText('');
    setRows(null);
    setSaved(null);
  }

  async function save() {
    const tmdbIds = [...new Set((rows ?? []).flatMap((row) => row.movie?.tmdbId ?? []))];
    const done = new Set<number>();
    let added = 0;
    let isLimited = false;

    setSavingDone(0);
    setSaved(null);
    setRows((current) => current && current.map((row) => ({ ...row, isChanging: false })));

    // One at a time, so the saved list reads in the pasted order. An arranged list
    // shows new movies oldest first, so the first line goes first. Others can show
    // the newest on top, so the last line does.
    const inSavingOrder = arrangedWatchlistIds.includes(watchlistId)
      ? tmdbIds
      : [...tmdbIds].reverse();

    for (const tmdbId of inSavingOrder) {
      try {
        const response = await fetch('/api/watchlist', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ tmdb_id: tmdbId, watchlist_id: watchlistId }),
        });

        if (response.ok) {
          const payload = (await response.json()) as { created?: boolean };
          done.add(tmdbId);
          if (payload.created) added += 1;
        } else if (await readRequestError(response) instanceof RateLimitedError) {
          isLimited = true;
        }
      } catch {
        // Left in the review list below, so it can be saved again.
      }

      setSavingDone((current) => (current ?? 0) + 1);
    }

    const list = added > 0 ? await readListToPlaceIn(watchlistId) : null;
    const order = list && findPlacingOrder(list);

    // Saved lines leave the page. Unsettled and failed ones stay to be finished.
    setRows((current) => current && current.flatMap((row) => {
      if (!row.movie || !tmdbIds.includes(row.movie.tmdbId)) return [row];
      return done.has(row.movie.tmdbId) ? [] : [{ ...row, saveFailed: true }];
    }));
    setSaved({ added, existing: done.size - added, isLimited, listId: watchlistId, order });
    setSavingDone(null);
    // Otherwise Back and Forward show the pages as they were before.
    if (done.size > 0) router.refresh();
    statusLine.current?.focus({ preventScroll: true });
  }

  if (watchlists.length === 0) {
    return (
      <Alert role="note">
        You can only view the watchlists shared with you, so you cannot import movies into them.
      </Alert>
    );
  }

  const listSelect = (
    <Select
      label="Save to"
      value={watchlistId}
      disabled={isSaving}
      onChange={(event) => setWatchlistId(event.target.value)}
      className="w-full sm:w-72"
    >
      {watchlists.map((list) => (
        <option key={list.id} value={list.id}>{list.name}</option>
      ))}
    </Select>
  );

  if (rows === null) {
    return (
      <Card as="section" title="Your list">
        <form className="flex flex-col gap-4" onSubmit={start}>
          {listSelect}
          <div>
            <label htmlFor="import-titles" className="mb-1 block text-sm font-medium text-ink">
              Movie titles
            </label>
            <textarea
              id="import-titles"
              name="titles"
              rows={10}
              defaultValue={text}
              aria-describedby="import-hint"
              aria-invalid={inputError ? true : undefined}
              placeholder={'Heat (1995)\nArrival\nThe Grand Budapest Hotel'}
              className="w-full rounded-lg border border-line-strong bg-surface p-3 text-base text-ink sm:text-sm"
            />
            <p id="import-hint" className="mt-1 text-sm text-muted">
              One title per line. Adding the year helps tell remakes apart.
            </p>
          </div>
          {inputError ? <Alert tone="error">{inputError}</Alert> : null}
          <Button type="submit" variant="primary" className="sm:self-start">Find matches</Button>
        </form>
      </Card>
    );
  }

  const matching = rows.filter((row) => row.status === 'matching').length;
  const needsPick = rows.filter((row) => row.status !== 'matching' && !row.movie);
  const matched = rows.filter((row) => row.movie);
  const failed = rows.filter((row) => (row.status === 'failed' || row.status === 'limited') && !row.movie);
  const movieTotal = new Set(matched.map((row) => row.movie!.tmdbId)).size;
  let statusText = '';

  if (savingDone !== null) {
    statusText = `Saving ${savingDone} of ${count(movieTotal, 'movie')} to ${listName}…`;
  } else if (matching > 0) {
    statusText = `Matching ${rows.length - matching} of ${count(rows.length, 'title')}…`;
  } else if (rows.length > 0) {
    statusText = needsPick.length > 0
      ? `${needsPick.length} still to check. Only matched movies are saved.`
      : `Ready to save to ${listName}.`;
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {rows.length > 0 ? listSelect : null}
        <Button disabled={isSaving} onClick={startOver}>
          {rows.length > 0 ? 'Start over' : 'Import another list'}
        </Button>
      </div>

      {saved ? (
        <Alert
          tone={rows.some((row) => row.saveFailed) ? 'error' : 'success'}
          action={(
            <>
              <ButtonLink href={`/watchlist/${saved.listId}`}>View list</ButtonLink>
              {saved.order ? (
                <ButtonLink href={`/watchlist/${saved.listId}?help=${saved.order}`}>Help me order</ButtonLink>
              ) : null}
            </>
          )}
        >
          Added {count(saved.added, 'movie')}.
          {saved.existing > 0 ? ` ${saved.existing} already on the list.` : ''}
          {!saved.order ? '' : saved.added === 1
            ? ' It’s at the bottom until you place it.' : ' They’re at the bottom until you place them.'}
          {rows.some((row) => row.saveFailed)
            ? ` Some could not be saved. ${saved.isLimited ? TOO_MANY_LOOKUPS : 'Try saving again.'}`
            : ''}
        </Alert>
      ) : null}

      {needsPick.length > 0 ? (
        <Card
          as="section"
          flush
          title={`Check these (${needsPick.length})`}
          description="We are not sure about these. Choose the right movie, or they will not be saved."
          actions={failed.length > 0 ? (
            <Button
              onClick={() => {
                failed.forEach((row) => update(row.id, { status: 'matching' }));
                void matchRows(failed);
              }}
            >
              Retry failed searches
            </Button>
          ) : undefined}
        >
          <ul ref={checkList} className="divide-y divide-line border-t border-line px-4 sm:px-6">
            {needsPick.map((row) => (
              <li key={row.id} className="flex flex-col gap-3 py-4" aria-label={row.line}>
                <div className="flex items-center justify-between gap-2">
                  <h3
                    id={`import-line-${row.id}`}
                    tabIndex={-1}
                    className="min-w-0 text-base font-semibold text-ink [overflow-wrap:anywhere]"
                  >
                    {row.line}
                  </h3>
                  <Button
                    variant="quiet"
                    aria-label={`Remove ${row.line}`}
                    onClick={() => settle(row, null)}
                  >
                    Remove
                  </Button>
                </div>
                {row.status === 'failed' ? (
                  <p className="text-sm text-danger">The search for this line failed.</p>
                ) : null}
                {row.status === 'limited' ? (
                  <p className="text-sm text-danger">{TOO_MANY_LOOKUPS}</p>
                ) : null}
                <MoviePicker
                  initialQuery={row.title}
                  suggestions={row.suggestions}
                  onPick={(movie) => settle(row, movie)}
                />
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {matched.length > 0 ? (
        <Card as="section" flush title={`Matched (${matched.length})`}>
          <ul className="divide-y divide-line border-t border-line px-4 sm:px-6">
            {matched.map((row) => (
              <MovieCard
                key={row.id}
                as="li"
                variant="row"
                title={row.movie!.title}
                posterPath={row.movie!.posterPath}
                releaseDate={formatReleaseDate(row.movie!.releaseDate)}
                actions={(
                  <>
                    <Button
                      fullWidth
                      disabled={isSaving}
                      aria-expanded={row.isChanging}
                      aria-label={`${row.isChanging ? 'Keep this one:' : 'Change'} ${row.movie!.title}`}
                      onClick={() => update(row.id, { isChanging: !row.isChanging })}
                    >
                      {row.isChanging ? 'Keep this one' : 'Change'}
                    </Button>
                    <Button
                      variant="quiet"
                      fullWidth
                      disabled={isSaving}
                      aria-label={`Remove ${row.movie!.title}`}
                      onClick={() => remove(row.id)}
                    >
                      Remove
                    </Button>
                  </>
                )}
              >
                <p className="[overflow-wrap:anywhere]">From your list: {row.line}</p>
                {row.saveFailed ? <p className="font-medium text-danger">Not saved yet.</p> : null}
                {row.isChanging ? (
                  <div className="mt-3">
                    <MoviePicker
                      initialQuery={row.title}
                      suggestions={row.suggestions.filter((m) => m.tmdbId !== row.movie!.tmdbId)}
                      onPick={(movie) => update(row.id, {
                        movie, isChanging: false, saveFailed: false,
                      })}
                    />
                  </div>
                ) : null}
              </MovieCard>
            ))}
          </ul>
        </Card>
      ) : null}

      <div
        className={rows.length > 0
          ? 'sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-line bg-page py-3'
          : undefined}
      >
        <p ref={statusLine} tabIndex={-1} role="status" className="text-sm text-muted">
          {statusText}
        </p>
        {rows.length > 0 ? (
          <Button
            variant="primary"
            disabled={isSaving || matching > 0 || movieTotal === 0}
            onClick={() => void save()}
          >
            {isSaving ? 'Saving…' : `Save ${count(movieTotal, 'movie')}`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
