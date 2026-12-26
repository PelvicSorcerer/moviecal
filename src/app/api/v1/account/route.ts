import { NextResponse } from 'next/server';

import { apiError } from '../../../../lib/api/response';
import { deleteAccount, getAccountDeletionPreview } from '../../../../lib/auth/account-deletion';
import { resolveBearerIdentity } from '../../../../lib/auth/bearer-identity';

/**
 * Deleting the caller's own account. Bearer-only: never reads cookies, so another
 * site cannot cause it. Never logs a token, Apple's code or an email address.
 */

function serverError(message: string, error: unknown): NextResponse {
  console.error(message, error);

  return apiError('Internal server error.', 500);
}

/** What the confirmation screen shows. Changes nothing. */
export async function GET(request: Request): Promise<NextResponse> {
  try {
    const identity = await resolveBearerIdentity(request);

    if (!identity) {
      return apiError('Unauthorized.', 401);
    }

    return NextResponse.json(
      await getAccountDeletionPreview(identity.user, identity.userClient),
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    return serverError('Could not read what deleting an account would remove.', error);
  }
}

/** The optional body's code, null without one, or undefined for a bad body. */
async function readAppleAuthorizationCode(request: Request): Promise<string | null | undefined> {
  const text = await request.text();

  if (!text.trim()) {
    return null;
  }

  try {
    const code = (JSON.parse(text) as { appleAuthorizationCode?: unknown } | null)
      ?.appleAuthorizationCode ?? null;

    return code === null || typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

/** Permanently deletes the caller's account and everything in it. */
export async function DELETE(request: Request): Promise<NextResponse> {
  try {
    const identity = await resolveBearerIdentity(request);

    if (!identity) {
      return apiError('Unauthorized.', 401);
    }

    const authorizationCode = await readAppleAuthorizationCode(request);

    if (authorizationCode === undefined) {
      return apiError('"appleAuthorizationCode" must be a string.', 400);
    }

    const result = await deleteAccount(
      identity.user,
      authorizationCode ? { authorizationCode } : null,
    );

    return result.deleted
      ? NextResponse.json({ appleAccess: result.appleAccess })
      : apiError('That Apple Account is not connected to this moviecal account.', 409);
  } catch (error) {
    return serverError('Could not delete an account.', error);
  }
}
