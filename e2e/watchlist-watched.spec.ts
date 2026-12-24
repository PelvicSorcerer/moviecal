import { expect, test } from './test-fixtures';
import { createE2EWatchlistMember, E2E_COLLABORATOR_USER } from '../src/lib/e2e/fixtures';

const LIST_ID = 'e2e-shared-watchlist-1';

test('a watched movie leaves every list of that person, and only theirs', async ({
  page,
  seedAuthenticatedSession,
  switchAuthenticatedUser,
}) => {
  await seedAuthenticatedSession({
    personalTmdbIds: [603],
    sharedState: {
      inviteLinks: [],
      memberships: [
        createE2EWatchlistMember({ userId: E2E_COLLABORATOR_USER.id, watchlistId: LIST_ID }),
      ],
    },
    sharedWatchlists: [{ id: LIST_ID, name: 'Friday movie night', tmdbIds: [603, 27205] }],
  });
  const matrix = page.getByRole('heading', { name: 'The Matrix' });
  const rateLink = page.getByRole('link', { name: 'Rate on Letterboxd (The Matrix' });
  const matrixRow = page.getByRole('listitem').filter({ hasText: 'The Matrix' });

  await page.goto(`/watchlist/${LIST_ID}`);
  // The link is only checked, so IMDb is never loaded.
  await expect(matrixRow.getByRole('link', { name: 'IMDb (The Matrix' }))
    .toHaveAttribute('href', '/api/movies/imdb/603?title=The%20Matrix');
  await matrixRow.getByRole('button', { name: 'Mark as watched' }).click();
  await expect(page.getByText('Marked The Matrix as watched.')).toBeVisible();
  await expect(rateLink).toHaveAttribute('href', 'https://letterboxd.com/tmdb/603');
  await expect(rateLink).toHaveAttribute('target', '_blank');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(matrix).toBeVisible();
  await expect(rateLink).toHaveCount(0);

  await matrixRow.getByRole('button', { name: 'Mark as watched' }).click();
  await expect(page.getByText('Marked The Matrix as watched.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inception' })).toBeVisible();
  await expect(matrix).toHaveCount(0);

  await page.goto('/watchlist');
  await expect(page.getByRole('listitem').filter({ hasText: 'My watchlist' }))
    .toContainText('Everything watched');
  await page.getByRole('link', { name: 'My watchlist' }).click();
  await expect(page.getByRole('heading', { name: 'You’ve watched everything here' })).toBeVisible();

  await switchAuthenticatedUser('collaborator');
  await page.goto(`/watchlist/${LIST_ID}`);
  await expect(matrix).toBeVisible();

  await switchAuthenticatedUser('owner');
  await page.goto(`/watchlist/${LIST_ID}`);
  await page.getByRole('button', { name: 'Watched (1)' }).click();
  // The label carries no date: the mark date is not necessarily the viewing date.
  await expect(matrixRow.getByText('Watched', { exact: true })).toBeVisible();
  await expect(matrixRow).not.toContainText(/Watched \w{3} \d/);
  await expect(rateLink).toHaveAttribute('href', 'https://letterboxd.com/tmdb/603');
  await page.getByRole('button', { name: 'Mark as unwatched' }).click();
  await expect(page.getByText('Moved The Matrix back to To watch.')).toBeVisible();
  await page.getByRole('button', { name: 'To watch (2)' }).click();
  await expect(matrix).toBeVisible();
});
