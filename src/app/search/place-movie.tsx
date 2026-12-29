'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';

import { applyOrderChange } from '../../lib/watchlist/arrange';
import { Button, TextLink } from '../ui';
import { Question, StepHeading } from '../watchlist/help-me-order';
import { useHelpMeOrder } from '../watchlist/use-help-me-order';
import { saveOrderChange } from '../watchlist/use-list-order';
import { readListToPlaceIn, type PlacingOffer } from './use-placing-offer';

/** Says which order changes where there can be more than one. */
function explain({ list, order }: PlacingOffer): string {
  if (list.watchlist.kind !== 'shared') return 'It’s last for now. A few quick questions can place it.';

  return order === 'own'
    ? 'It’s last for now. You can place it in your own order, which only you see.'
    : 'It’s last for now. You can place it in the list order, which is the same for everyone.';
}

function Message({ children, title }: { children: ReactNode; title: string }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <StepHeading className="text-base! [overflow-wrap:anywhere]">{title}</StepHeading>
      {children}
    </div>
  );
}

/** Up to three questions, and then where the movie went. */
function PlacingSteps({ offer, onClose }: { offer: PlacingOffer; onClose(): void }) {
  const { item, list: { watchlist }, order } = offer;
  const router = useRouter();
  const [items, setItems] = useState(offer.list.items);
  const helper = useHelpMeOrder({
    editor: {
      async readLatest() {
        const list = await readListToPlaceIn(watchlist.id);
        if (list) setItems(list.items);

        return list && list.items;
      },
      async saveAndWait(change) {
        const result = await saveOrderChange({ change, order }, watchlist.id);

        if (result === 'saved') {
          setItems((current) => applyOrderChange(current, change, order));
          // Otherwise Back and Forward show the list as it was before.
          router.refresh();
        }

        return result;
      },
    },
    // The ones the person has watched aren't among them.
    isToWatch: () => true,
    items,
    movieToPlace: item,
    onSkippedChange: () => {},
    order,
    skippedIds: [],
    today: '',
  });
  const { placedIds, rows: { placed }, step } = helper;
  const { title } = item.movie;

  switch (step.kind) {
    case 'asking':
    case 'working':
      return (
        <>
          <div className="flex items-center justify-between gap-4">
            <p className="font-semibold text-ink [overflow-wrap:anywhere]">{`Place ${title}`}</p>
            <Button onClick={onClose}>Cancel</Button>
          </div>
          <Question notice={helper.notice} onAnswer={helper.answer} onGoBack={helper.goBack} step={step} />
        </>
      );
    case 'not-saved':
      return (
        <Message title="We couldn’t save the place">
          <p>{`${title} is on the list, and stays last for now.`}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={helper.tryAgain}>Try again</Button>
            <Button variant="quiet" onClick={onClose}>Leave it last</Button>
          </div>
        </Message>
      );
    default: {
      const index = placed.findIndex(({ id }) => id === item.id);
      const isPlaced = step.kind === 'round-done' && placedIds.includes(item.id) && index !== -1;
      const outcome = isPlaced
        ? (index === 0 ? `${title} is now first` : `${title} is now after ${placed[index - 1].movie.title}`)
        : `We couldn’t place ${title}`;
      const reason = step.kind === 'read-only'
        ? 'You can’t change this order any more, so it stays last.'
        : `It’s no longer on ${watchlist.name}, or you’ve marked it as watched.`;

      return (
        <Message title={outcome}>
          {isPlaced ? null : <p>{reason}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button onClick={onClose}>Done</Button>
            <TextLink href={`/watchlist/${watchlist.id}`}>View list</TextLink>
          </div>
        </Message>
      );
    }
  }
}

/**
 * "Place it" or "Leave it last", inside the search result of a movie that was just added.
 * Ignoring it leaves the movie last.
 */
export function PlaceMovie({ offer, onClose }: { offer: PlacingOffer; onClose(): void }) {
  const [isPlacing, setIsPlacing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  function close() {
    // What was pressed goes away, so the focus goes to the movie's own link.
    ref.current?.closest('li')?.querySelector('a')?.focus({ preventScroll: true });
    onClose();
  }

  return (
    <div ref={ref} className="mt-3 border-t border-line pt-3">
      {isPlacing ? <PlacingSteps offer={offer} onClose={close} /> : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-semibold text-ink">{`Added to ${offer.list.watchlist.name}`}</p>
            <p>{explain(offer)}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button variant="primary" onClick={() => setIsPlacing(true)}>Place it</Button>
            <Button variant="quiet" onClick={close}>Leave it last</Button>
          </div>
        </div>
      )}
    </div>
  );
}
