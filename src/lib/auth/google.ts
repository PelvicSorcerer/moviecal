import { createHash, randomBytes } from 'node:crypto';

import { NextResponse } from 'next/server';

import { callbackPath, setFlowCookie, type SocialFlow } from './social-flow';

/**
 * Sign in with Google without going through Supabase's callback, so that Google's
 * page names this site. The server trades Google's code for an ID token and hands
 * that to Supabase. It is used only while both settings below are present;
 * otherwise Google goes through Supabase like Apple does.
 */
const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const TOKEN_TIMEOUT_MS = 10_000;

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export interface GoogleTokens {
  idToken: string;
  accessToken: string | undefined;
}

/** Server-only. The client ID must be the one Supabase has for Google. */
export function getGoogleClient(): GoogleClient | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();

  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const randomValue = () => randomBytes(32).toString('base64url');
const sha256 = (value: string, encoding: 'hex' | 'base64url') =>
  createHash('sha256').update(value).digest(encoding);

/** Sends the browser to Google, remembering in a cookie what the return must match. */
export function redirectToGoogle(
  request: Request,
  client: GoogleClient,
  {
    nextPath,
    thenConnect = null,
    connectRefreshToken = null,
  }: {
    nextPath: string;
    thenConnect?: SocialFlow['thenConnect'];
    /** The proven account to connect Google to, when that is what this is for. */
    connectRefreshToken?: string | null;
  },
): NextResponse {
  const verifier = randomValue();
  const state = randomValue();
  const nonce = randomValue();
  const url = new URL(AUTHORIZE_URL);

  url.search = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: new URL(callbackPath('google'), request.url).toString(),
    response_type: 'code',
    scope: 'openid email profile',
    // Otherwise Google may pick an account without asking.
    prompt: 'select_account',
    state,
    // Google gets the hash and Supabase the value, so a stolen ID token is useless.
    nonce: sha256(nonce, 'hex'),
    code_challenge: sha256(verifier, 'base64url'),
    code_challenge_method: 'S256',
  }).toString();

  const response = NextResponse.redirect(url, 303);

  setFlowCookie(response, 'google', {
    verifier,
    nextPath,
    connecting: connectRefreshToken !== null,
    thenConnect,
    direct: { state, nonce, refreshToken: connectRefreshToken },
  });

  return response;
}

function idTokenNonce(idToken: string): unknown {
  try {
    return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString()).nonce;
  } catch {
    return undefined;
  }
}

/**
 * Trades the code Google sent back for tokens. Returns null when Google refuses
 * or the ID token belongs to another sign-in. Supabase checks the signature.
 */
export async function exchangeGoogleCode(
  request: Request,
  client: GoogleClient,
  { code, verifier, nonce }: { code: string; verifier: string; nonce: string },
): Promise<GoogleTokens | null> {
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: new URL(callbackPath('google'), request.url).toString(),
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as
    | { id_token?: unknown; access_token?: unknown; error?: unknown }
    | null;

  if (!response.ok || typeof body?.id_token !== 'string') {
    // Google's short error name only: the rest of the exchange is secret.
    console.warn('Google did not accept a sign-in code.', { status: response.status, errorCode: body?.error });

    return null;
  }

  if (idTokenNonce(body.id_token) !== sha256(nonce, 'hex')) {
    console.warn('A Google ID token did not match its sign-in.');

    return null;
  }

  return {
    idToken: body.id_token,
    accessToken: typeof body.access_token === 'string' ? body.access_token : undefined,
  };
}
