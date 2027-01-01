import type { ShowtimesQuery, ShowtimesResponse } from '../showtimes/shared';

/** Stands in for the live services in browser tests. */
export function findE2EShowtimes({ date, zip }: Pick<ShowtimesQuery, 'date' | 'zip'>): ShowtimesResponse {
  if (zip === '00000') {
    return { sources: [{ source: 'amc', status: 'unknown-area', theaters: [] }] };
  }

  const showing = (id: number, time: string, format: string | null = null, soldOut = false) => ({
    id: `amc-${id}`,
    startsAt: `${date}T${time}`,
    format,
    auditorium: null,
    bookingUrl: soldOut ? null : `https://www.amctheatres.com/showtimes/${id}`,
    soldOut,
  });

  const theaters = [
    {
      id: 'amc-1', name: 'AMC Test Town 12', city: 'Test Town', distanceMiles: 2.4,
      showings: [
        showing(101, '13:15'),
        showing(102, '16:30', 'IMAX with Laser at AMC'),
        showing(103, '19:00', 'Dolby Cinema at AMC', true),
        showing(104, '21:45'),
      ],
    },
    {
      id: 'amc-2', name: 'AMC Classic Sample 8', city: 'Sampleville', distanceMiles: 11.8,
      showings: [showing(201, '18:10', 'RealD 3D')],
    },
  ];

  const otherTheater = {
    id: 'api-cinema-1', name: 'Malco Test Cinema Grill', city: 'Test Town', distanceMiles: 4.1,
    ticketsUrl: 'https://go.api-cinema.com/c/test',
    showings: ['12:10', '15:35', '19:00'].map((time, index) => ({
      id: `api-cinema-${time}`, startsAt: `${date}T${time}`, format: null, bookingUrl: null, soldOut: false,
      auditorium: `Auditorium ${index + 1}`,
    })),
  };

  // Nothing nearby, one theater farther off.
  if (zip === '72712') {
    return {
      sources: [{
        source: 'api-cinema',
        status: 'ok',
        theaters: [],
        nearestFarther: { ...otherTheater, distanceMiles: 70.3 },
      }],
    };
  }

  return {
    sources: [
      { source: 'amc', status: 'ok', theaters },
      { source: 'api-cinema', status: 'ok', theaters: [otherTheater] },
    ],
  };
}
