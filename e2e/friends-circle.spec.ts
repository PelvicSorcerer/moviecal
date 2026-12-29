import type { Page } from '@playwright/test';

import { E2E_COLLABORATOR_USER, E2E_FRIENDS_COOKIE, E2E_USER } from '../src/lib/e2e/fixtures';
import type { E2EFriendsState } from '../src/lib/e2e/friends';
import { expect, test } from './test-fixtures';

const CIRCLE = '00000000-0000-4000-8000-000000000694';
const FAMILY = '00000000-0000-4000-8000-000000000695';
const FRIDAY = '00000000-0000-4000-8000-000000000001';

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
  await expect(page).toHaveURL(/\/friends\/circles\/[\w-]{36}$/);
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
  const state: E2EFriendsState = {
    circles: [{
      id: CIRCLE,
      invite: null,
      members: [{ id: 'member-ana', joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana', userId: E2E_USER.id }],
      name: 'Film club',
    }],
  };
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ sharedWatchlists: [{ id: FRIDAY, name: 'Friday movie night' }] });
  await context.addCookies([{
    name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  // An old link still arrives, at the part it names.
  await page.goto('/friends/circle#lists-that-count');
  await expect(page).toHaveURL(`/friends/circles/${CIRCLE}#lists-that-count`);
  await expect(page.getByText('Always compared')).toBeVisible();
  const friday = page.getByRole('switch', { name: 'Friday movie night' });
  await expect(friday).not.toBeChecked();
  const saved = page.waitForResponse(`**/api/friends/circles/${CIRCLE}/lists/${FRIDAY}`);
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
      id: CIRCLE,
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

  await page.goto(`/friends/circles/${CIRCLE}`);
  await expect(page.getByText('To invite someone, ask Ana.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('button')).toHaveText(['Change your name', 'Leave circle']);
  expect(await page.content()).not.toContain(E2E_USER.email);
  expect((await page.request.post(`/api/friends/circles/${CIRCLE}/invite`)).status()).toBe(403);
});

test('everything on a circle’s page changes only that circle', async ({
  baseURL, context, page, seedAuthenticatedSession,
}) => {
  const people = (prefix: string, ana: string, ben: string, day: string) => [
    { id: `${prefix}-ana`, joinedAt: `2026-12-${day}T00:00:00.000Z`, name: ana, userId: E2E_USER.id },
    { id: `${prefix}-ben`, joinedAt: `2026-12-${day}T01:00:00.000Z`, name: ben, userId: E2E_COLLABORATOR_USER.id },
  ];
  const state: E2EFriendsState = {
    circles: [
      { id: CIRCLE, invite: null, members: people('club', 'Ana', 'Ben', '26'), name: 'Film club' },
      { id: FAMILY, invite: null, members: people('family', 'Mum', 'Son', '27'), name: 'Family' },
    ],
  };
  const readCircle = async (id: string) => {
    const [{ value }] = (await context.cookies()).filter(({ name }) => name === E2E_FRIENDS_COOKIE);
    const { circles, counted }: E2EFriendsState = JSON.parse(decodeURIComponent(value));

    return { circle: circles.find((each) => each.id === id), counted };
  };
  await page.setViewportSize({ width: 375, height: 800 });
  await seedAuthenticatedSession({ sharedWatchlists: [{ id: FRIDAY, name: 'Friday movie night' }] });
  await context.addCookies([{
    name: E2E_FRIENDS_COOKIE, value: JSON.stringify(state), url: baseURL, httpOnly: true, sameSite: 'Lax',
  }]);

  await page.goto('/friends');
  await expect(page.getByRole('heading', { name: 'Your circles' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: /^(Film club|Family)/ })).toHaveText([/Film club/, /Family/]);
  expect(await fitsTheScreen(page)).toBe(true);
  await page.getByRole('link', { name: 'Family' }).click();
  await expect(page).toHaveURL(`/friends/circles/${FAMILY}`);

  await page.getByRole('button', { name: 'Rename circle' }).click();
  await page.getByLabel('Circle’s name').fill('The family');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('The family');
  await page.getByRole('button', { name: 'Create invite link' }).click();
  await expect(page.getByLabel('Your new invite link')).toBeVisible();
  const friday = page.getByRole('switch', { name: 'Friday movie night' });
  const saved = page.waitForResponse(`**/api/friends/circles/${FAMILY}/lists/${FRIDAY}`);
  await friday.click();
  expect((await saved).status()).toBe(204);
  await expect.poll(async () => (await readCircle(FAMILY)).counted)
    .toEqual([{ memberId: 'family-ana', watchlistId: FRIDAY }]);
  await page.getByRole('button', { name: 'Remove Son' }).click();
  await page.getByRole('button', { name: 'Yes, remove' }).click();
  await expect(page.getByText(/^Son is no longer in the circle\./)).toBeVisible();

  await page.goto(`/friends/circles/${CIRCLE}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Film club');
  await expect(page.getByRole('listitem').filter({ hasText: 'Ben' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create invite link' })).toBeVisible();
  await expect(friday).not.toBeChecked();

  await page.goto(`/friends/circles/${FAMILY}`);
  await page.getByRole('button', { name: 'Leave circle' }).click();
  await page.getByRole('button', { name: 'Yes, leave' }).click();
  await expect(page.getByText('You left the circle.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your circle', exact: true })).toBeVisible();
  expect((await readCircle(CIRCLE)).circle).toEqual(state.circles[0]);

  // One they left and one that never was look the same.
  for (const id of [FAMILY, '00000000-0000-4000-8000-00000000dead', 'nothing']) {
    await page.goto(`/friends/circles/${id}`);
    await expect(page).toHaveURL('/friends?notice=gone');
    await expect(page.getByText('You’re not in that circle.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Film club' })).toBeVisible();
  }
});
