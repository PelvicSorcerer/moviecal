import { describe, expect, it } from 'vitest';

import { toLocalDate } from '../src/lib/local-date';

describe('toLocalDate', () => {
  it('uses the date on the local clock, padded', () => {
    // Built from local parts, so this holds in any time zone.
    expect(toLocalDate(new Date(2027, 0, 5, 23, 30))).toBe('2027-01-05');
    expect(toLocalDate(new Date(2027, 11, 31, 0, 15))).toBe('2027-12-31');
  });
});
