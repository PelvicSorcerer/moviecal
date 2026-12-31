/** The time on a clock in that zone, as YYYY-MM-DDTHH:mm. Throws for a zone that doesn't exist. */
function readClock(moment: number, timeZone: string): string {
  return new Date(moment).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T').slice(0, 16);
}

/**
 * The exact moment a theater's clock shows a time, in milliseconds. When the clocks go
 * back and it shows that time twice, the first one. Null when it never does, because the
 * clocks go forward, or for a zone that isn't known.
 */
export function findMoment(localTime: string, timeZone: string): number | null {
  const asUtc = Date.parse(`${localTime}:00.000Z`);
  const day = 24 * 60 * 60 * 1000;

  try {
    const moments = [asUtc - day, asUtc + day]
      // How far the zone is from UTC, before and after any change of the clocks.
      .map((nearby) => asUtc - (Date.parse(`${readClock(nearby, timeZone)}:00.000Z`) - nearby))
      .filter((moment) => readClock(moment, timeZone) === localTime);

    return moments.length > 0 ? Math.min(...moments) : null;
  } catch {
    return null;
  }
}
