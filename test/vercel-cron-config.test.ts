import { describe, expect, it } from 'vitest';

import vercelConfig from '../vercel.json';

describe('vercel configuration', () => {
  it('runs the daily refreshes and skips deployments only for iPhone-only branches', () => {
    expect(vercelConfig).toEqual({
      $schema: 'https://openapi.vercel.sh/vercel.json',
      git: {
        deploymentEnabled: {
          'agent/ios/**': false,
        },
      },
      crons: [
        {
          path: '/api/cron/refresh-releases',
          schedule: '0 5 * * *',
        },
        {
          path: '/api/cron/refresh-theaters',
          schedule: '0 6 * * *',
        },
      ],
    });
  });
});
