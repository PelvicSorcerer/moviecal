import type { Page } from '@playwright/test';

import { expect, test } from './test-fixtures';

const TOKEN = 'made-up-token-for-tests';
const INVITE_PATH = `/friends/join/${TOKEN}`;
const HEADING = 'You’re invited to a friends circle';

const mainText = (page: Page) => page.locator('main').innerText();

test('a friends invite opens signed out, and its link can be copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  const response = await page.goto(INVITE_PATH);

  expect(response?.status()).toBe(200);
  expect(response?.headers()['referrer-policy']).toBe('no-referrer');
  expect(response?.headers()['x-robots-tag']).toBe('noindex, nofollow');
  await expect(page).toHaveURL(INVITE_PATH);
  await expect(page.getByRole('heading', { level: 1, name: HEADING })).toBeVisible();
  await expect(page).toHaveTitle('Friends circle invite | moviecal');
  await expect(page.getByText('Movies you want to see that they do too', { exact: true })).toBeVisible();
  await expect(page.locator('main')).toContainText('plus any shared list you choose to count');
  await expect(page.locator('body')).not.toContainText(TOKEN, { useInnerText: true });

  await page.getByRole('button', { name: 'Copy invite link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  const { origin } = new URL(page.url());
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}${INVITE_PATH}`);
  expect(requests.filter((url) => new URL(url).origin !== origin)).toEqual([]);
});

test('the page is the same for any link', async ({ page }) => {
  await page.goto(INVITE_PATH);
  const text = await mainText(page);

  for (const token of ['another-made-up-token', 'short']) {
    await page.goto(`/friends/join/${token}`);
    expect(await mainText(page)).toBe(text);
  }
});

test('it opens signed in, on a phone, without scrolling sideways', async ({ page, seedAuthenticatedSession }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await seedAuthenticatedSession();
  await page.goto(INVITE_PATH);

  await expect(page.getByRole('heading', { level: 1, name: HEADING })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
