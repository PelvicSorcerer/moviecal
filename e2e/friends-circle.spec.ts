import type { Page } from '@playwright/test';

import { E2E_COLLABORATOR_USER, E2E_FRIENDS_COOKIE, E2E_USER } from '../src/lib/e2e/fixtures';
import type { E2EFriendsState } from '../src/lib/e2e/friends';
import { expect, test } from './test-fixtures';

const fitsTheScreen = (page: Page) => page.evaluate(() => (
  document.documentElement.scrollWidth <= document.documentElement.clientWidth
));

test('someone can start a circle, invite, rename and leave', async ({ page, seedAuthenticatedSession }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession();
  await page.goto('/');
  await page.getByRole('navigation').getByRole('link', { name: 'Friends' }).click();
  await expect(page).toHaveURL('/friends');
  await expect(page.getByText('Movies you want to see that they do too')).toBeVisible();
  expect(await fitsTheScreen(page)).toBe(true);

  await page.getByLabel('Circle’s name').fill('Film club');
  await page.getByLabel('Your name').fill('Ana');
  await page.getByRole('button', { name: 'Start circle' }).click();
  await page.getByRole('link', { name: 'Film club' }).click();
  await expect(page).toHaveURL('/friends/circle');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText('In charge');

  await page.getByRole('button', { name: 'Create invite link' }).click();
  await expect(page.getByLabel('Your new invite link')).toHaveValue(/\/friends\/join\/[\w-]+$/);
  await expect(page.getByRole('button', { name: 'Copy link' })).toBeFocused();
  expect(await fitsTheScreen(page)).toBe(true);
  await page.reload();
  await expect(page.getByLabel('Your new invite link')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create invite link' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Replace invite link' }).click();
  await page.getByRole('button', { name: 'Make new link' }).click();
  await expect(page.getByText('The old one no longer works.')).toBeVisible();

  await page.getByRole('button', { name: 'Rename circle' }).click();
  await page.getByLabel('Circle’s name').fill('Movie club');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Movie club');
  await expect(page.getByRole('button', { name: 'Rename circle' })).toBeFocused();
  await page.getByRole('button', { name: 'Change your name' }).click();
  await page.getByLabel('Your name').fill('Annie');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Your name was changed.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Movie club');
  await expect(page.getByRole('listitem').filter({ hasText: 'Annie' })).toBeVisible();

  await page.getByRole('button', { name: 'Leave circle' }).click();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.getByRole('button', { name: 'Yes, leave' }).click();
  await expect(page.getByText('You left the circle.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start circle' })).toBeVisible();
  await page.goto('/friends/circle');
  await expect(page).toHaveURL('/friends');
});

test('someone can choose which shared lists to compare', async ({ context, baseURL, page, seedAuthenticatedSession }) => {
  const id = '00000000-0000-4000-8000-000000000001';
  const state: E2EFriendsState = {
    circles: [{
      id: 'circle-1',
      invite: null,
      members: [{ id: 'member-ana', joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana', userId: E2E_USER.id }],
      name: 'Film club',
    }],
  };
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ sharedWatchlists: [{ id, name: 'Friday movie night' }] });
  await context.addCookies([{
    name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/friends/circle');
  await expect(page.getByText('Always compared')).toBeVisible();
  const friday = page.getByRole('switch', { name: 'Friday movie night' });
  await expect(friday).not.toBeChecked();
  const saved = page.waitForResponse(`**/api/friends/lists/${id}`);
  await friday.click();
  expect((await saved).status()).toBe(204);
  expect(await fitsTheScreen(page)).toBe(true);
  await page.reload();
  await expect(friday).toBeChecked();
});

test('someone not in charge sees who is, and can’t invite, rename or remove', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const state: E2EFriendsState = {
    circles: [{
      id: 'circle-1',
      invite: null,
      members: [
        { id: 'member-ana', joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana', userId: E2E_USER.id },
        { id: 'member-ben', joinedAt: '2026-12-28T00:00:00.000Z', name: 'Ben', userId: E2E_COLLABORATOR_USER.id },
      ],
      name: 'Film club',
    }],
  };
  await seedAuthenticatedSession({ user: 'collaborator' });
  await context.addCookies([{
    name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/friends/circle');
  await expect(page.getByText('To invite someone, ask Ana.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('button')).toHaveText(['Change your name', 'Leave circle']);
  expect(await page.content()).not.toContain(E2E_USER.email);
  expect((await page.request.post('/api/friends/invite')).status()).toBe(403);
});
