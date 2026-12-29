// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CirclePageClient } from '../src/app/friends/circle/circle-page-client';
import { FriendsPageClient } from '../src/app/friends/friends-page-client';
import type { CircleView } from '../src/lib/friends';

const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };
const fetchMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => router }));

const ana = { id: 'ana', isYou: true, joinedAt: '2026-12-27T00:00:00.000Z', name: 'Ana' };
const ben = { ...ana, id: 'ben', isYou: false, name: 'Ben' };
const circle: CircleView = {
  id: 'circle', isInCharge: true, members: [ana, ben], name: 'Film club',
};
const invite = (token: string) => ({
  expiresAt: '2027-01-04T12:00:00.000Z', inviteUrl: `https://moviecal.test/friends/join/${token}`,
});

const answer = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const denied = () => answer(403, { code: 'access_denied', error: 'Friends circle access denied.' });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const open = (hasInvite = false, changes: Partial<CircleView> = {}) => render(
  <CirclePageClient
    accountId="account-1"
    initialCircle={{ ...circle, ...changes }}
    initialHasInvite={hasInvite}
    initialLists={[]}
  />,
);

beforeEach(() => vi.stubGlobal('fetch', fetchMock));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const openFriends = (notice: string | null = null) => render(
  <FriendsPageClient accountId="a" initialCircles={[]} lists={{}} movies={undefined} notice={notice} plans={[]} />,
);

const sent = () => fetchMock.mock.calls.map(([url, { method }]) => `${method} ${url}`);

describe('friends page', () => {
  function openAnother(circles: CircleView[]) {
    const page = render(
      <FriendsPageClient accountId="a" initialCircles={circles} lists={{}} movies={[]} notice={null} plans={[]} />,
    );
    press('Start or join another circle');

    return page;
  }

  const start = () => {
    fireEvent.change(screen.getByLabelText('Circle’s name'), { target: { value: 'Film club' } });
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Ana' } });
    press('Start circle');
  };

  it('asks for both names before it sends anything', () => {
    openFriends();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'a'.repeat(41) } });
    press('Start circle');

    expect(screen.getByText('Enter a name.')).toBeTruthy();
    expect(screen.getByText('Names can be at most 40 characters.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts a circle and shows its row', async () => {
    fetchMock.mockResolvedValueOnce(answer(201, { circle: { ...circle, members: [ana] } }));
    openFriends();
    start();

    expect((await screen.findByRole('link', { name: 'Film club' })).getAttribute('href')).toBe('/friends/circles/circle');
    expect(screen.getByText('Only you')).toBeTruthy();
  });

  it.each([
    ['that was started all the same', [circle, { ...circle, id: 'new', members: [ana], name: 'Film club' }]],
    ['only when trying again found nothing', null],
  ])('after a lost answer, shows the circle %s, and never starts two', async (_name, found) => {
    const family = { ...circle, id: 'family', name: 'Family' };
    openAnother([family]);
    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    // Not one with friends in it, which was joined somewhere else.
    fetchMock.mockResolvedValueOnce(answer(200, { circles: [family, ...(found ?? [circle])] }));
    start();

    if (!found) {
      expect((await screen.findByRole('alert')).textContent).toBe('We couldn’t start your circle. Try again.');
      fetchMock.mockRejectedValueOnce(new TypeError('offline'));
      press('Start circle');
      await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Start circle' })).toHaveProperty('disabled', false));
      // It looked first, and couldn't tell.
      expect(sent()).toEqual(['POST /api/friends/circles', 'GET /api/friends/circles', 'GET /api/friends/circles']);
      fetchMock
        .mockResolvedValueOnce(answer(200, { circles: [family] }))
        .mockResolvedValueOnce(answer(201, { circle: { ...circle, id: 'new', members: [ana] } }));
      press('Start circle');
    }

    expect((await screen.findByRole('link', { name: 'Film club' })).getAttribute('href')).toBe('/friends/circles/new');
    expect(screen.getAllByRole('link', { name: 'Film club' })).toHaveLength(1);
  });

  it('starts another circle beside the ones there are, with nothing filled in', async () => {
    fetchMock.mockResolvedValueOnce(answer(201, { circle: { ...circle, id: 'new', members: [ana] } }));
    const { rerender } = openAnother([{ ...circle, name: 'Family' }]);

    expect(screen.getByText(/invite link, and open it to join/)).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Circle’s name').value).toBe('');
    expect(screen.getByLabelText<HTMLInputElement>('Your name').value).toBe('');
    start();

    expect(await screen.findByText('You started Film club.')).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /^(Family|Film club)$/ }).map(({ textContent }) => textContent))
      .toEqual(['Family', 'Film club']);
    expect(screen.queryByLabelText('Circle’s name')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Start or join another circle');

    // What the server says now wins.
    rerender(<FriendsPageClient accountId="a" initialCircles={[circle]} lists={{}} movies={[]} notice={null} plans={[]} />);
    expect(screen.getAllByRole('link', { name: /^(Family|Film club)$/ })).toHaveLength(1);
  });

  it('says so at 10 circles, or when the server does', async () => {
    const some = (count: number) => Array.from({ length: count }, (_, index) => (
      { ...circle, id: `c${index}`, members: [{ ...ana, id: `m${index}` }], name: `Circle ${index}` }
    ));
    const message = /^You’re in 10 circles, which is the most you can be in\./;
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'too_many_circles', error: 'x' }));
    openAnother(some(9));
    start();
    expect((await screen.findByRole('alert')).textContent).toMatch(message);
    expect(router.refresh).toHaveBeenCalled();

    cleanup();
    render(<FriendsPageClient accountId="a" initialCircles={some(10)} lists={{}} movies={[]} notice={null} plans={[]} />);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start or join another circle' })).toBeNull();
  });

  it('lists every circle in the order given, each opening its own page', () => {
    const family = { ...circle, id: 'family', members: [ana], name: 'Family' };
    render(
      <FriendsPageClient
        accountId="a" initialCircles={[circle, family]} lists={[]} movies={[]} notice="You left the circle." plans={[]}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Your circles' })).toBeTruthy();
    expect(['Film club', 'Family'].map((name) => screen.getByRole('link', { name }).getAttribute('href')))
      .toEqual(['/friends/circles/circle', '/friends/circles/family']);
    expect(screen.getByText('You left the circle.')).toBeTruthy();
  });

  it('drops the note about the last circle once another is started', async () => {
    fetchMock.mockResolvedValueOnce(answer(201, { circle }));
    openFriends('You left the circle.');
    expect(screen.getByText('You left the circle.')).toBeTruthy();
    start();

    expect(await screen.findByRole('heading', { name: 'Your circle' })).toBeTruthy();
    expect(screen.queryByText('You left the circle.')).toBeNull();
    expect(router.replace).toHaveBeenCalledWith('/friends');
  });
});

