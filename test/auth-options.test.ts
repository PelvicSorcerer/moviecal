import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getAuthOptions } from '../src/lib/auth/options';

const fetchMock = vi.fn();
const NONE = { providers: [], signUp: false, emailSignUp: false };
const open = {
  disable_signup: false,
  mailer_autoconfirm: false,
  external: { apple: true, email: true },
};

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

describe('getAuthOptions', () => {
  it.each([
    ['everything on', open, { providers: ['apple'], signUp: true, emailSignUp: true }],
    ['sign-ups off', { ...open, disable_signup: true }, { ...NONE, providers: ['apple'] }],
    [
      'email addresses not being confirmed',
      { ...open, mailer_autoconfirm: true },
      { providers: ['apple'], signUp: true, emailSignUp: false },
    ],
    [
      'Apple as the only way',
      { ...open, external: { apple: true, email: false } },
      { providers: ['apple'], signUp: true, emailSignUp: false },
    ],
    [
      'email as the only way',
      { ...open, external: { apple: false, email: true } },
      { providers: [], signUp: true, emailSignUp: true },
    ],
    [
      'Google as the only way',
      { ...open, external: { google: true } },
      { providers: ['google'], signUp: true, emailSignUp: false },
    ],
    [
      'Apple and Google',
      { ...open, external: { google: true, apple: true, email: true } },
      { providers: ['apple', 'google'], signUp: true, emailSignUp: true },
    ],
    ['no way in', { ...open, external: {} }, NONE],
    ['no word on sign-ups', { external: { apple: true, email: true } }, { ...NONE, providers: ['apple'] }],
    ['an empty answer', null, NONE],
  ])('%s', async (_name, settings, expected) => {
    fetchMock.mockResolvedValue(Response.json(settings));

    expect(await getAuthOptions()).toEqual(expected);
  });

  it('offers nothing when the settings cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(new Response('no', { status: 500 }));
    expect(await getAuthOptions()).toEqual(NONE);

    fetchMock.mockRejectedValueOnce(new Error('timeout'));
    expect(await getAuthOptions()).toEqual(NONE);
  });
});
