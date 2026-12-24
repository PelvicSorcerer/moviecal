import { expect, test } from './test-fixtures';

for (const width of [390, 1280]) {
  test.describe(`resetting a password at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('someone asks for a link and chooses a new password', async ({ page }) => {
      const main = page.getByRole('main');
      const fitsTheScreen = () => page.evaluate(() => (
        document.documentElement.scrollWidth <= document.documentElement.clientWidth
      ));

      await page.goto('/sign-in?next=%2Fsettings%2Fcalendar');
      await main.getByRole('link', { name: 'Forgot your password?' }).click();

      await expect(page).toHaveURL('/forgot-password?next=%2Fsettings%2Fcalendar');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Forgot your password?');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByLabel('Email').fill('someone.with.a.rather.long.address@a-long-domain-name.example.com');
      await main.getByRole('button', { name: 'Email me a link' }).click();

      await expect(page).toHaveURL('/auth/reset-password/check-email');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Check your email');
      await expect(main).toContainText('If there is a moviecal account');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByRole('button', { name: 'Send it again' }).click();
      await expect(main.getByRole('status')).toContainText('one email a minute');

      await page.goto('/auth/reset-password/confirm?next=%2Fsettings%2Fcalendar');
      await expect(main.getByRole('alert')).toContainText('That link no longer works');

      await page.goto('/auth/reset-password/confirm?next=%2Fsettings%2Fcalendar&token_hash=one-time');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Choose a new password');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByLabel('New password').fill('long enough');
      await main.getByRole('button', { name: 'Save password' }).click();
      await expect(page).toHaveURL('/settings/calendar');
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    });
  });
}

test('a used link offers a new one in another browser', async ({ page }) => {
  await page.goto('/auth/reset-password/confirm');

  await expect(page).toHaveURL('/forgot-password?notice=expired&next=%2Fwatchlist');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('That link no longer works');
});
