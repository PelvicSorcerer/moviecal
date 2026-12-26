import { createPrivateKey, sign, type KeyObject } from 'node:crypto';

/**
 * Apple's token calls, used only when an account is deleted. Apple tokens are
 * never stored. Nothing here logs a code, token, key or client secret.
 */
const APPLE_ORIGIN = 'https://appleid.apple.com';
const TEAM_ID = '6KP4VA8F3S';
const KEY_ID = 'X35MLCNDCW';
const CLIENT_SECRET_SECONDS = 5 * 60;
const TIMEOUT_MS = 5_000;

const APP_CLIENT_ID = 'com.pelvicsorcerer.moviecal';
const WEBSITE_CLIENT_ID = 'com.pelvicsorcerer.moviecal.web';

/** What the person got by approving Apple's sheet or page just before deleting. */
export type AppleProof =
  /** A one-time code issued to the iOS app. It lasts five minutes. */
  | { authorizationCode: string }
  /** A refresh token issued to the website. */
  | { websiteRefreshToken: string };

export interface AppleGrant {
  /** Apple's identifier for the person, as in their Supabase identity. */
  appleUserId: string;
  clientId: string;
  refreshToken: string;
}

/**
 * Reads the `.p8` key from `APPLE_SIGN_IN_PRIVATE_KEY`. Copying it can lose the
 * BEGIN and END lines or the line breaks, or turn the breaks into `\n`, so only
 * the base64 between them is used. Returns null when it is not set or not usable.
 */
export function getAppleSigningKey(): KeyObject | null {
  const value = process.env.APPLE_SIGN_IN_PRIVATE_KEY?.trim();

  if (!value) {
    return null;
  }

  const base64 = value
    .replace(/\\+[nr]/g, '')
    .replace(/-+\s*(?:BEGIN|END)[A-Z\s]*-+/g, '')
    .replace(/["'\s]/g, '');

  try {
    const key = createPrivateKey({
      key: Buffer.from(base64, 'base64'),
      format: 'der',
      type: 'pkcs8',
    });

    if (key.asymmetricKeyDetails?.namedCurve === 'prime256v1') {
      return key;
    }
  } catch {
    // Reported below, without the details of a secret.
  }

  console.error('APPLE_SIGN_IN_PRIVATE_KEY could not be read as an Apple key.');

  return null;
}

/** The short-lived signed token that Apple takes as this client's secret. */
export function createAppleClientSecret(
  key: KeyObject,
  clientId: string,
  now: Date = new Date(),
): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const content = [
    encode({ alg: 'ES256', kid: KEY_ID }),
    encode({
      iss: TEAM_ID,
      iat: issuedAt,
      exp: issuedAt + CLIENT_SECRET_SECONDS,
      aud: APPLE_ORIGIN,
      sub: clientId,
    }),
  ].join('.');
  const signature = sign('sha256', Buffer.from(content), { key, dsaEncoding: 'ieee-p1363' });

  return `${content}.${signature.toString('base64url')}`;
}

/** Posts to Apple. Returns null, after logging why, when it fails for any reason. */
async function postToApple(
  path: '/auth/token' | '/auth/revoke',
  key: KeyObject,
  clientId: string,
  fields: Record<string, string>,
): Promise<{ body: string } | null> {
  try {
    const response = await fetch(`${APPLE_ORIGIN}${path}`, {
      method: 'POST',
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: createAppleClientSecret(key, clientId),
        ...fields,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.text();

    if (response.ok) {
      return { body };
    }

    // Apple's short error name only: the rest of the exchange is secret.
    console.warn('Apple refused a request while an account was being deleted.', {
      path,
      status: response.status,
      errorCode: /"error"\s*:\s*"([a-z_]{1,40})"/.exec(body)?.[1],
    });
  } catch (error) {
    console.warn('Apple could not be reached while an account was being deleted.', {
      path,
      errorName: error instanceof Error ? error.name : 'unknown',
    });
  }

  return null;
}

/**
 * Trades the proof for a token that can be revoked, and learns whose it is. The
 * ID token's signature is not checked, because it comes straight from Apple.
 */
export async function exchangeAppleProof(
  key: KeyObject,
  proof: AppleProof,
): Promise<AppleGrant | null> {
  const isCode = 'authorizationCode' in proof;
  const clientId = isCode ? APP_CLIENT_ID : WEBSITE_CLIENT_ID;
  const answer = await postToApple(
    '/auth/token',
    key,
    clientId,
    isCode
      ? { grant_type: 'authorization_code', code: proof.authorizationCode }
      : { grant_type: 'refresh_token', refresh_token: proof.websiteRefreshToken },
  );

  if (!answer) {
    return null;
  }

  try {
    const tokens = JSON.parse(answer.body) as { id_token: string; refresh_token?: unknown };
    const { sub } = JSON.parse(
      Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString(),
    ) as { sub?: unknown };
    // Apple does not repeat a refresh token that it was given.
    const refreshToken = isCode ? tokens.refresh_token : proof.websiteRefreshToken;

    if (typeof sub === 'string' && sub && typeof refreshToken === 'string' && refreshToken) {
      return { appleUserId: sub, clientId, refreshToken };
    }
  } catch {
    // Reported below: a parse error can quote the token.
  }

  console.warn('Apple sent an unexpected answer while an account was being deleted.');

  return null;
}

/** Ends the person's Apple authorization for moviecal. Says whether it worked. */
export async function revokeAppleGrant(key: KeyObject, grant: AppleGrant): Promise<boolean> {
  const answer = await postToApple('/auth/revoke', key, grant.clientId, {
    token: grant.refreshToken,
    token_type_hint: 'refresh_token',
  });

  return answer !== null;
}
