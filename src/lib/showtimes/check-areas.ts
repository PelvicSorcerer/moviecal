import {
  claimHomeZipCheck,
  readLookupsLeft,
  readStoredAreas,
  saveAreaCheck,
  saveLookupsLeft,
  saveRegionList,
} from '../supabase/area-checks';
import { listHomeZips } from '../supabase/home-zips';
import type { ServerSupabaseClient } from '../supabase/server';
import { readTheaterCheck } from '../supabase/theater-checks';
import { findAreaTheaters, findRegionTheaters, WeeklyLimitError } from './api-cinema';
import { LookupBudget, TooFewLookupsError } from './lookup-budget';
import { findAreasNear, findRegionsNear, type AreaCheck } from './nearby-theaters';
import { ShowtimesBusyError } from './shared';
import { isFreshCheck, isTheaterCheckDue } from './theater-status';
import { findZipCoordinates } from './zip-codes';

/** Of the 100 lookups a week. No check may leave fewer. */
export const LOOKUPS_KEPT_FOR_PEOPLE = 40;
/**
 * A day without a US check has to make a lookup to learn how many are left. Keeping one
 * more for each of the week's other days means that even those leave people theirs.
 */
const LOOKUPS_KEPT_TO_ASK = 6;
/** The most a US check can take. */
const LOOKUPS_KEPT_FOR_US_CHECK = 15;

/** How many checks a person can start in a day (UTC) by changing their home ZIP code. */
export const CHECKS_PER_PERSON_A_DAY = 3;

const HOUR_MS = 60 * 60 * 1000;
/** How long a region's theaters are good for, and how long an area that is too big is left alone. */
const MONTH_MS = 30 * 24 * HOUR_MS;

export const isMonthOld = (moment: string, now: Date) => now.getTime() - Date.parse(moment) >= MONTH_MS;

/**
 * The next Tuesday or Saturday: Mondays read Tuesday, Thursdays read Saturday. Today
 * counts until 12:00 UTC, because later its first showings may be over and not listed.
 */
export function findDayToRead(now: Date): string {
  const day = new Date(now.getTime() + 12 * HOUR_MS);

  while (![2, 6].includes(day.getUTCDay())) {
    day.setUTCDate(day.getUTCDate() + 1);
  }

  return day.toISOString().slice(0, 10);
}

/** Whether the area is known to take too many lookups. That is asked again after a month. */
export const isTooBig = (check: AreaCheck | undefined, now: Date) =>
  check?.theaters === null && !isMonthOld(check.checkedAt, now);

function isDue(check: AreaCheck | undefined, now: Date): boolean {
  return check?.theaters === null ? !isTooBig(check, now) : isTheaterCheckDue(check ?? null, now);
}

/** For someone's new home ZIP code: any check that still gives answers will do. */
function isMissing(check: AreaCheck | undefined, now: Date): boolean {
  return check?.theaters === null
    ? !isTooBig(check, now)
    : check === undefined || !isFreshCheck(check.checkedAt, now);
}

/** The week's lookups start over then. */
export function findWeekStart(now: Date): Date {
  return new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7),
  ));
}

/** What a check of areas may take, with `usChecksDue` US checks still to come today. */
function makeBudget({ lookupsLeft, now, usChecksDue }: {
  lookupsLeft: number | null; now: Date; usChecksDue: number;
}): LookupBudget {
  const usChecks = usChecksDue + ([1, 2, 3].includes(now.getUTCDay()) ? 1 : 0);

  return new LookupBudget(
    LOOKUPS_KEPT_FOR_PEOPLE + LOOKUPS_KEPT_TO_ASK + usChecks * LOOKUPS_KEPT_FOR_US_CHECK,
    lookupsLeft,
  );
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
  const budget = makeBudget({ lookupsLeft, now, usChecksDue: 0 });
  // The US check's answer is worth remembering even when no area is read.
  if (lookupsLeft !== null && Number.isFinite(lookupsLeft)) budget.update(lookupsLeft);

  await checkAreas(adminClient, {
    budget,
    isDue,
    nameForLog: (kind, digits) => `${kind} ${digits}`,
    now,
    zips: await listHomeZips(adminClient),
  });
}

/**
 * The same around the home ZIP code someone just saved, for what no stored check can
 * answer. The daily run makes up for whatever this leaves out. Its log lines name no
 * area, because they stand beside the person's request.
 */
