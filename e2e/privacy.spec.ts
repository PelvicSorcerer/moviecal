import { expect, test } from './test-fixtures';

for (const signedIn of [false, true]) {
  test(`the footer opens the privacy policy when signed ${signedIn ? 'in' : 'out'}`, async ({
    page,
    seedAuthenticatedSession,
  }) => {
    if (signedIn) await seedAuthenticatedSession();
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/');
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' }).click();

    await expect(page).toHaveURL('/privacy');
    await expect(page).toHaveTitle('Privacy policy | moviecal');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy policy');
    await expect(page.getByRole('banner').getByRole(
      signedIn ? 'button' : 'link',
      { name: signedIn ? 'Sign out' : 'Sign in' },
    )).toBeVisible();
    expect(await page.evaluate(() => (
      document.documentElement.scrollWidth <= document.documentElement.clientWidth
    ))).toBe(true);
  });
}

test('the privacy policy says when a shared list is compared with friends’ lists', async ({ page }) => {
  await page.goto('/privacy');

  await expect(page.locator('main')).toContainText('A shared list is compared only if you turn it on, separately for each circle.');
  await expect(page.locator('main')).toContainText('Leaving that circle or the list ends it.');
  await expect(page.locator('main')).toContainText('We do not tell friends in one that you are in another');
  await expect(page.locator('main')).not.toContainText('shared lists do not count');
});

test('the privacy policy says what happens to a home ZIP code and a location', async ({ page }) => {
  await page.goto('/privacy');

  await expect(page.locator('main')).toContainText('If you save a home ZIP code: that ZIP code, with your account. Only you can see it.');
  await expect(page.locator('main')).toContainText('We do not save it with your account unless you choose to save it as your home ZIP code.');
  await expect(page.locator('main')).toContainText('We do not keep your location.');
  await expect(page.locator('main')).toContainText('Those requests have only the first two or three digits of ZIP codes and the date');
});
