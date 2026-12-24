import { NextResponse } from 'next/server';

export type SignInError =
  | 'apple-connect-failed'
  | 'apple-failed'
  | 'apple-in-use'
  | 'apple-not-connected'
  | 'apple-unavailable'
  | 'auth-unavailable'
  | 'confirm-link-expired'
  | 'invalid-credentials'
  | 'missing-fields'
  | 'sign-up-unavailable';

export function seeOther(request: Request, path: string): NextResponse {
  // 303 loads the destination with GET. The default 307 repeats the POST, so
  // refreshing that page asks the person to submit the form again.
  return NextResponse.redirect(new URL(path, request.url), 303);
}

export function redirectWithSignInError(
  request: Request,
  error: SignInError,
  nextPath: string,
  { connectApple = false }: { connectApple?: boolean } = {},
): NextResponse {
  const connect = connectApple ? '&connect=apple' : '';

  return seeOther(request, `/sign-in?error=${error}&next=${encodeURIComponent(nextPath)}${connect}`);
}
