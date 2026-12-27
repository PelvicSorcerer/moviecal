const DAY_MS = 24 * 60 * 60 * 1000;

/** What the clocks of a time zone show at a moment, as if that were UTC. */
function readClock(moment: number, timeZone: string): number {
  const clock = new Date(moment).toLocaleString('sv-SE', { timeZone });

  return Date.parse(`${clock.replace(' ', 'T')}Z`);
}

/**
 * The moment when a zone's clocks show a time, given as YYYY-MM-DDTHH:mm. When
 * clocks go back and show it twice, the first. When they go forward past it, as
 * much after the change as it would have been: 02:30 becomes 03:30.
 */
export function zonedTimeToDate(localTime: string, timeZone: string): Date {
  const local = Date.parse(`${localTime}:00.000Z`);

  try {
    // A day either side is before and after any change of the clocks that day.
    const [before, after] = [local - DAY_MS, local + DAY_MS].map((moment) =>
      local - (readClock(moment, timeZone) - moment));

    return new Date(
      readClock(before, timeZone) !== local && readClock(after, timeZone) === local
        ? after : before,
    );
  } catch {
    // Postgres knows a few names that this runtime doesn't. As in localNow().
    return new Date(local);
  }
}
