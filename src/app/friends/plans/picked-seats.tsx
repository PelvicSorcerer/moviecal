'use client';

import { describeRows, findSeatNote, findTheaterNamed, tidyAuditorium } from '../../../lib/seat-notes';
import { BestSeatsButton, BestSeatsProblem } from '../../best-seats/theater-seats';
import { useBestSeats } from '../../best-seats/use-best-seats';
import type { PlanTime } from './plan-words';

/** Where to sit at the picked time, by the person's own notes. Everything else in a plan is shared. */
export function PickedSeats({ time }: { time: PlanTime }) {
  const bestSeats = useBestSeats();
  // Plans from before auditoriums were kept have none.
  const auditorium = tidyAuditorium(time.auditorium ?? '');
  const theater = findTheaterNamed(bestSeats.theaters, time.theaterName);
  const note = theater && findSeatNote(bestSeats.theaters, theater.id, auditorium);

  return (
    <div className="text-sm text-muted [overflow-wrap:anywhere]">
      {auditorium ? <p>Auditorium {auditorium}</p> : null}
      {note ? (
        <p className="mt-2">
          <span className="font-semibold text-ink">Your best seats: {describeRows(note)}</span><br />
          Only you can see this.
        </p>
      ) : null}
      {!auditorium && theater ? (
        <BestSeatsButton bestSeats={bestSeats} className="-ml-4" theater={theater} />
      ) : null}
      <BestSeatsProblem bestSeats={bestSeats} />
    </div>
  );
}
