'use client';

import { useEffect, useRef } from 'react';

import { BestSeatsProblem, TheaterSeats } from './theater-seats';
import { useBestSeats } from './use-best-seats';

/** Every theater with best seats, for the Account page. */
export function SavedSeats() {
  const bestSeats = useBestSeats();
  const { isLoaded, theaters } = bestSeats;
  const footerRef = useRef<HTMLParagraphElement>(null);
  const countRef = useRef(0);

  useEffect(() => {
    // A theater goes away with its last note, and what had the focus goes with it.
    if (theaters.length < countRef.current) footerRef.current?.focus();
    countRef.current = theaters.length;
  }, [theaters]);

  return (
    <div className="flex flex-col gap-4 text-sm text-ink">
      <BestSeatsProblem bestSeats={bestSeats} />
      {isLoaded || bestSeats.error ? null : <p role="status" className="text-muted">Loading your best seats…</p>}
      {theaters.map((theater) => (
        <section key={theater.id} className="border-b border-line pb-4">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{theater.name}</h3>
          <TheaterSeats bestSeats={bestSeats} theater={theater} />
        </section>
      ))}
      {isLoaded ? (
        <p ref={footerRef} tabIndex={-1} className="text-muted">
          {theaters.length === 0 ? 'No best seats saved yet. ' : ''}
          To add {theaters.length === 0 ? 'some' : 'another theater'}, open a movie’s showtimes and choose Best
          seats under that theater.
        </p>
      ) : null}
    </div>
  );
}
