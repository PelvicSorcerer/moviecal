import { timingSafeEqual } from 'node:crypto';

import { getServerCronEnv } from './env';

function readCronSecret(request: Request): string | null {
  const authorization = request.headers.get('authorization')?.trim();

  if (authorization?.startsWith('Bearer ')) {
    return authorization.slice('Bearer '.length).trim() || null;
  }

  return request.headers.get('x-cron-secret')?.trim() || null;
}

/** Whether a request carries the cron secret, as Vercel Cron's do. */
export function isAuthorizedCronRequest(request: Request): boolean {
  const providedSecret = readCronSecret(request);

  if (!providedSecret) {
    return false;
  }

  const expectedBytes = Buffer.from(getServerCronEnv().secret);
  const providedBytes = Buffer.from(providedSecret);

  return expectedBytes.length === providedBytes.length
    && timingSafeEqual(expectedBytes, providedBytes);
}
