import type { Page } from '@playwright/test';

import { expect, test } from './test-fixtures';

const homeRoute = { path: '/', title: 'moviecal' };
const navigationRoutes = [
  { path: '/search', label: 'Search', title: 'Search | moviecal' },
  { path: '/watchlist', label: 'Watchlists', title: 'Watchlists | moviecal' },
  { path: '/friends', label: 'Friends', title: 'Friends | moviecal' },
  { path: '/settings/calendar', label: 'Calendar', title: 'Calendar settings | moviecal' },
];
const routes = [homeRoute, ...navigationRoutes];

async function expectHeaderFits(page: Page, signedIn: boolean) {
  const header = page.getByRole('banner');
  const controls = header.locator('a, button');

  // Signed in, Account sits beside Sign out.
  await expect(controls).toHaveCount(signedIn ? 7 : 6);
  for (const control of await controls.all()) {
    await expect(control).toBeVisible();
    await expect(control).toBeInViewport({ ratio: 1 });
    // Touch targets are at least 44px tall.
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(signedIn
    ? header.getByRole('button', { name: 'Sign out' })
    : header.getByRole('link', { name: 'Sign in' }),
  ).toBeVisible();
  expect(await page.evaluate(() => (
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ))).toBe(true);
}

for (const width of [375, 1280]) {
  test.describe(`site footer at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const signedIn of [false, true]) {
      test(`footer is consistent when signed ${signedIn ? 'in' : 'out'}`, async ({
        page,
        seedAuthenticatedSession,
      }) => {
        if (signedIn) await seedAuthenticatedSession();

        for (const path of [...routes.map((route) => route.path), '/missing-footer-page']) {
          await page.goto(path);
          const footer = page.getByRole('contentinfo');
          await expect(footer).toHaveCount(1);
          await expect(footer.getByText('moviecal', { exact: true })).toBeVisible();
          await expect(footer.getByText(
            'This product uses the TMDb API but is not endorsed or certified by TMDb.',
            { exact: true },
          )).toBeVisible();
          await expect(footer.getByText(
            'Where movies can be watched at home comes from JustWatch.', { exact: true },
          )).toBeVisible();
          // The only footer link is the privacy policy; page links live in the header.
          await expect(footer.getByRole('link')).toHaveText(['Privacy policy']);
          expect(await page.evaluate(() => (
            document.documentElement.scrollWidth <= document.documentElement.clientWidth
          ))).toBe(true);
          const mainBounds = await page.getByRole('main').boundingBox();
          const footerBounds = await footer.boundingBox();
          expect(mainBounds).not.toBeNull();
          expect(footerBounds).not.toBeNull();
          expect(footerBounds!.y).toBeGreaterThanOrEqual(mainBounds!.y + mainBounds!.height);
        }
      });
    }

    test('footer stays at the bottom of short pages', async ({
      page,
      seedAuthenticatedSession,
    }) => {
      await seedAuthenticatedSession();
      await page.goto('/search');
      const footer = page.getByRole('contentinfo');
      const bounds = await footer.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.y + bounds!.height).toBeGreaterThanOrEqual(900 - 1);
    });
  });
}

// 768 is where the header becomes one row and gains the email. 640 is still two rows.
for (const width of [375, 640, 768, 1280]) {
  test.describe(`site navigation at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const signedIn of [false, true]) {
      const sessionLabel = signedIn ? 'signed in' : 'signed out';

      test(`links remain reachable and show the current page when ${sessionLabel}`, async ({
        page,
        seedAuthenticatedSession,
      }) => {
        if (signedIn) await seedAuthenticatedSession();
        await page.goto('/');
        const navigation = page.getByRole('navigation', { name: 'Main navigation' });

        await expect(page).toHaveTitle('moviecal');
        await expect(navigation.getByRole('link')).toHaveText(['Search', 'Watchlists', 'Friends', 'Calendar']);
        await expect(navigation.locator('[aria-current]')).toHaveCount(0);
        await expectHeaderFits(page, signedIn);

        for (const { path, label, title } of navigationRoutes) {
          await navigation.getByRole('link', { name: label, exact: true }).click();

          if (!signedIn && path !== '/search') {
            await expect(page).toHaveURL(
              new RegExp(`/sign-in\\?next=${encodeURIComponent(path)}$`),
            );
            await expect(navigation.locator('[aria-current]')).toHaveCount(0);
            await expect(page).toHaveTitle('Sign in | moviecal');
          } else {
            await expect(page).toHaveURL(path);
            await expect(page).toHaveTitle(title);
            const currentLink = navigation.getByRole('link', { name: label, exact: true });
            await expect(currentLink).toHaveAttribute('aria-current', 'page');
            await expect(navigation.locator('[aria-current]')).toHaveCount(1);
            await expect(currentLink).toHaveCSS('background-color', 'rgb(240, 249, 255)');
          }

          await expectHeaderFits(page, signedIn);
        }

        // The wordmark is a link home, not a heading.
        const header = page.getByRole('banner');
        await expect(header.getByRole('heading')).toHaveCount(0);
        await header.getByRole('link', { name: 'moviecal', exact: true }).click();
        await expect(page).toHaveURL('/');
      });

      test(`skip link and header controls work with a keyboard when ${sessionLabel}`, async ({
        page,
        seedAuthenticatedSession,
      }) => {
        if (signedIn) await seedAuthenticatedSession();
        await page.goto('/');
        const skipLink = page.getByRole('link', { name: 'Skip to main content' });

        await page.keyboard.press('Tab');
        await expect(skipLink).toBeFocused();
        await expect(skipLink).toBeInViewport({ ratio: 1 });
        await expect(skipLink).toHaveCSS('outline-style', 'solid');
        await page.keyboard.press('Enter');
        await expect(page.getByRole('main')).toBeFocused();
        await expect(page).toHaveURL('/#main-content');

        await page.goto('/');
        await page.keyboard.press('Tab');
        await expect(skipLink).toBeFocused();
        for (const control of await page.getByRole('banner').locator('a, button').all()) {
          await page.keyboard.press('Tab');
          await expect(control).toBeFocused();
          await expect(control).toHaveCSS('outline-style', 'solid');
          await expect(control).toHaveCSS('outline-width', '3px');
          await expect(control).toBeInViewport({ ratio: 1 });
        }

        if (signedIn) {
          await page.keyboard.press('Enter');
          await expect(page).toHaveURL('/sign-in');
          await expectHeaderFits(page, false);
        } else {
          for (const _link of navigationRoutes) await page.keyboard.press('Shift+Tab');
          await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Search' })).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(page).toHaveURL('/search');
        }
      });
    }
  });
}

