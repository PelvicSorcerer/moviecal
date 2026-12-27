import type { NextRequest } from 'next/server';

import { connectProvider } from '../../../lib/auth/connect-provider';
import { sanitizeNextPath } from '../../../lib/auth/cookies';
import { createPkceAuthClient } from '../../../lib/auth/pkce';
import { isSocialProvider } from '../../../lib/auth/providers';
import { redirectWithSignInError, seeOther, type SignInError } from '../../../lib/auth/redirects';
import {
  findE2EUserByEmail,
  isE2ETestModeEnabled,
  setE2EAuthCookie,
} from '../../../lib/e2e/fixtures';
import { setAuthCookies } from '../../../lib/auth/session';
import { SupabaseEnvironmentError } from '../../../lib/supabase/env';
import { createServerSupabaseClient } from '../../../lib/supabase/server';

/**
 * Supabase counts tries per network address, so its limit says nothing about the
 * account. Every other refusal reads the same, whatever the reason.
 */
const refusal = (error: { code?: string } | null): SignInError =>
  error?.code === 'over_request_rate_limit' ? 'too-many-tries' : 'invalid-credentials';

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const email = formData.get('email');
  const password = formData.get('password');
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());
  const requested = formData.get('connect');
  const connect = isSocialProvider(requested) ? requested : null;

  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return redirectWithSignInError(request, 'missing-fields', nextPath, { connect });
  }

  if (isE2ETestModeEnabled()) {
    const e2eUser = findE2EUserByEmail(email);

    if (!e2eUser || password !== 'password123') {
      return redirectWithSignInError(request, 'invalid-credentials', nextPath);
    }

    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, e2eUser);

    return response;
  }

  try {
    if (connect) {
      const pkce = createPkceAuthClient();
      const { data, error } = await pkce.client.auth.signInWithPassword({ email, password });

      if (error || !data.session) {
        return redirectWithSignInError(request, refusal(error), nextPath, { connect });
      }

      return await connectProvider(request, pkce, {
        userId: data.session.user.id,
        provider: connect,
        nextPath,
      });
    }

    const supabase = createServerSupabaseClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error || !data.session) {
      return redirectWithSignInError(request, refusal(error), nextPath);
    }

    const response = seeOther(request, nextPath);

    setAuthCookies(response, {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresIn: data.session.expires_in,
    });

    return response;
  } catch (error) {
    if (error instanceof SupabaseEnvironmentError) {
      return redirectWithSignInError(request, 'auth-unavailable', nextPath);
    }

    throw error;
  }
}
