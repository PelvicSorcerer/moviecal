import type { Page, Request } from '@playwright/test';

import { expect, test } from './test-fixtures';

// A page reached by POST makes the browser ask to resubmit the form on refresh.
function recordDocumentRequests(page: Page): Request[] {
  const requests: Request[] = [];

  page.on('request', (request) => {
    if (request.isNavigationRequest()) {
      requests.push(request);
    }
  });

  return requests;
}

function describeRequest(request: Request | undefined): string {
  return request ? `${request.method()} ${new URL(request.url()).pathname}` : 'none';
}

test.describe('refreshing after sign-in and sign-out', () => {
  test('the page reached by signing in reloads without resubmitting', async ({
    page,
    signInAsTestUser,
  }) => {
    const documents = recordDocumentRequests(page);

    await signInAsTestUser('/watchlist');
    await expect(page).toHaveURL('/watchlist');
    expect(describeRequest(documents.at(-1))).toBe('GET /watchlist');

    await page.getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Search', exact: true })
      .click();
    await expect(page).toHaveURL('/search');
    await page.reload();
    expect(describeRequest(documents.at(-1))).toBe('GET /search');
  });

  test('signing out lands on a page loaded normally', async ({
    page,
    seedAuthenticatedSession,
  }) => {
    await seedAuthenticatedSession();
    await page.goto('/watchlist');
    const documents = recordDocumentRequests(page);

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL('/sign-in');
    expect(describeRequest(documents.at(-1))).toBe('GET /sign-in');
  });
});
