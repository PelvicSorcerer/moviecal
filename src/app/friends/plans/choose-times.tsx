'use client';

import { useId, useState } from 'react';

import { formatShowingTime } from '../../../lib/showtimes/shared';
import { Alert, Button, TextField } from '../../ui';
import { ShowtimesPanel } from '../../watchlist/showtimes-panel';
import { useLocalToday } from '../../watchlist/use-local-today';
import { Disclosure } from '../circle/disclosure';
import {
  dayOf, describeNoShowtimes, hasStarted, isOffered, keyOf, listDays, readTypedTime, suggestTime,
  type Draft, type DraftTime, type PlannableMovie,
} from './plan-draft';
import { showClock, showDay, showHour, showPlace } from './plan-words';

function Days({ chosen, day, days, onChange }: {
  chosen: DraftTime[];
  day: string;
  days: string[];
  onChange: (day: string) => void;
}) {
  return (
    // Room for the outline of a focused day, which scrolling would cut off.
    <div role="group" aria-label="Day" className="-m-1 flex w-[calc(100%+0.5rem)] gap-2 overflow-x-auto p-1 pb-2">
      {days.map((each) => {
        const count = chosen.filter((time) => dayOf(time) === each).length;
        const midnight = `${each}T00:00`;

        return (
          <Button
            key={each}
            aria-label={`${showDay({ startsAt: midnight })}${
              count > 0 ? `, ${count} ${count === 1 ? 'time' : 'times'} chosen` : ''}`}
            aria-pressed={each === day}
            className="w-16 shrink-0 flex-col !gap-0"
            variant={each === day ? 'primary' : 'secondary'}
            onClick={() => onChange(each)}
          >
            <span className="text-xs">{showClock(midnight, { weekday: 'short' })}</span>
            <span className="text-base font-semibold">{showClock(midnight, { day: 'numeric' })}</span>
            <span className="text-xs">{count > 0 ? `✓ ${count}` : showClock(midnight, { month: 'short' })}</span>
          </Button>
        );
      })}
    </div>
  );
}

/** A time that isn't in the showtimes. */
function TypeTime({ day, onAdd, onClose }: {
  day: string;
  /** Returns why the time can't be added, or null. */
  onAdd: (time: DraftTime) => string | null;
  onClose: () => void;
}) {
  const [typed, setTyped] = useState(() => ({ ...suggestTime(day), theater: '' }));
  const [problem, setProblem] = useState<string | null>(null);
  const field = (name: keyof typeof typed) => ({
    name,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      setTyped({ ...typed, [name]: event.target.value });
      setProblem(null);
    },
    value: typed[name],
  });

  return (
    <form
      noValidate
      className="flex flex-col gap-4 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        const time = readTypedTime(typed);
        const reason = typeof time === 'string' ? time : onAdd(time);
        setProblem(reason);
        if (!reason) onClose();
      }}
    >
      <div className="flex flex-wrap gap-4">
        <TextField label="Date" type="date" className="w-40" {...field('date')} />
        <TextField label="Time" type="time" className="w-36" {...field('hour')} />
      </div>
      <TextField
        autoFocus
        label="Theater"
        autoComplete="off"
        hint="Your friends see this as you type it. Use the theater’s own time."
        {...field('theater')}
      />
      {problem ? <p role="alert" className="text-sm font-medium text-danger">{problem}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit">Add this time</Button>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

/** Choosing times to ask about, from showtimes or typed in. Showtimes are looked up once this is on screen. */
export function ChooseTimes({ chosenTitle, draft, isBusy, movie, showtimesEnabled }: {
  chosenTitle: string;
  draft: Draft;
  isBusy: boolean;
  movie: PlannableMovie;
  showtimesEnabled: boolean;
}) {
  const { add, chosen, offered, problem, remove, setProblem } = draft;
  const panelId = useId();
  const today = useLocalToday();
  const days = listDays(movie, today);
  const [chosenDay, setChosenDay] = useState(days[0]);
  const day = days.includes(chosenDay) ? chosenDay : days[0];
  const noShowtimes = describeNoShowtimes(movie, today, showtimesEnabled);

  return (
    <div className="flex flex-col gap-4 text-sm text-muted">
      {noShowtimes ? <p>{noShowtimes}</p> : (
        <ShowtimesPanel
          id={panelId}
          movie={movie}
          today={today}
          choice={{
            date: day,
            days: <Days chosen={chosen} day={day} days={days} onChange={setChosenDay} />,
            showing: (showing, { date, describedBy, source, theater, zip }) => {
              const time: DraftTime = {
                city: theater.city,
                format: showing.format,
                showing: { date, id: showing.id, source, zip },
                startsAt: showing.startsAt,
                theaterName: theater.name,
              };
              const isChosen = chosen.some((each) => keyOf(each) === keyOf(time));
              const reason = isOffered(offered, time) ? 'In the plan'
                : showing.soldOut ? 'Sold out' : hasStarted(showing) ? 'Started' : null;

              return (
                <Button
                  aria-describedby={describedBy}
                  aria-pressed={isChosen}
                  disabled={isBusy || (reason !== null && !isChosen)}
                  variant={isChosen ? 'primary' : 'secondary'}
                  onClick={() => (isChosen ? remove(time) : setProblem(add(time)))}
                >
                  {isChosen ? <span aria-hidden="true">✓</span> : null}
                  {[formatShowingTime(showing.startsAt, date), reason].filter(Boolean).join(' · ')}{' '}
                  <span className="sr-only">at {showPlace(time)}</span>
                </Button>
              );
            },
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4">
        {noShowtimes ? null : <p>Is a time missing, or are there no showtimes?</p>}
        <Disclosure label="Type in a time" variant="secondary">
          {(close) => <TypeTime day={day} onAdd={add} onClose={close} />}
        </Disclosure>
      </div>

      {chosen.length > 0 ? (
        <section className="border-t border-line pt-4">
          <h3 className="font-semibold text-ink">{chosenTitle}</h3>
          <ul className="mt-1 divide-y divide-line">
            {chosen.map((time) => {
              const when = `${showClock(time.startsAt, { day: 'numeric', month: 'short', weekday: 'short' })}, ${showHour(time)}`;

              return (
                <li key={keyOf(time)} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="block font-medium text-ink">{when}</span>
                    {showPlace(time)}
                  </span>
                  <Button
                    variant="quiet"
                    aria-label={`Remove ${when}, ${showPlace(time)}`}
                    disabled={isBusy}
                    onClick={() => remove(time)}
                  >
                    Remove
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {problem ? <Alert tone="error">{problem}</Alert> : null}
    </div>
  );
}
