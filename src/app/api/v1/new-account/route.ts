import { NextResponse } from 'next/server';

import { apiError } from '../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../lib/auth/bearer-identity';
import {
  discardUnclaimedUser,
  isUnclaimedAccount,
  keepUser,
} from '../../../../lib/auth/new-social-account';
import { createServerSupabaseClient } from '../../../../lib/supabase/server';

/**
 * The app's version of the website's "Is this your first time here?" step.
 * Supabase makes a user as soon as an unknown Apple account signs in, so the
 * app asks here before it saves the session. Bearer-only: never reads cookies,
 * and never logs a token.
 */

function serverError(message: string, error: unknown): NextResponse {
  console.error(message, error);

  return apiError('Internal server error.', 500);
}

/** Whether nobody has chosen to keep the caller's account yet. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const identity = await resolveBearerIdentity(request);

    if (!identity) {
      return apiError('Unauthorized.', 401);
    }

    return NextResponse.json({ isNew: await isUnclaimedAccount(identity.user) });
  } catch (error) {
    return serverError('Could not check whether an account is new.', error);
  }
}

/** Keeps the caller's account. Safe to repeat. */
export async function POST(request: Request): Promise<NextResponse> {
  try {
    const identity = await resolveBearerIdentity(request);

    if (!identity) {
      return apiError('Unauthorized.', 401);
    }

    await keepUser(identity.user.id);

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return serverError('Could not keep a new account.', error);
  }
}

async function readNewAccountToken(request: Request): Promise<string | null> {
  const body = (await request.json().catch(() => null)) as { newAccountToken?: unknown } | null;
  const token = body?.newAccountToken;

  return typeof token === 'string' && token ? token : null;
}

/**
 * Removes an unused new account so its Apple sign-in can be connected to the
 * caller's. The bearer proves the account to keep, and `newAccountToken` the one
 * to remove, so neither can be someone else's.
 */
export async function DELETE(request: Request): Promise<NextResponse> {
  try {
    const identity = await resolveBearerIdentity(request);

    if (!identity) {
      return apiError('Unauthorized.', 401);
    }

    const newAccountToken = await readNewAccountToken(request);

    if (!newAccountToken) {
      return apiError('"newAccountToken" is required.', 400);
    }

    const { data } = await createServerSupabaseClient().auth.getUser(newAccountToken);

    if (!data.user) {
      return apiError('The new account sign-in has expired.', 410);
    }

    const result = await discardUnclaimedUser(data.user, identity.user.id);

    return result === 'discarded'
      ? new NextResponse(null, { status: 204 })
      : apiError('That account is in use.', 409);
  } catch (error) {
    return serverError('Could not remove an unused account.', error);
  }
}
