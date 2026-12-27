import { expect, test } from './test-fixtures';

const PROTECTED_ROUTES = ['/watchlist', '/settings/calendar'] as const;

test.describe('auth and session smoke', () => {
  test('signed-out visitors are redirected from protected routes', async ({
    assertRedirectsToSignIn,
  }) => {
    for (const protectedPath of PROTECTED_ROUTES) {
      await assertRedirectsToSignIn(protectedPath);
    }
  });

  test('a failed sign-in explains the problem in plain words', async ({ page }) => {
    await page.goto('/sign-in?next=%2Fsettings%2Fcalendar');
    await page.getByLabel('Email').fill('e2e@example.com');
    await page.getByLabel('Password', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page).toHaveURL('/sign-in?error=invalid-credentials&next=%2Fsettings%2Fcalendar');
    await expect(page.getByRole('main').getByRole('alert'))
      .toHaveText('That email and password didn’t match. Check them and try again.');
    await expect(page.getByRole('main')).not.toContainText(/supabase|credentials|test account/i);
  });

  test('stubbed sign-in reaches the intended protected route without live credentials', async ({
    page,
    signInAsTestUser,
  }) => {
    await signInAsTestUser('/settings/calendar');

    await expect(page).toHaveURL('/settings/calendar');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Calendar', exact: true }),
    ).toBeVisible();
  });

  test('continuing with Apple returns to the intended page', async ({ page }) => {
    await page.goto('/sign-in?next=%2Fsettings%2Fcalendar');
    await page.getByRole('button', { name: 'Continue with Apple' }).click();

    await expect(page).toHaveURL('/settings/calendar');
  });

  test('continuing with Google returns to the intended page', async ({ page }) => {
    await page.goto('/sign-in?next=%2Fsettings%2Fcalendar');
    await page.getByRole('button', { name: 'Continue with Google' }).click();

    await expect(page).toHaveURL('/settings/calendar');
  });

  test('someone who only uses Apple can connect Google through it', async ({ baseURL, context, page }) => {
    await context.addCookies([{
      name: 'moviecal-google-new',
      value: encodeURIComponent(JSON.stringify({
        refreshToken: 'e2e-refresh-token',
        nextPath: '/settings/calendar',
      })),
      url: `${baseURL}/auth`,
    }]);
    await page.goto('/auth/google/new');
    await expect(page.getByText('No moviecal account uses this Google account yet.')).toBeVisible();
    await page.getByRole('link', { name: 'Connect my existing account' }).click();

    await expect(page.getByRole('heading', { level: 1, name: 'Connect Google to your account' }))
      .toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue with Apple' }).click();

    await expect(page).toHaveURL('/settings/calendar');
  });

  test('an Apple account that is not connected can be connected by signing in', async ({ page }) => {
    await page.goto('/sign-in?error=apple-not-connected&next=%2Fsettings%2Fcalendar&connect=apple');

    await expect(page.getByRole('main').getByRole('status'))
      .toContainText('This Apple account isn’t connected yet');
    await page.getByLabel('Email').fill('e2e@example.com');
    await page.getByLabel('Password', { exact: true }).fill('password123');
    await page.getByRole('button', { name: 'Sign in and connect Apple' }).click();

    await expect(page).toHaveURL('/settings/calendar');
  });

  test.describe('with an Apple account that is new to moviecal', () => {
    test.beforeEach(async ({ baseURL, context, page }) => {
      await context.addCookies([{
        name: 'moviecal-apple-new',
        value: encodeURIComponent(JSON.stringify({
          refreshToken: 'e2e-refresh-token',
          nextPath: '/settings/calendar',
        })),
        url: `${baseURL}/auth`,
      }]);
      await page.goto('/auth/apple/new');
      await expect(page.getByRole('heading', { level: 1, name: 'Is this your first time here?' }))
        .toBeVisible();
    });

    test('someone new creates an account', async ({ page }) => {
      await page.getByRole('button', { name: 'Create my account' }).click();

      await expect(page).toHaveURL('/settings/calendar');
    });

    test('someone with an account connects Apple to it', async ({ page }) => {
      await page.getByRole('link', { name: 'Connect my existing account' }).click();

      await expect(page.getByRole('heading', { level: 1, name: 'Connect Apple to your account' }))
        .toBeVisible();
      await page.getByLabel('Email').fill('e2e@example.com');
      await page.getByLabel('Password', { exact: true }).fill('password123');
      await page.getByRole('button', { name: 'Sign in and connect Apple' }).click();

      await expect(page).toHaveURL('/settings/calendar');
    });
  });

  test('seeded authenticated sessions can open protected routes directly', async ({
    page,
    seedAuthenticatedSession,
  }) => {
    await seedAuthenticatedSession();

    for (const protectedPath of PROTECTED_ROUTES) {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(protectedPath);
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    }
  });

  test('authenticated sessions persist across key app routes', async ({
    page,
    seedAuthenticatedSession,
  }) => {
    await seedAuthenticatedSession();

    await page.goto('/watchlist');
    await expect(page.getByText('e2e@example.com').first()).toBeVisible();

    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Search', exact: true }).click();
    await expect(page).toHaveURL('/search');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();

    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Calendar', exact: true }).click();
    await expect(page).toHaveURL('/settings/calendar');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Calendar', exact: true }),
    ).toBeVisible();
  });

  test('sign-out clears the session and re-protects app routes', async ({
    page,
    seedAuthenticatedSession,
    signOutAsTestUser,
    assertRedirectsToSignIn,
  }) => {
    await seedAuthenticatedSession();
    await page.goto('/watchlist');
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();

    await signOutAsTestUser();

    await expect(page).toHaveURL('/sign-in');
    await expect(
      page.getByRole('heading', { name: 'Sign in to moviecal' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();

    for (const protectedPath of PROTECTED_ROUTES) {
      await assertRedirectsToSignIn(protectedPath);
    }
  });
});
