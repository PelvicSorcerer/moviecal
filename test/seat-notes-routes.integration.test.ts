/**
 * MOV-793: every answer of the seat notes routes, for the app and the website, down to
 * the requests they make.
 *
 * Lane: integration (npm run lane:integration)
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as webNotes from '../src/app/api/seat-notes/route';
import * as webNote from '../src/app/api/seat-notes/[noteId]/route';
import * as appNotes from '../src/app/api/v1/seat-notes/route';
import * as appNote from '../src/app/api/v1/seat-notes/[noteId]/route';

const ANA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const NOTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TOKEN = 'ana-token';
const BEARER = { authorization: `Bearer ${TOKEN}` };
const COOKIES = { cookie: `moviecal-access-token=${TOKEN}; moviecal-refresh-token=ana-refresh` };

const FIELDS = { auditorium: 'Auditorium 11', bestRow: 'Row-F', layout: 'Curved-aisle', rows: 'Rows-FG' };
const SENT = { ...FIELDS, theaterId: 'api-cinema-123', theaterName: 'Malco-Rogers' };
const ROW = { auditorium: '11', best_row: 'Row-F', id: NOTE, layout: 'Curved-aisle', rows: 'Rows-FG' };
const SAVED = { auditorium: '11', bestRow: 'Row-F', id: NOTE, layout: 'Curved-aisle', rows: 'Rows-FG' };
const FAILED = { body: { error: 'Internal server error.' }, status: 500 };

type Handler = (request: NextRequest, context: { params: Promise<{ noteId: string }> }) => Promise<Response>;

let answer: () => Response;
let calls: { authorization: string | null; body: string; method: string; url: URL }[];
let logs: unknown[][];

beforeEach(() => {
  answer = () => Response.json([]);
  calls = [];
  logs = [];
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  for (const level of ['error', 'warn', 'info', 'log', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(parts));
  }
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const authorization = new Headers(init.headers).get('authorization');

    if (url.pathname.startsWith('/auth/v1/')) {
      return url.pathname === '/auth/v1/user' && authorization === `Bearer ${TOKEN}`
        ? Response.json({ aud: 'authenticated', email: 'ana@example.com', id: ANA })
        : Response.json({ code: 'bad_jwt', message: 'no' }, { status: 403 });
    }

    calls.push({ authorization, body: String(init.body ?? ''), method: init.method ?? 'GET', url });
    return answer();
  });
});

afterEach(() => {
  // Whatever happened in a test, no log and no address has a note, a theater, an
  // auditorium or a token.
  const logged = logs.flat()
    .map((part) => (part instanceof Error ? `${part.stack} ${JSON.stringify(part)}` : JSON.stringify(part)))
    .join('\n');
  for (const secret of ['Row-F', 'Curved-aisle', 'Rows-FG', 'api-cinema-123', 'Malco-Rogers', 'Auditorium 11', TOKEN]) {
    expect(logged).not.toContain(secret);
    for (const { url } of calls) expect(decodeURIComponent(url.href)).not.toContain(secret);
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function send(
  handler: Handler, method: string, headers: Record<string, string>, body?: unknown, noteId = NOTE,
) {
  const response = await handler(new NextRequest('https://moviecal.test/api', {
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    headers,
    method,
  }), { params: Promise.resolve({ noteId }) });
  const text = await response.text();

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const databaseFailure = (code: string, status = 400) => () => Response.json({
  code,
  details: 'Key (theater_id, auditorium)=(api-cinema-123, Auditorium 11) already exists.',
  hint: null,
  message: 'Failing row contains (Malco-Rogers, Curved-aisle, Rows-FG, Row-F).',
}, { status });

describe.each([
  ['the app', appNotes, appNote, BEARER, COOKIES],
  ['the website', webNotes, webNote, COOKIES, BEARER],
] as const)('for %s', (_side, notes, note, signedIn, otherSide) => {
  const every: [string, Handler, unknown][] = [
    ['GET', notes.GET, undefined],
    ['POST', notes.POST, SENT],
    ['PUT', note.PUT, FIELDS],
    ['DELETE', note.DELETE, undefined],
  ];
  const saves = every.slice(1, 3);

  it('needs its own kind of sign-in, and takes no other', async () => {
    for (const [method, handler, body] of every) {
      expect((await send(handler, method, otherSide, body)).status, method).toBe(401);
      expect((await send(handler, method, {}, body)).status, method).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it('reads all of the caller’s own notes by theater, as them', async () => {
    const at = (theater: string, name: string, auditorium: string) => (
      { ...ROW, auditorium, best_row: null, layout: null, theater_id: theater, theater_name: name }
    );
    answer = () => Response.json([
      at('t-2', 'Razorback', '3'), at('t-1', 'Pinnacle', '11'), at('t-1', 'Pinnacle', '2'),
    ]);
    const read = (auditorium: string) => ({ ...SAVED, auditorium, bestRow: null, layout: null });

    expect(await send(notes.GET, 'GET', signedIn)).toEqual({
      body: {
        theaters: [
          { id: 't-1', name: 'Pinnacle', notes: [read('2'), read('11')] },
          { id: 't-2', name: 'Razorback', notes: [read('3')] },
        ],
      },
      status: 200,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].url.pathname).toBe('/rest/v1/seat_notes');
    expect(calls[0].url.searchParams.get('user_id')).toBe(`eq.${ANA}`);
  });

  it('says when there are none', async () => {
    expect(await send(notes.GET, 'GET', signedIn)).toEqual({ body: { theaters: [] }, status: 200 });
  });

  it('saves a note for the caller, whoever the request names, without the word "Auditorium"', async () => {
    answer = () => Response.json(ROW, { status: 201 });

    expect(await send(notes.POST, 'POST', signedIn, { ...SENT, id: BEN, userId: BEN, user_id: BEN }))
      .toEqual({ body: { note: SAVED }, status: 201 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ authorization: `Bearer ${TOKEN}`, method: 'POST' });
    expect(JSON.parse(calls[0].body)).toEqual({
      auditorium: '11', best_row: 'Row-F', layout: 'Curved-aisle', rows: 'Rows-FG',
      theater_id: 'api-cinema-123', theater_name: 'Malco-Rogers', user_id: ANA,
    });
  });

  it('changes only the caller’s own note, and never its theater', async () => {
    answer = () => Response.json([ROW]);

    expect(await send(note.PUT, 'PUT', signedIn, { ...SENT, bestRow: ' ', layout: undefined }, NOTE.toUpperCase()))
      .toEqual({ body: { note: SAVED }, status: 200 });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ authorization: `Bearer ${TOKEN}`, method: 'PATCH' });
    expect(calls[0].url.searchParams.get('id')).toBe(`eq.${NOTE}`);
    expect(calls[0].url.searchParams.get('user_id')).toBe(`eq.${ANA}`);
    expect(JSON.parse(calls[0].body))
      .toEqual({ auditorium: '11', best_row: null, layout: null, rows: 'Rows-FG' });
  });

  it('removes only the caller’s own note, and is safe to repeat', async () => {
    answer = () => new Response(null, { status: 204 });

    for (let round = 0; round < 2; round += 1) {
      expect(await send(note.DELETE, 'DELETE', signedIn)).toEqual({ body: null, status: 204 });
    }
    expect(calls).toHaveLength(2);
    for (const { authorization, method, url } of calls) {
      expect({ authorization, method }).toEqual({ authorization: `Bearer ${TOKEN}`, method: 'DELETE' });
      expect(url.searchParams.get('id')).toBe(`eq.${NOTE}`);
      expect(url.searchParams.get('user_id')).toBe(`eq.${ANA}`);
    }
  });

  it('says when a note to change isn’t there, or is someone else’s', async () => {
    const gone = { body: { error: 'This note isn’t there anymore.' }, status: 404 };

    expect(await send(note.PUT, 'PUT', signedIn, FIELDS)).toEqual(gone);
    calls = [];
    expect(await send(note.PUT, 'PUT', signedIn, FIELDS, 'not-an-id')).toEqual(gone);
    expect(await send(note.DELETE, 'DELETE', signedIn, undefined, 'not-an-id')).toEqual(gone);
    expect(calls).toEqual([]);
  });

  it.each([
    ['no auditorium', { auditorium: undefined }, 'Enter the auditorium.'],
    ['only the word', { auditorium: ' Auditorium ' }, 'Enter the auditorium.'],
    ['a long auditorium', { auditorium: '1'.repeat(41) }, 'The auditorium can have at most 40 characters.'],
    ['a number', { auditorium: 11 }, 'The auditorium must be text.'],
    ['no rows', { rows: '  ' }, 'Enter the rows to buy in.'],
    ['long rows', { rows: 'F'.repeat(101) }, 'The rows can have at most 100 characters.'],
    ['a long best row', { bestRow: 'F'.repeat(41) }, 'The best row can have at most 40 characters.'],
    ['a long layout', { layout: 'x'.repeat(1001) }, 'The seat layout can have at most 1000 characters.'],
  ])('refuses %s, when adding and changing', async (_case, change, error) => {
    for (const [method, handler, body] of saves) {
      expect(await send(handler, method, signedIn, { ...(body as object), ...change }))
        .toEqual({ body: { error }, status: 400 });
    }
    expect(calls).toEqual([]);
  });

  it.each([
    ['no theater', { theaterId: undefined }, 'Choose a theater.'],
    ['a theater id with a space', { theaterId: 'a b' }, 'Choose a theater.'],
    ['no theater name', { theaterName: '' }, 'Choose a theater.'],
    ['a long theater id', { theaterId: 'a'.repeat(101) }, 'The theater’s id can have at most 100 characters.'],
    ['a long theater name', { theaterName: 'a'.repeat(121) }, 'The theater’s name can have at most 120 characters.'],
  ])('refuses to add a note with %s', async (_case, change, error) => {
    expect(await send(notes.POST, 'POST', signedIn, { ...SENT, ...change })).toEqual({ body: { error }, status: 400 });
    expect(calls).toEqual([]);
  });

  it('refuses a body it can’t read', async () => {
    for (const [method, handler] of saves) {
      expect((await send(handler, method, signedIn, '{')).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('counts characters as the database does', async () => {
    answer = () => Response.json([ROW]);
    expect((await send(note.PUT, 'PUT', signedIn, { ...FIELDS, bestRow: '💺'.repeat(40) })).status).toBe(200);
  });

  it.each([
    ['a duplicate', '23505', 409, {
      code: 'duplicate_seat_note', error: 'You already have a note for this auditorium. Change that one instead.',
    }],
    ['a full list', 'MC014', 409, {
      code: 'too_many_seat_notes', error: 'You can save up to 200 auditoriums. Remove one to add another.',
    }],
    ['text the database can’t take', '22P05', 400, { error: 'This note has characters that can’t be saved.' }],
    ['an account deleted meanwhile', '23503', 401, { error: 'Unauthorized.' }],
  ])('has its own answer for %s', async (_case, code, status, body) => {
    answer = databaseFailure(code);

    for (const [method, handler, sent] of saves) {
      expect(await send(handler, method, signedIn, sent)).toEqual({ body, status });
    }
    expect(logs).toEqual([]);
  });

  it('gives away nothing about a database failure', async () => {
    answer = databaseFailure('42501', 403);

    for (const [method, handler, body] of every) {
      expect(await send(handler, method, signedIn, body), method).toEqual(FAILED);
    }
    expect(logs).toHaveLength(4);
  });
});
