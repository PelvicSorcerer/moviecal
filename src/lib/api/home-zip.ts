import { NextResponse } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { isZipCode, SHOWTIMES_RADIUS_MILES } from '../showtimes/shared';
import { findNearestZip, findZipCoordinates } from '../showtimes/zip-codes';
import { readHomeZip, removeHomeZip, saveHomeZip } from '../supabase/home-zips';
import type { ServerSupabaseClient } from '../supabase/server';
import { readBodyFields } from './friends';
import { apiError } from './response';

/**
 * A person's home ZIP code, and the ZIP code nearest to a location, for the app and
 * the website. Neither a ZIP code nor a location is ever logged.
 */

/** Who a request comes from. */
export interface ZipCaller {
  /** Signed in as them, and made only when the database is needed. */
  createUserClient: () => ServerSupabaseClient;
  userId: string;
}

export type ZipOperation = (caller: ZipCaller, request: Request) => Promise<NextResponse>;

export async function answerZipRequest(
  caller: ZipCaller,
  request: Request,
  operation: ZipOperation,
): Promise<NextResponse> {
  try {
    return await operation(caller, request);
  } catch {
    // Not the error, in case it holds what must not be logged.
    console.error('Could not answer a request about a ZIP code.');

    return apiError('Internal server error.', 500);
  }
}

/** Runs an operation for the person the bearer token belongs to. Never reads cookies. */
export async function withZipBearer(request: Request, operation: ZipOperation): Promise<NextResponse> {
  let identity: Awaited<ReturnType<typeof resolveBearerIdentity>>;

  try {
    identity = await resolveBearerIdentity(request);
  } catch {
    console.error('Could not check who a request about a ZIP code comes from.');

    return apiError('Internal server error.', 500);
  }

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  const { user, userClient } = identity;

  return answerZipRequest({ createUserClient: () => userClient, userId: user.id }, request, operation);
}

export const getHomeZip: ZipOperation = async ({ createUserClient, userId }) => (
  NextResponse.json({ zip: await readHomeZip(createUserClient(), userId) })
);

export const putHomeZip: ZipOperation = async ({ createUserClient, userId }, request) => {
  const { zip } = await readBodyFields(request);

  if (typeof zip !== 'string' || !isZipCode(zip)) {
    return apiError('Enter a five-digit ZIP code.', 400);
  }

  if (!findZipCoordinates(zip)) {
    return apiError('We don’t know that ZIP code. Check it, or use one nearby.', 422, 'unknown_zip');
  }

  return await saveHomeZip(createUserClient(), userId, zip)
    ? NextResponse.json({ zip })
    : apiError('Unauthorized.', 401);
};

export const deleteHomeZip: ZipOperation = async ({ createUserClient, userId }) => {
  await removeHomeZip(createUserClient(), userId);

  return new NextResponse(null, { status: 204 });
};

function isWithin(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Math.abs(value) <= limit;
}

/** The location comes in the body, because addresses are logged. */
export const postNearestZip: ZipOperation = async (_caller, request) => {
  const { latitude, longitude } = await readBodyFields(request);

  if (!isWithin(latitude, 90) || !isWithin(longitude, 180)) {
    return apiError('A valid latitude and longitude are required.', 400);
  }

  const zip = findNearestZip({ latitude, longitude });

  return zip
    ? NextResponse.json({ zip })
    : apiError(
        `There’s no US ZIP code within ${SHOWTIMES_RADIUS_MILES} miles of you, and showtimes are only for the US. Enter a ZIP code instead.`,
        422,
        'no_zip_nearby',
      );
};
