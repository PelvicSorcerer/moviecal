import { beforeEach, expect, it, vi } from 'vitest';

import { GET } from '../src/app/api/movies/[tmdbId]/route';
import { RATE_LIMITED } from '../src/lib/api/rate-limit';
import {
  getMoviePageDetails, TMDbEnvironmentError, TMDbRequestError, type MoviePageDetails,
} from '../src/lib/tmdb/client';

vi.mock('../src/lib/tmdb/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/tmdb/client')>(),
  getMoviePageDetails: vi.fn(),
}));

const details = vi.mocked(getMoviePageDetails);
const read = (tmdbId: string) => GET(new Request(`http://localhost/api/movies/${tmdbId}`), {
  params: Promise.resolve({ tmdbId }),
});

beforeEach(() => {
  details.mockReset();
});

it('gives the details of a movie to anyone', async () => {
  const movie = { title: 'Inception', tmdbId: 27205 } as MoviePageDetails;
  details.mockResolvedValue(movie);

  const response = await read('27205');

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ movie });
  expect(details).toHaveBeenCalledWith(27205);
});

it.each(['abc', '0', '-1', '1.5', '99999999999'])('rejects the id %s', async (tmdbId) => {
  expect((await read(tmdbId)).status).toBe(400);
  expect(details).not.toHaveBeenCalled();
});

it.each([
  [new TMDbRequestError('Not found.', 404), 404, undefined],
  [new TMDbRequestError('Too many.', 503, RATE_LIMITED), 503, RATE_LIMITED],
  [new TMDbEnvironmentError('No key.'), 503, undefined],
])('says why it failed: %s', async (error, status, code) => {
  details.mockRejectedValue(error);

  const response = await read('27205');

  expect(response.status).toBe(status);
  expect((await response.json()).code).toBe(code);
});