describe('circle page', () => {
  it('shows someone not in charge only what they can do', () => {
    open(false, { isInCharge: false, members: [{ ...ben }, ana] });

    expect(screen.getByText(/To invite someone, ask Ben\./)).toBeTruthy();
    expect(screen.getAllByRole('button').map((button) => button.textContent))
      .toEqual(['Change your name', 'Leave circle']);
  });

  it('asks before replacing a link that may have been sent', async () => {
    open(true);
    press('Replace invite link');
    expect(screen.getByRole('group', { name: 'Make a new invite link?' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(answer(201, invite('new')));
    press('Make new link');
    expect((await screen.findByLabelText<HTMLInputElement>('Your new invite link')).value).toBe(invite('new').inviteUrl);
    expect(screen.getByText(/It works until January 4, 2027\./)).toBeTruthy();
  });

  it('says when a link on screen may have died with a lost answer', async () => {
    open();
    fetchMock.mockResolvedValueOnce(answer(201, invite('first')));
    press('Create invite link');
    await screen.findByLabelText('Your new invite link');

    fetchMock.mockRejectedValueOnce(new TypeError('offline'));
    press('Replace invite link');
    press('Make new link');
    expect((await screen.findByRole('alert')).textContent)
      .toBe('We couldn’t make an invite link. Try again. The link you had may no longer work.');
    expect(screen.queryByLabelText('Your new invite link')).toBeNull();
  });

  it('removes a friend after asking, and shows the link that replaced the old one', async () => {
    open(true);
    press('Remove Ben');
    fetchMock.mockResolvedValueOnce(answer(200, { invite: invite('next') }));
    press('Yes, remove');

    expect(await screen.findByText(/Ben is no longer in the circle\. There’s a new invite link/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Ben' })).toBeNull();
    expect(screen.getByLabelText('Your new invite link')).toBeTruthy();
  });

  it('finds out that a friend had already gone', async () => {
    open();
    press('Remove Ben');
    fetchMock
      .mockResolvedValueOnce(answer(404, { code: 'member_not_found', error: 'Friend not found.' }))
      .mockResolvedValueOnce(answer(200, { circle: { ...circle, members: [ana] }, hasInvite: false }));
    press('Yes, remove');

    expect(await screen.findByText('Ben is no longer in the circle.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says who takes over, and what happens when the last one leaves', () => {
    open();
    press('Leave circle');
    expect(screen.getByRole('group', { name: 'Leave Film club?' }).textContent).toContain('Ben will be in charge.');

    cleanup();
    open(false, { members: [ana] });
    press('Leave circle');
    expect(screen.getByText('You’re the only one here, so the circle is deleted.')).toBeTruthy();
  });

  it('goes back to Friends after leaving, also when only the answer was lost', async () => {
    open();
    press('Leave circle');
    fetchMock
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(answer(200, { circle: null, hasInvite: false }));
    press('Yes, leave');

    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith('/friends?notice=left'));
    expect(sent())
      .toEqual(['DELETE /api/friends/circles/circle/me', 'GET /api/friends/circles/circle']);
  });

  it.each([
    ['is out of the circle', null, () => expect(router.push).toHaveBeenCalledWith('/friends?notice=gone')],
    ['is no longer in charge', { ...circle, isInCharge: false }, () => {
      expect(screen.getByRole('alert').textContent).toBe('Only the person in charge can do this.');
      expect(screen.queryByRole('button', { name: 'Rename circle' })).toBeNull();
    }],
  ])('notices when the person %s', async (_name, now, check) => {
    open();
    press('Rename circle');
    fetchMock
      .mockResolvedValueOnce(denied())
      .mockResolvedValueOnce(answer(200, { circle: now, hasInvite: false }));
    press('Save');

    await vi.waitFor(check);
  });

  it.each([
    [answer(401, { error: 'Authentication required.' }), 'Your session expired. Sign in again to continue.'],
    [answer(503, { code: 'try_again', error: 'Something is changing right now. Try again.' }), 'Something is changing right now. Try again.'],
    [answer(500, { error: 'Internal server error.' }), 'We couldn’t change your name. Try again.'],
  ])('explains a refusal and keeps what was typed', async (response, message) => {
    open();
    press('Change your name');
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Annie' } });
    fetchMock.mockResolvedValueOnce(response);
    press('Save');

    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(screen.getByLabelText<HTMLInputElement>('Your name').value).toBe('Annie');
  });
});
