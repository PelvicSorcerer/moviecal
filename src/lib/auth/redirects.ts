import { NextResponse } from 'next/server';

import type { SocialProvider } from './providers';

type SocialSignInProblem =
  | 'connect-failed'
  | 'failed'
  | 'in-use'
  | 'no-account'
  | 'not-connected'
  | 'unavailable';

export type SignInError =
  | `${SocialProvider}-${SocialSignInProblem}`
  | 'auth-unavailable'
  | 'confirm-link-expired'
  | 'invalid-credentials'
  | 'missing-fields'
  | 'sign-up-unavailable'
  | 'too-many-tries';

export function seeOther(request: Request, path: string): NextResponse {
  // 303 loads the destination with GET. The default 307 repeats the POST, so
  // refreshing that page asks the person to submit the form again.
  return NextResponse.redirect(new URL(path, request.url), 303);
}

export function redirectWithSignInError(
  request: Request,
  error: SignInError,
  nextPath: string,
  { connect: provider }: { connect?: SocialProvider | null } = {},
): NextResponse {
  const connect = provider ? `&connect=${provider}` : '';

  return seeOther(request, `/sign-in?error=${error}&next=${encodeURIComponent(nextPath)}${connect}`);
}
