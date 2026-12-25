import { describe, expect, it } from 'vitest';

import { readRequestOrigin, toShareableOrigin } from '../src/lib/request-origin';

describe('request origin helper', () => {
  it('prefers forwarded host and protocol when present', () => {
    const origin = readRequestOrigin({
      get(name: string) {
        if (name === 'x-forwarded-host') {
          return 'moviecal.example.com';
        }

        if (name === 'x-forwarded-proto') {
          return 'https';
        }

        return null;
      },
    });

    expect(origin).toBe('https://moviecal.example.com');
  });

  it('falls back to the host header with http when needed', () => {
    const origin = readRequestOrigin({
      get(name: string) {
        if (name === 'host') {
          return 'localhost:3000';
        }

        return null;
      },
    });

    expect(origin).toBe('http://localhost:3000');
  });

  it('rejects missing hosts', () => {
    expect(() =>
      readRequestOrigin({
        get() {
          return null;
        },
      }),
    ).toThrowError(/request host/);
  });
});

describe('shareable origin', () => {
  it('moves the former production address to the public one', () => {
    expect(toShareableOrigin('https://moviecal-nine.vercel.app')).toBe(
      'https://moviecal.pelvicsorcerer.com',
    );
  });

  it.each([
    'https://moviecal.pelvicsorcerer.com',
    'https://moviecal-git-some-branch.vercel.app',
    'http://localhost:3000',
  ])('leaves %s as it is', (origin) => {
    expect(toShareableOrigin(origin)).toBe(origin);
  });
});
