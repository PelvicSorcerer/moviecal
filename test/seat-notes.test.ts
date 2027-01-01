import { describe, expect, it } from 'vitest';

import { isSameAuditorium, tidyAuditorium } from '../src/lib/seat-notes';

describe('the auditorium rule', () => {
  it.each([
    ['11', '11'], ['Auditorium 11', '11'], ['  AUDITORIUM   11 ', '11'], ['Auditorium11', '11'],
    ['11 auditorium', '11'], ['Auditorium\u00a011', '11'], ['IMAX  Auditorium\n2', 'IMAX 2'],
    ['Auditoriums 3', 'Auditoriums 3'], ['Auditorium auditorium 4', '4'], ['Auditorium', ''], [' ', ''],
  ])('stores %j as %j', (written, stored) => {
    expect(tidyAuditorium(written)).toBe(stored);
    expect(tidyAuditorium(stored)).toBe(stored);
  });

  it('matches one auditorium however it is written, and never guesses', () => {
    expect(isSameAuditorium('Auditorium 11', '11')).toBe(true);
    expect(isSameAuditorium('imax', 'Auditorium IMAX')).toBe(true);
    expect(isSameAuditorium('1', '11')).toBe(false);
    expect(isSameAuditorium('Auditorium', '')).toBe(false);
  });
});
