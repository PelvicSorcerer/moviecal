import {
  readStoredAreas,
  saveAreaCheck,
  saveRegionList,
} from '../supabase/area-checks';
import { listHomeZips } from '../supabase/home-zips';
import type { ServerSupabaseClient } from '../supabase/server';
import { findAreaTheaters, findRegionTheaters, WeeklyLimitError } from './api-cinema';
import { LookupBudget, TooFewLookupsError } from './lookup-budget';
import { findAreasNear, findRegionsNear, type AreaCheck } from './nearby-theaters';
import { ShowtimesBusyError } from './shared';
import { isTheaterCheckDue } from './theater-status';
import { findZipCoordinates } from './zip-codes';

/** Of the 100 lookups a week. No check may leave fewer. */
export const LOOKUPS_KEPT_FOR_PEOPLE = 40;
/**
 * A day without a US check has to make a lookup to learn how many are left. Keeping one
 * more for each of the week's other days means that even those leave people theirs.
 */
const LOOKUPS_KEPT_TO_ASK = 6;
/** The most Thursday's US check can take. */
const LOOKUPS_KEPT_FOR_US_CHECK = 15;

/** How long a region's theaters are good for, and how long an area that is too big is left alone. */
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

const isMonthOld = (moment: string, now: Date) => now.getTime() - Date.parse(moment) >= MONTH_MS;

/** The next Tuesday or Saturday, today included: Mondays read Tuesday, Thursdays read Saturday. */
export function findDayToRead(now: Date): string {
  const day = new Date(now);

  while (![2, 6].includes(day.getUTCDay())) {
    day.setUTCDate(day.getUTCDate() + 1);
  }

  return day.toISOString().slice(0, 10);
}

/** Whether the area is known to take too many lookups. That is asked again after a month. */
const isTooBig = (check: AreaCheck | undefined, now: Date) =>
  check?.theaters === null && !isMonthOld(check.checkedAt, now);

function isDue(check: AreaCheck | undefined, now: Date): boolean {
  return check?.theaters === null ? !isTooBig(check, now) : isTheaterCheckDue(check ?? null, now);
}

/**
 * Reads what plays around people's home ZIP codes, where a check is due. Call it only
 * once the US check is up to date, because that one goes first. `lookupsLeft` is what
 * its answer said, or null when it wasn't due.
 *
 * A check that fails or is incomplete changes nothing stored, and is due again the next
 * day. The log has each one's lookups, by area alone.
 */
export async function checkAreasNearHomes(
  adminClient: ServerSupabaseClient,
  { lookupsLeft, now }: { lookupsLeft: number | null; now: Date },
): Promise<void> {
  const homes = (await listHomeZips(adminClient)).flatMap((zip) => findZipCoordinates(zip) ?? []);
  const regions = [...new Set(homes.flatMap(findRegionsNear))].sort();
  const stored = await readStoredAreas(adminClient, regions);
  const isUsCheckAhead = [1, 2, 3].includes(now.getUTCDay());
  const budget = new LookupBudget(
    LOOKUPS_KEPT_FOR_PEOPLE + LOOKUPS_KEPT_TO_ASK + (isUsCheckAhead ? LOOKUPS_KEPT_FOR_US_CHECK : 0),
    lookupsLeft,
  );

  /** False when nothing more can be asked today. */
  async function attempt(name: string, check: () => Promise<string>): Promise<boolean> {
    const before = budget.used;
    const lookups = () => `${budget.used - before} lookup(s)`;

    try {
      const outcome = await check();
      console.info(`[showtimes] ${name}: ${lookups()}, ${outcome}.`);

      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      console.error(`[showtimes] ${name}: ${lookups()}, failed: ${reason}`);

      return !(error instanceof TooFewLookupsError || error instanceof WeeklyLimitError
        || error instanceof ShowtimesBusyError);
    }
  }

  const lists = new Map(stored.regions.map((list) => [list.region, list]));

  for (const region of regions) {
    const list = lists.get(region);

    if (list && !isMonthOld(list.readAt, now)) continue;

    const canGoOn = await attempt(`Region ${region}`, async () => {
      const read = { readAt: now.toISOString(), region, theaters: await findRegionTheaters(region, budget) };
      await saveRegionList(adminClient, read);
      lists.set(region, read);

      return `${read.theaters.length} theaters`;
    });

    if (!canGoOn) return;
  }

  const areasOfHomes = homes.flatMap((home) => {
    const areas = findAreasNear(home, [...lists.values()]);

    return areas ? [areas] : [];
  });
  const checks = new Map(stored.areas.map((check) => [check.area, check]));
  const lastCheckedAt = (area: string) => checks.get(area)?.checkedAt ?? '';
  const due = [...new Set(areasOfHomes.flat())]
    .filter((area) => isDue(checks.get(area), now))
    .sort((a, b) => lastCheckedAt(a).localeCompare(lastCheckedAt(b)) || a.localeCompare(b));

  for (const area of due) {
    // With one area too big, nobody can say what doesn't play near that home, so its others
    // aren't worth a lookup.
    const isUseful = areasOfHomes.some((areas) => areas.includes(area)
      && !areas.some((other) => isTooBig(checks.get(other), now)));

    if (!isUseful) continue;

    const showingsOn = findDayToRead(now);
    const canGoOn = await attempt(`Area ${area}`, async () => {
      const theaters = await findAreaTheaters(area, showingsOn, budget);
      const check = { area, checkedAt: now.toISOString(), showingsOn, theaters };
      await saveAreaCheck(adminClient, check);
      checks.set(area, check);

      return theaters ? `${theaters.length} theaters on ${showingsOn}` : 'too many showings to check';
    });

    if (!canGoOn) return;
  }
}
