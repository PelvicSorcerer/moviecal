import { useEffect, useRef, useState, type ReactNode } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { ChangeableOrder, ItemInList, WatchlistKind } from '../../lib/watchlist';
import {
  changeForDrop,
  changeForStep,
  type OrderChange,
  type OrderRows,
  type OrderStep,
} from '../../lib/watchlist/arrange';
import { Button } from '../ui';
import { cx } from '../ui/cx';
import { useRowDrag } from './use-row-drag';

const ORDER_TEXT = {
  list: {
    audience: 'Everyone on the list sees this order.',
    clear: 'Clear list order',
    clearQuestion: 'Clear the list order for everyone? Orders people made for themselves stay.',
    title: 'Change list order',
  },
  own: {
    audience: 'Only you see this order. It counts toward everyone’s order.',
    clear: 'Clear my order',
    clearQuestion: 'Clear my order? This clears only the order you made for yourself.',
    title: 'Change my order',
  },
};

const TITLE_ROW = 'not-placed-title';

const ARROWS: Record<OrderStep, string> = {
  down: 'M10 4v12m-5-5 5 5 5-5',
  top: 'M4 3h12M10 17V7m-5 5 5-5 5 5',
  up: 'M10 16V4M5 9l5-5 5 5',
};

function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
    >
      <path d={path} />
    </svg>
  );
}

function MovieRow({
  handle,
  item,
  onChange,
  rows,
}: {
  handle: ReactNode;
  item: ItemInList;
  onChange(change: OrderChange): void;
  rows: OrderRows;
}) {
  const { title } = item.movie;
  const isLastPlaced = rows.placed[rows.placed.length - 1]?.id === item.id;
  const labels: Record<OrderStep, string> = {
    down: isLastPlaced ? `Move ${title} to Not placed yet` : `Move ${title} down`,
    top: `Move ${title} to the top`,
    up: `Move ${title} up`,
  };

  return (
    <>
      {handle}
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="text-sm text-muted">{formatReleaseDate(item.movie.releaseDate)}</p>
      </div>
      <div className="flex shrink-0 justify-end gap-1.5 max-[359px]:w-full">
        {(['top', 'up', 'down'] as const).map((step) => {
          const change = changeForStep(rows, item.id, step);

          return (
            <Button
              key={step}
              className="w-11 px-0!"
              aria-label={labels[step]}
              // Not `disabled`, which would drop the focus of someone moving a
              // movie to the end with the keyboard.
              aria-disabled={change ? undefined : true}
              onClick={() => {
                if (change) onChange(change);
              }}
            >
              <Icon path={ARROWS[step]} />
            </Button>
          );
        })}
      </div>
    </>
  );
}

/**
 * Puts a list in order, for everyone or for one person, by dragging or with buttons. The movies nobody has placed
 * wait at the end, and moving one up places it.
 */
export function ArrangeList({
  isArranged,
  isSaving,
  kind,
  onChange,
  onDone,
  onHelp,
  onPlaceAll,
  order,
  rows,
}: {
  /** False while no movie on the list has a place, also none that is hidden here. */
  isArranged: boolean;
  isSaving: boolean;
  kind: WatchlistKind;
  onChange(change: OrderChange): void;
  onDone(): void;
  onHelp(): void;
  onPlaceAll(): void;
  order: ChangeableOrder;
  rows: OrderRows;
}) {
  const [isConfirmingClear, setIsConfirmingClear] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { placed, waiting } = rows;
  // One list holds both groups, so that a row can be dragged from one to the other.
  const allRows: Array<ItemInList | typeof TITLE_ROW> = [
    ...placed,
    ...(waiting.length > 0 ? [TITLE_ROW] as const : []),
    ...waiting,
  ];
  const { draggedIndex, handleProps, listRef, rowStyle } = useRowDrag({
    onDrop(source, destination) {
      const row = allRows[source];
      const change = row === TITLE_ROW ? null : changeForDrop(rows, row.id, destination);

      if (change) onChange(change);
    },
    rowKey: allRows.map((row) => (row === TITLE_ROW ? row : row.id)).join(' '),
  });
  // A shared list can have more than one, so there the title says which this is.
  const text = kind === 'personal' ? {
    clear: 'Clear custom order',
    clearQuestion: 'Clear your custom order? The list goes back to soonest first.',
    title: 'Change order',
  } : ORDER_TEXT[order];

  // What opened this is gone, so the focus comes here.
  useEffect(() => headingRef.current?.focus({ preventScroll: true }), []);

  return (
    <div className="border-t border-line">
      <div className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-line bg-surface px-4 py-3 sm:px-6">
        <h3 ref={headingRef} tabIndex={-1} className="font-semibold text-ink">{text.title}</h3>
        <div className="flex items-center gap-3">
          {isSaving ? <span className="text-sm text-muted">Saving…</span> : null}
          <Button variant="primary" onClick={onDone}>Done</Button>
        </div>
      </div>
      {'audience' in text ? (
        <p className="px-4 pt-3 text-sm text-muted sm:px-6">{text.audience}</p>
      ) : null}

      <ul ref={listRef} aria-label="Movies in order" className="px-4 sm:px-6">
        {allRows.map((row, index) => {
          const isDragged = index === draggedIndex;

          return (
            <li
              key={row === TITLE_ROW ? row : row.id}
              style={rowStyle(index)}
              className={cx(
                'flex items-center gap-3 border-b border-line bg-surface py-2',
                row === TITLE_ROW ? 'flex-col items-stretch! pt-4' : 'max-[359px]:flex-wrap',
                isDragged && 'relative z-10 shadow-md',
                draggedIndex !== null && !isDragged
                  && 'transition-transform duration-150 motion-reduce:transition-none',
              )}
            >
              {row === TITLE_ROW ? (
                <>
                  {placed.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 pb-2 text-center">
                      <p className="text-sm text-muted">
                        Drag a movie up here, or press its up arrow, to place it.
                      </p>
                      {isArranged ? null : (
                        <Button onClick={onPlaceAll}>Start with all, soonest first</Button>
                      )}
                      <Button variant="quiet" onClick={onHelp}>Help me order</Button>
                    </div>
                  ) : null}
                  <h4 className="text-sm font-semibold text-muted">Not placed yet</h4>
                </>
              ) : (
                <MovieRow
                  handle={(
                    <span
                      {...handleProps(index)}
                      data-testid="drag-handle"
                      className={cx(
                        '-ml-2 flex h-11 w-10 shrink-0 touch-none items-center justify-center text-muted select-none [-webkit-touch-callout:none]',
                        isDragged ? 'cursor-grabbing' : 'cursor-grab',
                      )}
                    >
                      <Icon path="M3 5h14M3 10h14M3 15h14" />
                    </span>
                  )}
                  item={row}
                  onChange={onChange}
                  rows={rows}
                />
              )}
            </li>
          );
        })}
      </ul>

      {isArranged ? (
        <div className="p-4 sm:px-6">
          {isConfirmingClear ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-ink">
                {`${text.clearQuestion} No movie is removed. This cannot be undone.`}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" onClick={() => onChange({ kind: 'clear' })}>
                  {text.clear}
                </Button>
                <Button autoFocus onClick={() => setIsConfirmingClear(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <Button variant="quiet" className="-ml-4" onClick={() => setIsConfirmingClear(true)}>
              {text.clear}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  );
}
