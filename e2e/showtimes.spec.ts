import { expect, test } from './test-fixtures';

test('a movie in theaters shows nearby times that link to booking', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await seedAuthenticatedSession({ personalTmdbIds: [603, 27205] });
  // Inception has just come out; The Matrix left theaters years ago.
  await page.clock.setFixedTime(new Date('2010-07-20T18:00:00Z'));
  await page.goto('/watchlist/e2e-personal-watchlist?sort=title');

  const inception = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Inception' }),
  });
  await expect(page.getByRole('button', { name: 'Showtimes' })).toHaveCount(1);
  await inception.getByRole('button', { name: 'Showtimes' }).click();
  await inception.getByLabel('ZIP code').fill('00000');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  await expect(inception.getByText('We couldn’t find ZIP code 00000.')).toBeVisible();

  await inception.getByRole('button', { name: 'Change ZIP' }).click();
  await inception.getByLabel('ZIP code').fill('66062');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  // The link is only checked, so AMC is never loaded.
  await expect(inception.getByRole('link', { name: '1:15 PM (Inception at AMC Test Town 12' }))
    .toHaveAttribute('href', 'https://www.amctheatres.com/showtimes/101');
  await expect(inception.getByRole('link', { name: 'Get tickets at Malco Test Cinema Grill' }))
    .toHaveAttribute('href', 'https://go.api-cinema.com/c/test');

  // Nothing near this one, so the closest theater farther off is offered.
  await inception.getByRole('button', { name: 'Change ZIP' }).click();
  await inception.getByLabel('ZIP code').fill('72712');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  await expect(inception.getByText('No showtimes found within 30 miles of 72712')).toBeVisible();
  await expect(inception.getByText('70.3 miles away')).toBeVisible();
  await inception.getByRole('button', { name: 'Change ZIP' }).click();
  await inception.getByLabel('ZIP code').fill('66062');
  await inception.getByRole('button', { name: 'Find theaters' }).click();
  await expect(inception.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();

  await page.reload();
  await inception.getByRole('button', { name: 'Showtimes' }).click();
  await expect(inception.getByRole('heading', { name: 'AMC Test Town 12' })).toBeVisible();
  await inception.getByRole('button', { name: 'Hide showtimes' }).click();
  await expect(inception.getByRole('heading', { name: 'AMC Test Town 12' })).toHaveCount(0);
});
