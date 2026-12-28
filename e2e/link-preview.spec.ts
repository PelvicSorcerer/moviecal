import type { APIRequestContext } from '@playwright/test';

import { expect, test } from './test-fixtures';

// `next dev` always names its own address here instead of the public one.
const PICTURE = /^https?:\/\/[^/]+\/opengraph-image\.png/;
const TOKEN = 'link-preview-test-token';

/** The page as Messages and other apps fetch it: signed out, without scripts. */
async function readPreview(request: APIRequestContext, path: string) {
  const response = await request.get(path, {
    headers: { 'user-agent': 'facebookexternalhit/1.1 Facebot Twitterbot/1.0' },
  });
  const head = (await response.text()).split('</head>')[0];
  const tags = [...head.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)"/g)]
    .map(([, name, content]) => [name, content] as const);

  return Object.fromEntries(tags);
}

test('a shared link shows the site’s preview, with a picture anyone can load', async ({ request }) => {
  const preview = await readPreview(request, '/');

  expect(preview).toMatchObject({
    'og:title': 'moviecal: movies to see, with friends',
    'og:description': 'Keep movie watchlists, share them with friends, and get release dates in your calendar.',
    'og:image': expect.stringMatching(PICTURE),
    'og:image:width': '1200',
    'og:image:height': '630',
    'twitter:card': 'summary_large_image',
  });

  const { pathname, search } = new URL(preview['og:image']);
  const picture = await request.get(pathname + search);
  expect(picture.status()).toBe(200);
  expect(picture.headers()['content-type']).toBe('image/png');
});

test('a movie’s link shows its title and poster', async ({ request }) => {
  const preview = await readPreview(request, '/movies/603');

  expect(preview).toMatchObject({
    'og:title': 'The Matrix',
    'og:image': 'https://image.tmdb.org/t/p/w500/matrix.jpg',
    'twitter:card': 'summary',
  });
});

test('an invite link shows only the site’s preview', async ({ request }) => {
  const home = await readPreview(request, '/');

  // A list's invite leads someone signed out to the sign-in page.
  for (const path of [`/friends/join/${TOKEN}`, `/watchlist/invite/${TOKEN}`]) {
    const preview = await readPreview(request, path);

    expect(preview).toEqual(home);
    expect(JSON.stringify(preview)).not.toContain(TOKEN);
  }

});
