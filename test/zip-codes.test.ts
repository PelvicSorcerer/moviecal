import { describe, expect, it } from 'vitest';

import { findNearestZip, findZipCoordinates, milesBetween } from '../src/lib/showtimes/zip-codes';

describe('ZIP codes and where they are', () => {
  it('knows real ZIP codes, also with leading zeros, and nothing else', () => {
    expect(findZipCoordinates('72712')).toEqual({ latitude: 36.398394, longitude: -94.22235 });
    expect(findZipCoordinates('01001')).not.toBeNull();
    for (const zip of ['00000', '99999', '1001', '', 'constructor', '__proto__']) {
      expect(findZipCoordinates(zip), zip).toBeNull();
    }
  });

  it('measures miles, also across the date line', () => {
    const bentonville = findZipCoordinates('72712')!;
    const memphis = findZipCoordinates('38103')!;

    expect(milesBetween(bentonville, memphis)).toBeGreaterThan(230);
    expect(milesBetween(bentonville, memphis)).toBeLessThan(260);
    expect(milesBetween(bentonville, bentonville)).toBe(0);
    expect(milesBetween({ latitude: 0, longitude: 179.9 }, { latitude: 0, longitude: -179.9 })).toBeCloseTo(13.8, 1);
  });

  it.each([
    ['Bentonville, AR', 36.37, -94.21, '72712'],
    ['Agawam, MA', 42.06, -72.63, '01001'],
    ['Utqiagvik, AK', 71.25, -156.8, '99723'],
    ['Adjuntas, PR', 18.18, -66.75, '00601'],
  ])('finds the ZIP code of %s', (_place, latitude, longitude, zip) => {
    expect(findNearestZip({ latitude, longitude })).toBe(zip);
  });

  it.each([
    ['London', 51.5, -0.13],
    ['Mexico City', 19.43, -99.13],
    ['Toronto', 43.65, -79.38],
    ['the middle of the Atlantic', 0, 0],
    ['the South Pole', -90, 0],
  ])('finds none for %s', (_place, latitude, longitude) => {
    expect(findNearestZip({ latitude, longitude })).toBeNull();
  });
});
