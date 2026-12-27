import type { PostgrestSingleResponse } from '@supabase/supabase-js';

/** Someone or something involved is going at this very moment. Nothing changed. */
const BUSY_CODES = ['55P03', '40P01'];
const RETRY_DELAYS_MS = [100, 400];

/** Runs a query, and again when it lost to someone leaving. */
export async function retryWhenBusy<T>(
  query: () => PromiseLike<PostgrestSingleResponse<T>>,
): Promise<PostgrestSingleResponse<T>> {
  for (const delay of RETRY_DELAYS_MS) {
    const response = await query();

    if (!response.error || !BUSY_CODES.includes(response.error.code)) {
      return response;
    }

    await new Promise((resolve) => { setTimeout(resolve, delay); });
  }

  return query();
}
