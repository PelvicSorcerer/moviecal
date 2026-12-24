import { expect, test } from './test-fixtures';

for (const width of [390, 1280]) {
  test.describe(`creating an account at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test('someone new signs up, asks for another email, and confirms', async ({ page }) => {
      const main = page.getByRole('main');
      const fitsTheScreen = () => page.evaluate(() => (
        document.documentElement.scrollWidth <= document.documentElement.clientWidth
      ));

      await page.goto('/sign-in?next=%2Fsettings%2Fcalendar');
      await main.getByRole('link', { name: 'Create an account' }).click();

      await expect(page).toHaveURL('/sign-up?next=%2Fsettings%2Fcalendar');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Create your account');
      await expect(main.getByRole('button', { name: 'Continue with Apple' })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Sign in' }))
        .toHaveAttribute('href', '/sign-in?next=%2Fsettings%2Fcalendar');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByLabel('Email').fill('someone.with.a.rather.long.address@a-long-domain-name.example.com');
      await main.getByLabel('Password').fill('short');
      await main.getByRole('button', { name: 'Create account' }).click();
      // The browser stops a short password before it is sent.
      await expect(page).toHaveURL('/sign-up?next=%2Fsettings%2Fcalendar');

      await main.getByLabel('Password').fill('long enough');
      await main.getByRole('button', { name: 'Create account' }).click();

      await expect(page).toHaveURL('/auth/sign-up/check-email');
      await expect(page).toHaveTitle('Check your email | moviecal');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Check your email');
      await expect(main).toContainText('someone.with.a.rather.long.address@a-long-domain-name.example.com');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByRole('button', { name: 'Send it again' }).click();
      await expect(main.getByRole('status')).toContainText('one email a minute');

      await page.goto('/auth/sign-up/confirm?next=%2Fsettings%2Fcalendar&error_code=otp_expired');
      await expect(main.getByRole('alert')).toContainText('That link no longer works');

      await page.goto('/auth/sign-up/confirm?next=%2Fsettings%2Fcalendar&code=one-time');
      await expect(page).toHaveURL('/settings/calendar');
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    });
  });
}

test('a link opened in another browser confirms the address and asks to sign in', async ({ page }) => {
  await page.goto('/auth/sign-up/confirm?next=%2Fsettings%2Fcalendar&code=one-time');

  await expect(page).toHaveURL('/sign-in?confirmed=1&next=%2Fsettings%2Fcalendar');
  await expect(page.getByRole('main').getByRole('status')).toContainText('Your email address is confirmed');
});

test('a problem with a sign-up is explained in plain words', async ({ page }) => {
  await page.goto('/sign-up?error=leaked-password');

  await expect(page.getByRole('main').getByRole('alert')).toContainText('has appeared in a data leak');
});

test('the check-your-email page needs a sign-up', async ({ page }) => {
  await page.goto('/auth/sign-up/check-email');

  await expect(page).toHaveURL('/sign-up');
});
