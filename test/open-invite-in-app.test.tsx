// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { GET } from '../src/app/.well-known/apple-app-site-association/route';
import { CopyInviteLink, OpenInviteInApp } from '../src/app/open-invite-in-app';
import { isIosBrowser, readInvitePath } from '../src/lib/ios-app';

const INVITE_PATH = '/watchlist/invite/made-up-token-for-tests';
const CIRCLE_INVITE_PATH = '/friends/join/made-up-token-for-tests';

describe('apple-app-site-association', () => {
  it('hands only invite links to our app, as JSON', async () => {
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({
      applinks: {
        details: [
          {
            appIDs: ['6KP4VA8F3S.com.pelvicsorcerer.moviecal'],
            components: [{ '/': '/watchlist/invite/?*' }, { '/': '/friends/join/?*' }],
          },
        ],
      },
    });
  });
});

describe('isIosBrowser', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1', true],
    ['Mozilla/5.0 (iPad; CPU OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/26.0 Mobile/15E148 Safari/604.1', true],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15', false],
    ['Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36', false],
    [null, false],
  ])('%s', (userAgent, expected) => {
    expect(isIosBrowser(userAgent)).toBe(expected);
  });
});

describe('readInvitePath', () => {
  it.each([INVITE_PATH, CIRCLE_INVITE_PATH])('takes the invite %s and nothing else', (invitePath) => {
    expect(readInvitePath(invitePath)).toBe(invitePath);

    for (const path of [
      undefined,
      '/watchlist',
      '/friends',
      `${invitePath.slice(0, invitePath.lastIndexOf('/'))}/short`,
      `${invitePath}/more`,
      `${invitePath}?next=/`,
      `https://example.com${invitePath}`,
    ]) {
      expect(readInvitePath(path)).toBeNull();
    }
  });
});

describe('OpenInviteInApp', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function stubClipboard(writeText: () => Promise<void>) {
    const spy = vi.fn(writeText);
    vi.stubGlobal('navigator', { clipboard: { writeText: spy } });
    return spy;
  }

  it('copies the whole link without showing it', async () => {
    const writeText = stubClipboard(async () => {});
    const { container } = render(<OpenInviteInApp invitePath={INVITE_PATH} />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    expect(await screen.findByText('Link copied.')).toBeTruthy();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(`${window.location.origin}${INVITE_PATH}`);
    expect(container.innerHTML).not.toContain(INVITE_PATH);
  });

  it.each([
    [INVITE_PATH, /go to Watchlists, tap \+ and choose Join with an Invite Link\./],
    [CIRCLE_INVITE_PATH, /go to Friends and tap Join a Circle\./],
  ])('says where %s goes in the app', (invitePath, steps) => {
    render(<OpenInviteInApp invitePath={invitePath} />);

    expect(screen.getByText(steps)).toBeTruthy();
  });

  it('says what to do when copying is refused', async () => {
    stubClipboard(async () => {
      throw new Error('refused');
    });
    render(<OpenInviteInApp invitePath={INVITE_PATH} />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    expect(await screen.findByText(/That didn’t copy\./)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('selects the link instead where the page asks for it', async () => {
    stubClipboard(async () => {
      throw new Error('refused');
    });
    render(<CopyInviteLink invitePath={INVITE_PATH} selectOnFailure />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy invite link' }));

    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Invite link' });
    const link = `${window.location.origin}${INVITE_PATH}`;
    expect(field.value).toBe(link);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, link.length]);
  });
});
