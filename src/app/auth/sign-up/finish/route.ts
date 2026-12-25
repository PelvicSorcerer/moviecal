import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import { seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import {
  choosePasswordFromLink,
  clearSignUpCookies,
  CONFIRM_PATH,
  isAcceptablePassword,
  readConfirmedSignUp,
  setConfirmedSignUpCookie,
  type PasswordError,
} from '../../../../lib/auth/sign-up';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../../lib/e2e/fixtures';

/** Confirms the address, sets the password, and signs in. */
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const password = formData.get('password')?.toString() ?? '';
  const tokenHash = formData.get('token_hash')?.toString() ?? '';
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());
  const confirmed = readConfirmedSignUp(request.cookies);
  const back = (query: Record<string, string>) =>
    seeOther(request, `${CONFIRM_PATH}?${new URLSearchParams({ next: nextPath, ...query })}`);
  const tryAgain = (error: PasswordError) =>
    back({ error, ...(tokenHash ? { token_hash: tokenHash } : {}) });

  // Before the link is used up, so that it still works for the next try.
  if (!isAcceptablePassword(password)) {
    return tryAgain('weak-password');
  }

  if (!tokenHash && !confirmed) {
    return back({});
  }

  if (isE2ETestModeEnabled()) {
    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, E2E_USER);
    clearSignUpCookies(response);

    return response;
  }

  const result = await choosePasswordFromLink(
    'signup',
    tokenHash ? { tokenHash } : { refreshToken: confirmed!.refreshToken },
    password,
  );

  if (result.status === 'failed') {
    if (!result.refreshToken) {
      return tryAgain(result.error);
    }

    const response = back({ error: result.error });

    setConfirmedSignUpCookie(response, { refreshToken: result.refreshToken, nextPath });

    return response;
  }

  if (result.status === 'expired') {
    return back({});
  }

  const response = seeOther(request, nextPath);

  setAuthCookies(response, {
    accessToken: result.session.access_token,
    refreshToken: result.session.refresh_token,
    expiresIn: result.session.expires_in,
  });
  clearSignUpCookies(response);

  return response;
}
