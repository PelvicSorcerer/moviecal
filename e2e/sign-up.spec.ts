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
      await expect(main.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
      await expect(main.getByRole('link', { name: 'Sign in' }))
        .toHaveAttribute('href', '/sign-in?next=%2Fsettings%2Fcalendar');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByLabel('Email').fill('someone.with.a.rather.long.address@a-long-domain-name.example.com');
      await main.getByRole('button', { name: 'Continue with email' }).click();

      await expect(page).toHaveURL('/auth/sign-up/check-email');
      await expect(page).toHaveTitle('Check your email | moviecal');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Check your email');
      await expect(main).toContainText('someone.with.a.rather.long.address@a-long-domain-name.example.com');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByRole('button', { name: 'Send it again' }).click();
      await expect(main.getByRole('status')).toContainText('one email a minute');

      await page.goto('/auth/sign-up/confirm?next=%2Fsettings%2Fcalendar');
      await expect(main.getByRole('alert')).toContainText('That link no longer works');

      await page.goto('/auth/sign-up/confirm?next=%2Fsettings%2Fcalendar&token_hash=one-time');
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Choose a password');
      expect(await fitsTheScreen()).toBe(true);

      await main.getByLabel('Password', { exact: true }).fill('short');
      await main.getByRole('button', { name: 'Create my account' }).click();
      // The browser stops a short password before it is sent.
      await expect(main.getByRole('heading', { level: 1 })).toHaveText('Choose a password');

      await main.getByLabel('Password', { exact: true }).fill('long enough');
      await main.getByRole('button', { name: 'Create my account' }).click();
      await expect(page).toHaveURL('/settings/calendar');
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    });
  });
}

test.describe('creating an account from the iPhone app', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Version/26.1 Mobile/15E148 Safari/604.1',
  });

  test('ends with a way back to the app, on the iPhone and on a computer', async ({ page, browser, baseURL }) => {
    const main = page.getByRole('main');

    // What the app opens.
    await page.goto('/sign-up');
    await main.getByLabel('Email').fill('someone@example.com');
    await main.getByRole('button', { name: 'Continue with email' }).click();
    await expect(page).toHaveURL('/auth/sign-up/check-email');
    await expect(main.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/sign-in?next=%2Fopen-app');

    const emailedLink = '/auth/sign-up/confirm?next=%2Fopen-app&token_hash=one-time';

    await page.goto(emailedLink);
    await main.getByLabel('Password', { exact: true }).fill('long enough');
    await main.getByRole('button', { name: 'Create my account' }).click();
    await expect(page).toHaveURL('/open-app');
    await expect(main.getByRole('heading', { level: 1 })).toHaveText('Your account is ready');
    await expect(main.getByRole('link', { name: 'Open MovieCal' }))
      .toHaveAttribute('href', /^com\.googleusercontent\.apps\.[\w-]+:\/\/open$/);
    expect(await page.evaluate(() => (
      document.documentElement.scrollWidth <= document.documentElement.clientWidth
    ))).toBe(true);

    const computer = await browser.newContext({ baseURL, userAgent: undefined, viewport: { width: 1280, height: 900 } });
    const other = await computer.newPage();

    await other.goto(emailedLink);
    await other.getByLabel('Password', { exact: true }).fill('long enough');
    await other.getByRole('button', { name: 'Create my account' }).click();
    await expect(other).toHaveURL('/open-app');
    await expect(other.getByRole('main')).toContainText('on your iPhone or iPad');
    await expect(other.getByRole('link', { name: 'Open MovieCal' })).toHaveCount(0);
    await computer.close();
  });
});

test('a link that no longer works is explained in another browser', async ({ page }) => {
  await page.goto('/auth/sign-up/confirm?next=%2Fsettings%2Fcalendar');

  await expect(page).toHaveURL('/sign-in?error=confirm-link-expired&next=%2Fsettings%2Fcalendar');
  await expect(page.getByRole('main').getByRole('alert')).toContainText('already used or is too old');
});

test('a problem with a password is explained in plain words', async ({ page }) => {
  await page.goto('/auth/sign-up/confirm?token_hash=one-time&error=leaked-password');

  await expect(page.getByRole('main').getByRole('alert')).toContainText('has appeared in a data leak');
});

test('the check-your-email page needs a sign-up', async ({ page }) => {
  await page.goto('/auth/sign-up/check-email');

  await expect(page).toHaveURL('/sign-up');
});
