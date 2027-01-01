import { formatShowingTime, type TheaterShowtimes } from '../showtimes/shared';
import type { OfferedMovie, ShowtimesCredit, VotePlace, VoteShowing } from './types';

/** Where the people voting are watching. Someone who wasn't asked knows only the place. */
export interface VoteArea {
  /** The starter's day. */
  date?: string;
  place: VotePlace;
  zip?: string;
}

/** What a vote on one phone knows of its theaters. */
export interface OnePhoneTheater {
  credits: ShowtimesCredit[];
  date: string;
  /** Every movie shown so far, also those that ran out. */
  offered: number[];
  ranOut: number;
  zip: string;
}

/** "At a theater near 72712" */
export const describeArea = ({ place, zip }: VoteArea) =>
  (place === 'home' ? 'At home' : `At a theater${zip ? ` near ${zip}` : ''}`);

/** Leaves out showings that have started, and movies with none left. The same array if none has. */
export function keepPlaying<T extends OfferedMovie>(movies: T[], now: number): T[] {
  const isAhead = ({ startsAtMoment }: VoteShowing) => Date.parse(startsAtMoment) > now;

  return movies.every(({ showings }) => showings?.length && showings.every(isAhead)) ? movies
    : movies.map((offered) => ({ ...offered, showings: (offered.showings ?? []).filter(isAhead) }))
      .filter(({ showings }) => showings.length > 0);
}

/** The next moment that changes what may be shown. Null at home. */
export function findNextStart(movies: OfferedMovie[]): number | null {
  const starts = movies.flatMap(({ showings = [] }) =>
    showings.map(({ startsAtMoment }) => Date.parse(startsAtMoment)));

  return starts.length > 0 ? Math.min(...starts) : null;
}

const timeOf = ({ startsAt }: VoteShowing, date?: string) =>
  formatShowingTime(startsAt, date ?? startsAt.slice(0, 10));

/** "Tonight 7:10 PM, 8:30 PM, 9:45 PM", at any theater. */
export function describeTimes(showings: VoteShowing[], date?: string): string {
  const times = [...new Set(showings.map((showing) => timeOf(showing, date)))];

  return `Tonight ${times.slice(0, 3).join(', ')}${times.length > 3 ? ' and later' : ''}`;
}

/** "7:10 PM · Grand Cinema, 4 mi", or in words to be read out. */
export function describeShowing(showing: VoteShowing, date?: string, inWords = false): string {
  const { distanceMiles, theaterName } = showing;
  const miles = distanceMiles === null ? null : Math.round(distanceMiles);
  const unit = inWords ? `${miles !== null && miles > 1 ? 'miles' : 'mile'} away` : 'mi';
  const distance = miles === null ? '' : `, ${miles < 1 ? 'less than 1' : miles} ${unit}`;

  return `${timeOf(showing, date)}${inWords ? ' at ' : ' · '}${theaterName}${distance}`;
}

/** Grouped the way the showtimes panel lists them, nearest theater first. */
export function toTheaters(showings: VoteShowing[]): TheaterShowtimes[] {
  const theaters = new Map<string, TheaterShowtimes>();

  for (const { bookingUrl, city, distanceMiles, format, startsAt, theaterName } of showings) {
    const id = `${theaterName}|${city ?? ''}`;
    const theater = theaters.get(id) ?? { city, distanceMiles, id, name: theaterName, showings: [] };
    // Anyone on the list may have sent the link.
    const link = bookingUrl?.startsWith('https://') ? bookingUrl : null;
    const showing = {
      auditorium: null, bookingUrl: link, format, id: [startsAt, format, link].join('|'), soldOut: false, startsAt,
    };

    if (!theater.showings.some((other) => other.id === showing.id)) theater.showings.push(showing);
    theaters.set(id, theater);
  }

  return [...theaters.values()].sort((left, right) =>
    (left.distanceMiles ?? Infinity) - (right.distanceMiles ?? Infinity));
}
