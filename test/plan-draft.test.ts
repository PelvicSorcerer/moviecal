import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  describeNoShowtimes, listDays, readTypedTime, suggestTime,
} from '../src/app/friends/plans/plan-draft';
import { buildWatchlistMovie } from './support';

const TODAY = '2026-12-28';
const movie = buildWatchlistMovie(undefined, { releaseDate: '2026-12-25', title: 'Out Now', tmdbId: 7 });
const streaming = { ...movie, showtimesDates: undefined };

beforeEach(() => vi.useFakeTimers({ now: new Date(`${TODAY}T14:00:00`), toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

describe('times to ask about', () => {
  it('offers two weeks from today, or from when the movie comes out', () => {
    expect(listDays({ releaseDate: '1999-03-31' }, TODAY)).toHaveLength(14);
    expect(listDays({ releaseDate: null }, TODAY).slice(0, 5))
      .toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
    expect(listDays({ releaseDate: '2027-02-05' }, TODAY)[0]).toBe('2027-02-05');
  });

  it('keeps a typed-in time as the theater’s clock says it', () => {
    expect(readTypedTime({ date: '2027-01-08', hour: '00:15', theater: '  Malco   Grill ' }))
      .toEqual({ city: null, format: null, showing: null, startsAt: '2027-01-08T00:15', theaterName: 'Malco Grill' });
    expect(readTypedTime({ date: '', hour: '19:00', theater: 'Malco' })).toBe('Choose a date and a time.');
    expect(readTypedTime({ date: TODAY, hour: '14:00', theater: 'Malco' })).toBe('That time has already passed.');
    expect(readTypedTime({ date: TODAY, hour: '14:01', theater: ' ' })).toBe('Enter the theater.');
    expect(readTypedTime({ date: TODAY, hour: '14:01', theater: 'x'.repeat(121) })).toMatch(/120 characters/);
  });

  it('suggests the evening, or the next one once it is late', () => {
    expect(suggestTime(TODAY)).toEqual({ date: TODAY, hour: '19:00' });
    vi.setSystemTime(new Date(`${TODAY}T19:00:00`));
    expect(suggestTime(TODAY)).toEqual({ date: '2026-12-29', hour: '19:00' });
  });

  it('says why there are no showtimes', () => {
    expect(describeNoShowtimes(movie, TODAY, true)).toBeNull();
    expect(describeNoShowtimes(movie, TODAY, false)).toMatch(/right now/);
    expect(describeNoShowtimes(streaming, TODAY, true)).toMatch(/doesn’t seem to be in theaters/);
    expect(describeNoShowtimes({ ...streaming, releaseDate: null }, TODAY, true)).toMatch(/aren’t out yet/);
    expect(describeNoShowtimes({
      ...movie, releaseDate: '2027-05-01', showtimesDates: { from: '2027-04-01', until: '2027-07-30' },
    }, TODAY, true)).toMatch(/aren’t out yet/);
  });
});
