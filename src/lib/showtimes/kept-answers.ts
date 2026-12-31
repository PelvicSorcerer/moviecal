import { unstable_cache } from 'next/cache';

/** Answers of API Cinéma that took lookups, kept in the Next.js data cache for everyone. */

/** Theaters are read again every one to three days, so asking more often gains nothing. */
const KEEP_MS = 12 * 60 * 60 * 1000;
/** Longer than any answer is used. An expired one would still be given once. */
const CACHE_SECONDS = 3 * 24 * 60 * 60;

class NothingKeptError extends Error {}

interface Kept<Answer> {
  answer: Answer;
  keptAt: number;
}

/** The function's text is part of the key, so reading and keeping have to share it. */
function cached<Answer>(key: string, period: number, make: () => Promise<Kept<Answer>>): Promise<Kept<Answer>> {
  return unstable_cache(async () => make(), ['showtimes', key, String(period)], { revalidate: CACHE_SECONDS })();
}

/** Null when nothing was kept in the last 12 hours. */
export async function readKept<Answer>(key: string, now: Date): Promise<Answer | null> {
  const period = Math.floor(now.getTime() / KEEP_MS);

  for (const each of [period, period - 1]) {
    try {
      // Making nothing when there is nothing, so that only `keep` ever fills it.
      const kept = await cached<Answer>(key, each, async () => { throw new NothingKeptError(); });

      if (now.getTime() - kept.keptAt < KEEP_MS) return kept.answer;
    } catch (error) {
      if (!(error instanceof NothingKeptError)) throw error;
    }
  }

  return null;
}

export async function keep<Answer>(key: string, answer: Answer, now: Date): Promise<void> {
  const keptAt = now.getTime();
  await cached(key, Math.floor(keptAt / KEEP_MS), async () => ({ answer, keptAt }));
}
