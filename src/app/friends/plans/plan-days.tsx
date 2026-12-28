import type { ReactNode } from 'react';

import type { PlanView } from '../../../lib/friends/plan-types';
import { describeMarks, showDay, showHour, showPlace, type PlanTime } from './plan-words';

/** Times under their days, each with its theater, who marked it, and a box to press. */
export function PlanDays({ plan, times, control }: {
  control?: (time: PlanTime) => ReactNode;
  plan: PlanView;
  times: PlanTime[];
}) {
  const days = [...new Set(times.map(({ startsAt }) => startsAt.slice(0, 10)))]
    .map((day) => times.filter(({ startsAt }) => startsAt.startsWith(day)));

  return (
    <div className="flex flex-col gap-4">
      {days.map((day) => (
        <div key={day[0].startsAt.slice(0, 10)}>
          <h3 className="text-sm font-semibold text-ink">{showDay(day[0])}</h3>
          <ul className="mt-1 divide-y divide-line">
            {day.map((time) => {
              const marks = describeMarks(plan, time);
              const Row = control ? 'label' : 'div';

              return (
                <li key={time.id}>
                  <Row
                    className={`-mx-2 flex min-h-11 items-start gap-3 rounded-lg px-2 py-3 ${
                      control ? 'cursor-pointer hover:bg-subtle' : ''}`}
                  >
                    {control?.(time)}
                    <span className="flex min-w-0 flex-col text-sm text-muted [overflow-wrap:anywhere]">
                      <span className="text-base font-semibold text-ink">
                        {showHour(time)}{time.isPast ? ' · Started' : ''}
                      </span>
                      <span>{showPlace(time)}</span>
                      <span className={marks ? 'font-medium text-ink' : undefined}>
                        {marks ? `Marked by ${marks.replace(/^You\b/, 'you')}` : 'Nobody has marked it'}
                      </span>
                    </span>
                  </Row>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