test.describe('browser page titles', () => {
  test('direct visits use descriptive titles and preserve the default description', async ({
    page,
    seedAuthenticatedSession,
  }) => {
    await seedAuthenticatedSession({
      sharedWatchlists: [{ id: 'e2e-title-watchlist', name: 'Friday movie night' }],
    });

    for (const { path, title } of routes) {
      await page.goto(path);
      await expect(page).toHaveURL(path);
      await expect(page).toHaveTitle(title);
      await expect(page.locator('head title')).toHaveCount(1);

      if (path === '/' || path === '/settings/calendar') {
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          'Keep movie watchlists, share them with friends, and get release dates in your calendar.',
        );
      }
    }

    await page.goto('/watchlist/e2e-title-watchlist');
    await expect(page.getByRole('heading', { level: 1, name: 'Friday movie night' })).toBeVisible();
    await expect(page).toHaveTitle('Watchlist | moviecal');

    await page.goto('/watchlist/invite/invalid-invite');
    await expect(page).toHaveURL('/watchlist/invite/invalid-invite');
    await expect(page).toHaveTitle('Watchlist invite | moviecal');
  });

  test('signed-out pages and protected-page redirects use the sign-in title', async ({ page }) => {
    for (const path of [
      '/sign-in',
      '/watchlist',
      '/friends',
      '/friends/circle',
      '/friends/circles/00000000-0000-4000-8000-000000000694',
      '/settings/calendar',
      '/watchlist/e2e-title-watchlist',
      '/watchlist/invite/invalid-invite',
    ]) {
      await page.goto(path);
      await expect(page).toHaveURL(path === '/sign-in'
        ? '/sign-in'
        : new RegExp(`/sign-in\\?next=${encodeURIComponent(path)}$`));
      await expect(page).toHaveTitle('Sign in | moviecal');
      await expect(page.getByRole('heading', { name: 'Sign in to moviecal' })).toBeVisible();
    }
  });

  test('signed-in sign-in redirects use the destination title', async ({
    page,
    seedAuthenticatedSession,
  }) => {
    await seedAuthenticatedSession();

    for (const path of ['/sign-in', '/sign-in?next=%2Fsettings%2Fcalendar']) {
      await page.goto(path);
      const calendarRedirect = path.includes('next=');
      await expect(page).toHaveURL(calendarRedirect ? '/settings/calendar' : '/watchlist');
      await expect(page).toHaveTitle(calendarRedirect
        ? 'Calendar settings | moviecal'
        : 'Watchlists | moviecal');
    }
  });
});
