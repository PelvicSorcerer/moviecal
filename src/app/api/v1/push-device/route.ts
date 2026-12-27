import { NextResponse } from 'next/server';

import { readBodyFields } from '../../../../lib/api/friends';
import { apiError } from '../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../lib/auth/bearer-identity';
import { forgetPushDevice, registerPushDevice } from '../../../../lib/supabase/push-devices';
import { createServerSupabaseServiceRoleClient } from '../../../../lib/supabase/server';

/**
 * Whether this phone gets the caller's notifications. Bearer-only: never reads
 * cookies. A device token is as private as a password, so it travels only in the
 * body and is never logged or sent back.
 */

/** Apple says not to assume a size, so this only keeps out what can't be a token. */
const MAX_TOKEN_LENGTH = 512;

const unauthorized = () => apiError('Unauthorized.', 401);

/** Hexadecimal, in lowercase so that one phone is one row, or null. */
function readDeviceToken(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX_TOKEN_LENGTH && /^[0-9a-f]+$/i.test(value)
    ? value.toLowerCase()
    : null;
}

async function withPhone(
  request: Request,
  operation: (userId: string, token: string) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    const identity = await resolveBearerIdentity(request);

    if (!identity) {
      return unauthorized();
    }

    const token = readDeviceToken((await readBodyFields(request)).token);

    return token
      ? await operation(identity.user.id, token)
      : apiError('"token" must be the device token from Apple, in hexadecimal.', 400);
  } catch (error) {
    console.error('Could not change which phones get notifications.', error);

    return apiError('Internal server error.', 500);
  }
}

/** This phone gets the caller's notifications, and nobody else's. Safe to repeat. */
export async function PUT(request: Request): Promise<NextResponse> {
  return withPhone(request, async (userId, token) => (
    await registerPushDevice(createServerSupabaseServiceRoleClient(), userId, token)
      ? new NextResponse(null, { status: 204 })
      : unauthorized()
  ));
}

/** It no longer does. The answer is the same whether or not it did. */
export async function DELETE(request: Request): Promise<NextResponse> {
  return withPhone(request, async (userId, token) => {
    await forgetPushDevice(createServerSupabaseServiceRoleClient(), userId, token);

    return new NextResponse(null, { status: 204 });
  });
}
