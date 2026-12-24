import { afterEach, describe, expect, it, vi } from 'vitest';

import { POST as signIn } from '../src/app/auth/sign-in/route';
import { POST as signOut } from '../src/app/auth/sign-out/route';

function post(path: string, fields: Record<string, string>): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    body: new URLSearchParams(fields),
  });
}

// 303 makes the browser fetch the destination with GET. A 307 would repeat the
// POST, and refreshing that page would ask to submit the form again.
describe('auth form redirects', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['success', { email: 'e2e@example.com', password: 'password123' }, '/watchlist'],
    ['wrong password', { email: 'e2e@example.com', password: 'nope' }, '/sign-in'],
    ['missing fields', { email: '', password: '' }, '/sign-in'],
  ])('answers sign-in (%s) with a 303', async (_name, fields, pathname) => {
    vi.stubEnv('MOVIECAL_E2E_TEST_MODE', '1');

    const response = await signIn(post('/auth/sign-in', { ...fields, next: '/watchlist' }));

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!).pathname).toBe(pathname);
  });

  it.each(['/\\evil.example.com', '/\t/evil.example.com', '//evil.example.com'])(
    'keeps sign-in on this site for next=%j',
    async (next) => {
      vi.stubEnv('MOVIECAL_E2E_TEST_MODE', '1');

      const response = await signIn(
        post('/auth/sign-in', { email: 'e2e@example.com', password: 'password123', next }),
      );

      expect(response.headers.get('location')).toBe('http://localhost/watchlist');
    },
  );

  it('answers sign-out with a 303', async () => {
    const response = await signOut(post('/auth/sign-out', {}));

    expect(response.status).toBe(303);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/sign-in');
  });
});
