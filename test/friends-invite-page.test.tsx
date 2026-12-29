// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FriendsActor } from '../src/lib/api/friends';
import { hashWatchlistInviteToken } from '../src/lib/watchlist';
import { createFriendsWorld } from './support/mocks/friends-world';

const router = { push: vi.fn(), refresh: vi.fn() };
const mocks = vi.hoisted(() => ({ getActor: vi.fn(), getAuthOptions: vi.fn() }));
const fetchMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../src/lib/api/friends-web', () => ({ getOptionalFriendsPageActor: mocks.getActor }));
vi.mock('../src/lib/auth/options', () => ({ getAuthOptions: mocks.getAuthOptions }));

import FriendsInvitePage from '../src/app/friends/join/[token]/page';

const TOKEN = 'made-up-token-for-tests';
const HASH = hashWatchlistInviteToken(TOKEN);
let world = createFriendsWorld();

const actorFor = (userId: string) => (
  { repository: world.repositoryFor(userId), userId } as unknown as FriendsActor
);

async function open(token = TOKEN) {
  cleanup();
  const { container } = render(await FriendsInvitePage({ params: Promise.resolve({ token }) }));

  return container;
}

const heading = () => screen.getByRole('heading', { level: 1 }).textContent;
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function join(name = 'Cal') {
  fireEvent.change(screen.getByLabelText('Your name'), { target: { value: name } });
  fireEvent.click(screen.getByRole('button', { name: 'Join circle' }));
}

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  mocks.getAuthOptions.mockResolvedValue({ signUp: true });
  world = createFriendsWorld();
  await world.repositoryFor('ana').createCircle('Film club', 'Ana');
  await world.repositoryFor('ana').rotateInviteLink(world.circleIdOf('ana'), HASH);
  mocks.getActor.mockImplementation(async () => actorFor('cal'));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('friends invite page', () => {
  it('signed out, offers signing in and coming back, and says nothing about the circle', async () => {
    mocks.getActor.mockResolvedValue(null);
    const container = await open();
    const next = `?next=${encodeURIComponent(`/friends/join/${TOKEN}`)}`;

    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(`/sign-in${next}`);
    expect(screen.getByRole('link', { name: 'Create an account' }).getAttribute('href')).toBe(`/sign-up${next}`);
    expect(container.textContent).not.toMatch(/Film club|Ana/);
    expect(container.textContent).not.toContain(TOKEN);

    mocks.getAuthOptions.mockResolvedValue({ signUp: false });
    await open();
    expect(screen.queryByRole('link', { name: 'Create an account' })).toBeNull();
  });

  it('shows the circle and who is in it, and joins nothing by itself', async () => {
    const container = await open();

    expect(heading()).toBe('Join Film club?');
    expect(screen.getByText('Ana uses it to find movies you both want to see.')).toBeTruthy();
    expect(screen.getByText('Have the MovieCal app?')).toBeTruthy();
    expect(container.textContent).not.toContain(TOKEN);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await world.repositoryFor('cal').getOwnCircle('cal')).toBeNull();

    await world.repositoryFor('ben').joinCircle(HASH, 'Ben');
    await open();
    expect(screen.getByText(/^Ana and Ben use it/)).toBeTruthy();
    await world.repositoryFor('dee').joinCircle(HASH, 'Dee');
    await open();
    expect(screen.getByText(/^Ana, Ben, and Dee use it/)).toBeTruthy();
  });

  it('is the same for a malformed, made-up, replaced and expired link', async () => {
    const replacement = 'another-made-up-token';
    await world.repositoryFor('ana').rotateInviteLink(world.circleIdOf('ana'), hashWatchlistInviteToken(replacement));
    world.expireLinks();
    const pages = [];

    for (const token of ['short', 'nobody-made-this-token', TOKEN, replacement]) {
      pages.push((await open(token)).innerHTML);
    }

    expect(heading()).toBe('This invite isn’t available');
    expect(new Set(pages).size).toBe(1);
  });

  it('says so to someone in this circle, or in another', async () => {
    await world.repositoryFor('cal').joinCircle(HASH, 'Cal');
    await open();
    expect(heading()).toBe('You’re already in Film club');
    expect(screen.getByRole('link', { name: 'Open your circle' }).getAttribute('href'))
      .toBe(`/friends/circles/${world.circleIdOf('cal')}`);

    await world.repositoryFor('ben').createCircle('Sunday matinee', 'Ben');
    mocks.getActor.mockResolvedValue(actorFor('ben'));
    await open();
    expect(heading()).toBe('You’re in Sunday matinee');
    expect(screen.getByText(/This invite is to Film club\..*leave yours first/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Join circle' })).toBeNull();
  });

  it('neither logs nor throws a failed lookup, which could hold the link’s hash', async () => {
    const log = vi.spyOn(console, 'error');
    const repository = {
      ...world.repositoryFor('cal'),
      findCircleByInviteHash: async () => { throw new Error(`bad row ${HASH}`); },
    };
    mocks.getActor.mockResolvedValue({ repository, userId: 'cal' });
    const container = await open();

    expect(heading()).toBe('We couldn’t check this invite');
    expect(container.innerHTML).not.toContain(HASH);
    expect(log).not.toHaveBeenCalled();
  });
});

describe('joining from the page', () => {
  it('asks for a name before it sends anything', async () => {
    await open();
    join('  ');

    expect(screen.getByText('Enter a name.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the token in the body only, and opens the circle', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { circle: { id: 'film-club' }, joined: true }));
    await open();
    join();

    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith('/friends/circles/film-club'));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/friends/join');
    expect(JSON.parse(init.body)).toEqual({ memberName: 'Cal', token: TOKEN });
  });

  it.each([
    [404, 'invite_unavailable', 'This invite link no longer works. Ask for a new one.'],
    [409, 'already_in_circle', 'You’re already in a circle. To start or join another, leave that one first.'],
    [409, 'circle_full', 'This circle is full. It can have 20 people.'],
    [503, 'try_again', 'Something is changing right now.'],
    [500, undefined, 'We couldn’t add you to this circle. Try again.'],
  ])('explains a %s %s and keeps the name', async (status, code, message) => {
    fetchMock.mockResolvedValueOnce(answer(status, { code, error: 'Something is changing right now.' }));
    await open();
    join();

    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(screen.getByLabelText<HTMLInputElement>('Your name').value).toBe('Cal');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('loads the page again for someone whose session ended, which offers signing in', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { error: 'Authentication required.' }));
    await open();
    join();

    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
  });
});