export async function checkAreasNearNewHome(
  adminClient: ServerSupabaseClient,
  { now, userId, zip }: { now: Date; userId: string; zip: string },
): Promise<void> {
  const [lookupsLeft, usCheck] = await Promise.all([
    readLookupsLeft(adminClient, findWeekStart(now)),
    readTheaterCheck(adminClient),
  ]);
  const budget = makeBudget({ lookupsLeft, now, usChecksDue: isTheaterCheckDue(usCheck, now) ? 1 : 0 });

  await checkAreas(adminClient, {
    budget,
    isDue: isMissing,
    mayStart: async () => {
      budget.assertRoomFor(1);

      return claimHomeZipCheck(adminClient, userId, CHECKS_PER_PERSON_A_DAY);
    },
    nameForLog: (kind) => `${kind} near a new home ZIP`,
    now,
    zips: [zip],
  });
}

interface AreasToCheck {
  budget: LookupBudget;
  isDue: (check: AreaCheck | undefined, now: Date) => boolean;
  /** Asked once, before the first lookup. Without a yes, nothing is looked up. */
  mayStart?: () => Promise<boolean>;
  nameForLog: (kind: 'Area' | 'Region', digits: string) => string;
  now: Date;
  /** Home ZIP codes. Never log them. */
  zips: readonly string[];
}

async function checkAreas(adminClient: ServerSupabaseClient, plan: AreasToCheck): Promise<void> {
  try {
    await readDueAreas(adminClient, plan);
  } finally {
    const { budget: { lastAnswer }, now } = plan;

    if (lastAnswer !== null) await saveLookupsLeft(adminClient, { left: lastAnswer, readAt: now });
  }
}

async function readDueAreas(
  adminClient: ServerSupabaseClient,
  { budget, isDue: isAreaDue, mayStart, nameForLog, now, zips }: AreasToCheck,
): Promise<void> {
  const homes = zips.flatMap((zip) => findZipCoordinates(zip) ?? []);
  const regions = [...new Set(homes.flatMap(findRegionsNear))].sort();
  const stored = await readStoredAreas(adminClient, regions);
  let hasStarted = mayStart === undefined;

  /** False when nothing more can be asked today. */
  async function attempt(name: string, check: () => Promise<string>): Promise<boolean> {
    if (!hasStarted) {
      if (!await mayStart!()) {
        console.info('[showtimes] No check near a new home ZIP: the daily limit is reached.');

        return false;
      }

      hasStarted = true;
    }

    const before = budget.used;
    const lookups = () => `${budget.used - before} lookup(s)`;

    try {
      const outcome = await check();
      console.info(`[showtimes] ${name}: ${lookups()}, ${outcome}.`);

      return true;
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      console.error(`[showtimes] ${name}: ${lookups()}, failed: ${reason}`);
      if (error instanceof WeeklyLimitError) budget.update(0);

      return !(error instanceof TooFewLookupsError || error instanceof WeeklyLimitError
        || error instanceof ShowtimesBusyError);
    }
  }

  const lists = new Map(stored.regions.map((list) => [list.region, list]));

  for (const region of regions) {
    const list = lists.get(region);

    if (list && !isMonthOld(list.readAt, now)) continue;

    const canGoOn = await attempt(nameForLog('Region', region), async () => {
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
    .filter((area) => isAreaDue(checks.get(area), now))
    .sort((a, b) => lastCheckedAt(a).localeCompare(lastCheckedAt(b)) || a.localeCompare(b));

  for (const area of due) {
    // With one area too big, nobody can say what doesn't play near that home, so its others
    // aren't worth a lookup.
    const isUseful = areasOfHomes.some((areas) => areas.includes(area)
      && !areas.some((other) => isTooBig(checks.get(other), now)));

    if (!isUseful) continue;

    const showingsOn = findDayToRead(now);
    const canGoOn = await attempt(nameForLog('Area', area), async () => {
      const theaters = await findAreaTheaters(area, showingsOn, budget);
      const check = { area, checkedAt: now.toISOString(), showingsOn, theaters };
      await saveAreaCheck(adminClient, check);
      checks.set(area, check);

      return theaters ? `${theaters.length} theaters on ${showingsOn}` : 'too many showings to check';
    });

    if (!canGoOn) return;
  }
}
