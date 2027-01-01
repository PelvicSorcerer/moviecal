import { describe, expect, it } from 'vitest';

import {
  describeRows, findSeatNote, findTheaterNamed, isSameAuditorium, listSeatNotesAt, listWithoutSeatNote,
  tidyAuditorium, withoutSeatNote, withSeatNote, type SeatNote,
} from '../src/lib/seat-notes';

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

describe('which rows a showing gets', () => {
  const note = (auditorium: string, layout: string | null = null): SeatNote => (
    { id: `n${auditorium}`, auditorium, bestRow: null, layout, rows: 'F' }
  );
  const malco = { id: 'malco', name: 'Malco Grill', notes: [note('2'), note('11', 'Two aisles')] };

  it('are those of its own auditorium at its own theater', () => {
    expect(findSeatNote([malco], 'malco', 'Auditorium 11')?.id).toBe('n11');
    expect(findSeatNote([malco], 'malco', 'Auditorium 1')).toBeUndefined();
    expect(findSeatNote([malco], 'amc', 'Auditorium 11')).toBeUndefined();
    expect(findSeatNote([malco], 'malco', null)).toBeUndefined();
    expect(findSeatNote([malco], 'malco', '')).toBeUndefined();
  });

  it('lists layouts first, and the auditoriums without a note once', () => {
    expect(listSeatNotesAt([malco], 'malco').map(({ auditorium }) => auditorium)).toEqual(['11', '2']);
    expect(listWithoutSeatNote([malco], 'malco', ['Auditorium 12', 'Auditorium 11', '3', null, '12', '']))
      .toEqual(['3', '12']);
  });

  it.each([
    ['F, G', 'F', 'Rows F, G (best F)'], ['F', null, 'Row F'], ['rows F to H', null, 'rows F to H'],
  ])('says %j with best row %j as %j', (rows, bestRow, text) => {
    expect(describeRows({ bestRow, rows })).toBe(text);
  });

  it('finds a plan’s theater by name, unless two have it', () => {
    expect(findTheaterNamed([malco], ' malco grill ')).toBe(malco);
    expect(findTheaterNamed([malco], 'Malco')).toBeNull();
    expect(findTheaterNamed([malco, { ...malco, id: 'other' }], 'Malco Grill')).toBeNull();
  });

  it('keeps the order of the server when one is added, changed or removed', () => {
    const added = withSeatNote([malco], malco, note('3'));
    expect(added[0].notes.map(({ auditorium }) => auditorium)).toEqual(['2', '3', '11']);
    expect(withSeatNote(added, malco, { ...note('12'), id: 'n3' })[0].notes.map(({ id }) => id))
      .toEqual(['n2', 'n11', 'n3']);
    expect(withSeatNote([malco], { id: 'amc', name: 'AMC' }, note('1')).map(({ id }) => id)).toEqual(['amc', 'malco']);
    expect(withoutSeatNote(withoutSeatNote([malco], 'n2'), 'n11')).toEqual([]);
  });
});
