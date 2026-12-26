import { E2E_COLLABORATOR_USER } from '../src/lib/e2e/fixtures';
import { expect, test } from './test-fixtures';

test('someone can read what happens, cancel, and then delete their account', async ({
  page,
  seedAuthenticatedSession,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({
    sharedWatchlists: [
      { id: 'family', name: 'Family' },
      { id: 'just-me', name: 'Just me' },
    ],
    sharedState: {
      inviteLinks: [],
      memberships: [{
        acceptedAt: '2026-01-01T00:00:00.000Z',
        id: 'membership-1',
        invitedByUserId: null,
        role: 'editor',
        userId: E2E_COLLABORATOR_USER.id,
        watchlistId: 'family',
      }],
    },
  });

  // Invite pages hide their address, which must not carry over and make the
  // delete form look like it came from somewhere else.
  await page.goto('/watchlist/invite/invalid-invite');
  await page.getByRole('banner').getByRole('link', { name: 'Account' }).click();
  await expect(page).toHaveURL('/settings/account');
  await expect(page.getByRole('main').getByText('e2e@example.com')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Family' })).toContainText('friend@example.com');
  await expect(page.getByRole('listitem').filter({ hasText: 'Just me' })).toContainText('is deleted');

  const open = page.getByRole('button', { name: 'Delete account' });

  await open.press('Enter');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  expect(await page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ))).toBe(true);
  await page.keyboard.press('Enter');
  await expect(open).toBeFocused();
  await expect(page.getByRole('button', { name: 'Yes, delete my account' })).toHaveCount(0);

  await open.press('Enter');
  await page.getByRole('button', { name: 'Yes, delete my account' }).press('Enter');

  await expect(page).toHaveURL(/\/account-deleted\?/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your account was deleted');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible();

  await page.goto('/settings/account');
  await expect(page).toHaveURL('/sign-in?next=%2Fsettings%2Faccount');
});
