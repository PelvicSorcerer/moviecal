import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { flowCookieName, isProviderAvailable, readFlow } from '../src/lib/auth/social-flow';

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe('isProviderAvailable', () => {
  it.each([
    ['Apple on, sign-ups off', { external: { apple: true }, disable_signup: true }, true],
    ['Apple on, sign-ups on', { external: { apple: true }, disable_signup: false }, true],
    ['Apple off', { external: { apple: false }, disable_signup: true }, false],
    ['an unexpected answer', {}, false],
    ['an empty answer', null, false],
  ])('%s', async (_name, settings, expected) => {
    fetchMock.mockResolvedValue(Response.json(settings));

    expect(await isProviderAvailable('apple')).toBe(expected);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://project.example.co/auth/v1/settings');
  });

  it('is off when the settings cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(new Response('no', { status: 500 }));
    expect(await isProviderAvailable('apple')).toBe(false);

    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    expect(await isProviderAvailable('apple')).toBe(false);
  });

  it('is off when Supabase is not configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');

    expect(await isProviderAvailable('apple')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('readFlow', () => {
  const read = (value?: string) =>
    readFlow({
      get: (name) => (name === flowCookieName('apple') && value !== undefined ? { value } : undefined),
    }, 'apple');

  it.each([undefined, '', 'not json', 'null', '{}', '{"verifier":""}', '{"verifier":7}'])(
    'ignores %j',
    (value) => {
      expect(read(value)).toBeNull();
    },
  );

  it('never returns a path that leads to another site', () => {
    expect(read(JSON.stringify({ verifier: 'v', nextPath: '//evil.example.com' }))).toEqual({
      verifier: 'v',
      nextPath: '/watchlist',
      connecting: false,
      thenConnect: null,
    });
  });
});
