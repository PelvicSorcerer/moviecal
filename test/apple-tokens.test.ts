import { generateKeyPairSync, verify, type KeyObject } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAppleClientSecret, getAppleSigningKey } from '../src/lib/auth/apple-tokens';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString().trim();
const lines = pem.split('\n');
const base64Lines = lines.slice(1, -1);

const isSameKey = (key: KeyObject | null) => key !== null
  && key.export({ format: 'der', type: 'pkcs8' })
    .equals(privateKey.export({ format: 'der', type: 'pkcs8' }));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('getAppleSigningKey', () => {
  it.each([
    ['as downloaded', pem],
    ['with a trailing line break', `${pem}\n`],
    ['with Windows line breaks', lines.join('\r\n')],
    ['with escaped line breaks', lines.join('\\n')],
    ['with doubly escaped line breaks', lines.join('\\\\n')],
    ['with escaped Windows line breaks', lines.join('\\r\\n')],
    ['with spaces for line breaks', lines.join(' ')],
    ['with no line breaks', lines.join('')],
    ['in quotes', `"${lines.join('\\n')}"`],
    ['without its first and last lines', base64Lines.join('\n')],
    ['without its first and last lines or line breaks', base64Lines.join('')],
    ['without its first and last lines, breaks escaped', base64Lines.join('\\n')],
    ['without its first line', lines.slice(1).join('\n')],
    ['without its last line', lines.slice(0, -1).join('\n')],
  ])('reads the key %s', (_, value) => {
    vi.stubEnv('APPLE_SIGN_IN_PRIVATE_KEY', value);

    expect(isSameKey(getAppleSigningKey())).toBe(true);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(['', '  \n'])('has no key when it is not set (%j)', (value) => {
    vi.stubEnv('APPLE_SIGN_IN_PRIVATE_KEY', value);

    expect(getAppleSigningKey()).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ['is cut short', base64Lines.join('').slice(0, 60)],
    ['is something else', 'not-a-key'],
    ['is for another curve', generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey
      .export({ format: 'pem', type: 'pkcs8' }).toString()],
    ['is not an elliptic curve key', generateKeyPairSync('ed25519').privateKey
      .export({ format: 'pem', type: 'pkcs8' }).toString()],
  ])('has no key when it %s, and says so without quoting it', (_, value) => {
    vi.stubEnv('APPLE_SIGN_IN_PRIVATE_KEY', value);

    expect(getAppleSigningKey()).toBeNull();
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['APPLE_SIGN_IN_PRIVATE_KEY could not be read as an Apple key.'],
    ]);
  });
});

describe('createAppleClientSecret', () => {
  it('is a short-lived ES256 token for one client, signed with the key', () => {
    const now = new Date('2026-12-26T12:00:00.900Z');
    const issuedAt = Date.parse('2026-12-26T12:00:00Z') / 1000;
    const [header, claims, signature] = createAppleClientSecret(privateKey, 'client-1', now)
      .split('.');
    const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());

    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'X35MLCNDCW' });
    expect(decode(claims)).toEqual({
      iss: '6KP4VA8F3S',
      iat: issuedAt,
      exp: issuedAt + 300,
      aud: 'https://appleid.apple.com',
      sub: 'client-1',
    });
    expect(verify(
      'sha256',
      Buffer.from(`${header}.${claims}`),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    )).toBe(true);
  });
});
