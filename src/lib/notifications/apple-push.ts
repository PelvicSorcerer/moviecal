import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { once } from 'node:events';
import { connect, type ClientHttp2Session } from 'node:http2';

/**
 * Apple's push service (APNs). Nothing here logs a device token, the key, the
 * signed token or what a notification says.
 */
const APPLE_ORIGIN = 'https://api.push.apple.com';
const TEAM_ID = '6KP4VA8F3S';
const APP_ID = 'com.pelvicsorcerer.moviecal';
/** For everything about one event: connecting, sending and all the answers. */
const TIMEOUT_MS = 10_000;
/** Apple refuses a token over an hour old, and a new one more than every 20 minutes. */
const TOKEN_LIFETIME_MS = 40 * 60 * 1000;

export interface Push {
  /** Apple's address for the phone. As private as a password. */
  deviceToken: string;
  payload: object;
}

export interface PushAnswer {
  /** Apple's short name for what is wrong. */
  reason: string | null;
  status: number;
  /** With a 410: when Apple saw that the phone was gone, in milliseconds. */
  timestamp: number | null;
}

let signed: { issuedAt: number; key: string; keyId: string; token: string } | null = null;
let hasSaidUnset = false;

/**
 * Reads a pasted `.p8` key. Copying it can lose the BEGIN and END lines or the
 * line breaks, or turn the breaks into `\n`, so only the base64 between them is
 * used, as for the Sign in with Apple key in `src/lib/auth/apple-tokens.ts`.
 */
function readKey(value: string): KeyObject | null {
  const base64 = value
    .replace(/\\+[nr]/g, '')
    .replace(/-+\s*(?:BEGIN|END)[A-Z\s]*-+/g, '')
    .replace(/["'\s]/g, '');

  try {
    const key = createPrivateKey({
      key: Buffer.from(base64, 'base64'), format: 'der', type: 'pkcs8',
    });

    return key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : null;
  } catch {
    // The caller reports it, without the details of a secret.
    return null;
  }
}

/** The signed token that proves to Apple who is sending, or null without a usable key. */
export function getProviderToken(now = Date.now()): string | null {
  const key = process.env.APPLE_PUSH_PRIVATE_KEY?.trim();
  const keyId = process.env.APPLE_PUSH_KEY_ID?.trim();

  if (!key || !keyId) {
    if (!hasSaidUnset) {
      hasSaidUnset = true;
      console.info('Notifications are off: APPLE_PUSH_PRIVATE_KEY or APPLE_PUSH_KEY_ID is not set.');
    }

    return null;
  }

  if (signed?.key === key && signed.keyId === keyId && now - signed.issuedAt < TOKEN_LIFETIME_MS) {
    return signed.token;
  }

  const privateKey = readKey(key);

  if (!privateKey) {
    console.error('APPLE_PUSH_PRIVATE_KEY could not be read as an Apple key.');

    return null;
  }

  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const content = [
    encode({ alg: 'ES256', kid: keyId }),
    encode({ iat: Math.floor(now / 1000), iss: TEAM_ID }),
  ].join('.');
  const signature = sign('sha256', Buffer.from(content), {
    dsaEncoding: 'ieee-p1363', key: privateKey,
  });
  signed = { issuedAt: now, key, keyId, token: `${content}.${signature.toString('base64url')}` };

  return signed.token;
}

function readAnswer(status: number, body: string): PushAnswer {
  let fields: { reason?: unknown; timestamp?: unknown } = {};

  try {
    fields = JSON.parse(body) ?? {};
  } catch {
    // Apple sends no body when all is well.
  }

  const { reason, timestamp } = fields;

  return {
    // It is logged, so only what can be one of Apple's names.
    reason: typeof reason === 'string' && /^[A-Za-z]{1,60}$/.test(reason) ? reason : null,
    status,
    timestamp: typeof timestamp === 'number' ? timestamp : null,
  };
}

/** Null when no answer came, for whatever reason. */
function post(
  session: ClientHttp2Session,
  headers: Record<string, string>,
  payload: object,
  signal: AbortSignal,
): Promise<PushAnswer | null> {
  return new Promise((resolve) => {
    const stream = session.request({ ':method': 'POST', ...headers }, { signal });
    let status = 0;
    let body = '';

    stream.setEncoding('utf8');
    stream.on('response', (answer) => { status = Number(answer[':status']); });
    stream.on('data', (chunk: string) => { body += chunk; });
    // It closes after an error too.
    stream.on('error', () => {});
    stream.on('close', () => resolve(status ? readAnswer(status, body) : null));
    stream.end(JSON.stringify(payload));
  });
}

/**
 * Sends notifications over one connection and returns Apple's answer to each, in
 * order. Never tries again and never throws.
 */
export async function sendPushes(
  pushes: Push[],
  { collapseId, expiresAt, origin = APPLE_ORIGIN, providerToken, timeoutMs = TIMEOUT_MS }: {
    /** Newer news with the same id replaces older on the phone. */
    collapseId: string;
    /** Until when Apple keeps trying a phone it can't reach. */
    expiresAt: Date;
    origin?: string;
    providerToken: string;
    timeoutMs?: number;
  },
): Promise<Array<PushAnswer | null>> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  let session: ClientHttp2Session | undefined;
  let answers: Array<PushAnswer | null> = pushes.map(() => null);

  try {
    session = connect(origin);
    // Closing follows an error, and ends whatever is still waiting.
    session.on('error', () => {});
    session.on('close', () => stop.abort());
    // Apple says here how many can go at once: only one until it has seen a good
    // token. Node then keeps the rest waiting by itself.
    await once(session, 'remoteSettings', { signal: stop.signal });
    const connected = session;

    answers = await Promise.all(pushes.map(({ deviceToken, payload }) => post(connected, {
      ':path': `/3/device/${deviceToken}`,
      'apns-collapse-id': collapseId,
      'apns-expiration': String(Math.floor(expiresAt.getTime() / 1000)),
      'apns-priority': '10',
      'apns-push-type': 'alert',
      'apns-topic': APP_ID,
      authorization: `bearer ${providerToken}`,
    }, payload, stop.signal).catch(() => null)));
  } catch {
    // Counted below, as unanswered.
  } finally {
    clearTimeout(timer);
    session?.destroy();
  }

  const unanswered = answers.filter((answer) => !answer).length;

  if (unanswered > 0) {
    console.warn('Apple did not answer about some notifications.', {
      sent: pushes.length, unanswered,
    });
  }

  return answers;
}
