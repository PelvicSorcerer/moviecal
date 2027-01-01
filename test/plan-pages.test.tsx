// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlanPageClient } from '../src/app/friends/plans/plan-page-client';
import { PlansSection } from '../src/app/friends/plans/plans-section';
import type { PlanView } from '../src/lib/friends/plan-types';

const router = { push: vi.fn(), refresh: vi.fn() };
const fetchMock = vi.fn();
/** The answer to reading the person's best seats. */
let seatNotes: () => Response;
const KEY = 'moviecal:plans-seen:account-1';

vi.mock('next/navigation', () => ({ useRouter: () => router }));

const person = (id: string, name: string, change: Partial<PlanView['people'][number]> = {}) =>
  ({ answer: 'none', going: null, id, isYou: false, name, ...change }) as PlanView['people'][number];
const ana = person('ana', 'Ana', { isYou: true });
const ben = person('ben', 'Ben');
const cat = person('cat', 'Cat');
const time = (id: string, startsAt: string, change: object = {}) => ({
  bookingUrl: null, city: null, format: null, id, isPast: false, markedBy: [] as string[], startsAt,
  theaterName: 'Malco Grill', ticketsUrl: null, timeZone: 'America/Chicago', ...change,
});
const plan: PlanView = {
  canManage: false,
  circle: { id: 'circle', name: 'Film club' },
  credits: [{ name: 'API Cinéma', url: 'https://api-cinema.com' }],
  id: 'plan-1',
  isOver: false,
  movie: { id: 1, overview: null, posterPath: null, releaseDate: '2027-01-01', title: 'The Matrix', tmdbId: 603 },
  people: [ana, ben],
  pickedTimeId: null,
  startedBy: 'ben',
  times: [time('fri', '2027-01-08T19:00', { format: 'IMAX', markedBy: ['ben'] }), time('sat', '2027-01-09T00:15')],
};
const picked: PlanView = {
  ...plan,
  people: [{ ...ana, answer: 'times', going: false }, { ...ben, answer: 'times', going: true }],
  pickedTimeId: 'fri',
};

const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const refuse = (code: string, status = 409) => reply(status, { code, error: 'x' });
const open = (change: Partial<PlanView> = {}) =>
  render(<PlanPageClient accountId="account-1" initialPlan={{ ...plan, ...change }} />);
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const box = (name: RegExp) => screen.getByRole<HTMLInputElement>('checkbox', { name });
const sent = () => fetchMock.mock.calls.map(([url, { body, method }]) =>
  [method, url.replace('/api/friends/plans/plan-1', ''), body && JSON.parse(body)]);

beforeEach(() => {
  seatNotes = () => Response.json({ theaters: [] });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => (
    url === '/api/seat-notes' ? seatNotes() : fetchMock(url, init)
  ));
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('plans on the Friends page', () => {
  const show = (...plans: PlanView[]) => render(<PlansSection accountId="account-1" namesCircles={false} plans={plans} />);
  const row = () => screen.getByRole('listitem').textContent;

  it('marks a plan as new until it is opened, and as updated when a friend changes it', () => {
    show(plan);
    expect(row()).toContain('New · No answers yet');
    cleanup();

    open();
    cleanup();
    show(plan);
    expect(row()).not.toContain('New');
    cleanup();

    // The person's own answer is no news.
    show({ ...plan, people: [{ ...ana, answer: 'times' }, ben], times: [plan.times[0], time('sat', '2027-01-09T00:15', { markedBy: ['ana'] })] });
    expect(row()).not.toContain('Updated');
    cleanup();

    show(picked);
    expect(row()).toContain('Updated · Fri, Jan 8, 7:00 PM');
  });

  it('keeps no names or movies, and forgets plans that are gone', () => {
    open();
    expect(window.localStorage.getItem(KEY)).toMatch(/^\{"plan-1":"[a-z0-9]+"\}$/);
    cleanup();
    show();
    expect(window.localStorage.getItem(KEY)).toBe('{}');
  });

  it('names the circle only for someone in several', () => {
    show(plan);
    expect(row()).not.toContain('Film club');
    cleanup();
    render(<PlansSection accountId="account-1" namesCircles plans={[plan]} />);
    expect(row()).toContain('New · Film club · No answers yet');
  });

  it('offers another try when the plans can’t be read', () => {
    render(<PlansSection accountId="account-1" namesCircles={false} plans={null} />);
    press('Try again');
    expect(router.refresh).toHaveBeenCalled();
  });
});

describe('answering a plan', () => {
  it('names its circle only for someone in several, also once a time is picked', () => {
    open();
    expect(document.body.textContent).not.toContain('Film club');

    for (const initialPlan of [plan, picked]) {
      cleanup();
      render(<PlanPageClient accountId="account-1" initialPlan={initialPlan} namesCircle />);
      expect(screen.getByText('Film club').parentElement!.textContent).toBe('With Film club');
    }
  });

  it('shows days and hours on the theater’s clock, who marked them, and the credit', () => {
    open();
    expect(screen.getByRole('heading', { name: 'Friday, January 8' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Saturday, January 9' })).toBeTruthy();
    expect(box(/7:00 PM.*Malco Grill, IMAX.*Marked by Ben/)).toBeTruthy();
    expect(box(/12:15 AM.*Nobody has marked it/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /API Cinéma/ }).getAttribute('href')).toBe('https://api-cinema.com');
    expect(screen.queryByRole('button', { name: /Pick the time|Cancel the plan/ })).toBeNull();
  });

  it('sends the whole answer, and the last one pressed while another is on its way', async () => {
    open();
    let finish = (_response: Response) => {};
    fetchMock
      .mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce(reply(200, { plan: { ...plan, people: [{ ...ana, answer: 'not_this_time' }, ben] } }));
    fireEvent.click(box(/7:00 PM/));
    expect(box(/7:00 PM/).checked).toBe(true);
    fireEvent.click(box(/12:15 AM/));
    press(/Not this time/);
    await act(async () => finish(reply(200, { plan })));

    expect(sent()).toEqual([
      ['PUT', '/answer', { notThisTime: false, timeIds: ['fri'] }],
      ['PUT', '/answer', { notThisTime: true, timeIds: [] }],
    ]);
    expect(button(/Not this time/).getAttribute('aria-pressed')).toBe('true');
    expect(box(/7:00 PM/).checked).toBe(false);
  });

  it.each([
    [refuse('time_picked'), picked, 'A time was picked in the meantime. Here it is.'],
    [refuse('time_past'), { ...plan, times: [{ ...plan.times[0], isPast: true }] }, 'That time has already started.'],
    [refuse('plan_over'), { ...plan, isOver: true }, 'This plan is over, so it can’t be changed.'],
    [reply(500, {}), plan, 'We couldn’t save that. Try again.'],
  ])('explains a refusal and shows the plan as it is now', async (response, now, message) => {
    open();
    fetchMock.mockResolvedValueOnce(response).mockResolvedValueOnce(reply(200, { plan: now }));
    fireEvent.click(box(/7:00 PM/));

    expect((await screen.findByRole('alert')).textContent).toBe(message);
    expect(sent()[1]).toEqual(['GET', '', undefined]);
    expect(screen.queryAllByRole<HTMLInputElement>('checkbox').some(({ checked }) => checked)).toBe(false);
  });

  it('says nothing when only the answer to it was lost', async () => {
    open();
    const now = { ...plan, people: [{ ...ana, answer: 'times' as const }, ben], times: [{ ...plan.times[0], markedBy: ['ben', 'ana'] }, plan.times[1]] };
    fetchMock.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(reply(200, { plan: now }));
    fireEvent.click(box(/7:00 PM/));

    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(box(/7:00 PM.*Marked by you and Ben/).checked).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says when the plan is gone', async () => {
    open();
    fetchMock.mockResolvedValueOnce(refuse('plan_not_found', 404));
    fireEvent.click(box(/7:00 PM/));
    expect(await screen.findByText('This plan isn’t available')).toBeTruthy();
  });
});

describe('a picked time', () => {
  it('joins with one press, and then offers tickets and dropping out', async () => {
    open({ ...picked, times: [{ ...plan.times[0], ticketsUrl: 'https://tickets.test/' }] });
    expect(screen.getByRole('heading', { name: 'You’re not going' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /Get tickets/ })).toBeNull();

    const now = { ...picked, people: [{ ...ana, going: true }, picked.people[1]], times: [{ ...plan.times[0], ticketsUrl: 'https://tickets.test/' }] };
    fetchMock.mockResolvedValueOnce(reply(200, { plan: now }));
    press('I’m going');
    await vi.waitFor(() => expect(button('I can’t make it').disabled).toBe(false));
    expect(sent()).toEqual([['PUT', '/going', { going: true, timeId: 'fri' }]]);
    expect(screen.getByRole('link', { name: /Get tickets/ }).getAttribute('href')).toBe('https://tickets.test/');
    expect(screen.getByText(/Calendar apps can take hours/)).toBeTruthy();
  });

  it('shows the new time when it was changed in the meantime', async () => {
    open(picked);
    fetchMock
      .mockResolvedValueOnce(refuse('picked_time_changed'))
      .mockResolvedValueOnce(reply(200, { plan: { ...picked, pickedTimeId: 'sat' } }));
    press('I’m going');
    expect((await screen.findByRole('alert')).textContent)
      .toBe('The time was changed in the meantime. This is the new one.');
    expect(screen.getByText(/Saturday, January 9/)).toBeTruthy();
  });
});

describe('best seats at the picked time', () => {
  const notes = [
    { id: 'n11', auditorium: '11', bestRow: 'F', layout: 'Two aisles', rows: 'F, G' },
    { id: 'n2', auditorium: '2', bestRow: null, layout: null, rows: 'D' },
  ];
  const malco = { id: 'api-cinema-1', name: 'Malco Grill', notes };
  const openAt = async (auditorium: string | null | undefined, theaters: object[]) => {
    const answer = vi.fn(() => Response.json({ theaters }));
    seatNotes = answer;
    open({ ...picked, times: [{ ...plan.times[0], auditorium } as PlanView['times'][number], plan.times[1]] });
    await act(async () => {});
    expect(answer).toHaveBeenCalledTimes(1);
  };
  const offer = () => screen.queryByRole('button', { name: /^Best seats/ });

  it('are the rows in its auditorium, which only this person sees', async () => {
    await openAt('Auditorium 11', [malco]);
    expect(screen.getByText('Auditorium 11')).toBeTruthy();
    expect(screen.getByText('Your best seats: Rows F, G (best F)').parentElement!.textContent)
      .toContain('Only you can see this.');
    expect(offer()).toBeNull();
  });

  it('are left out without a note for it', async () => {
    await openAt('Auditorium 3', [malco]);
    expect(screen.getByText('Auditorium 3')).toBeTruthy();
    expect(screen.queryByText(/best seats/i)).toBeNull();
  });

  it.each([null, undefined])('are offered by their layouts when it isn’t known (%s)', async (auditorium) => {
    await openAt(auditorium, [malco]);
    expect(screen.queryByText(/^Auditorium/)).toBeNull();
    fireEvent.click(offer()!);
    expect(screen.getByText('Two aisles')).toBeTruthy();
  });

  it('are not offered without notes there, or when two theaters have the name', async () => {
    await openAt(null, [{ ...malco, name: 'Another' }]);
    expect(offer()).toBeNull();
    cleanup();
    await openAt('Auditorium 11', [malco, { ...malco, id: 'amc-1' }]);
    expect(screen.queryByText(/best seats/i)).toBeNull();
  });

  it('say so when they can’t be read', async () => {
    seatNotes = () => Response.json({}, { status: 500 });
    open(picked);
    expect(await screen.findByText('We couldn’t load your best seats.')).toBeTruthy();
  });
});

describe('adding times', () => {
  const typeIn = (theater: string, date = '2090-01-10') => {
    press('Type in a time');
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: date } });
    fireEvent.change(screen.getByLabelText('Theater'), { target: { value: theater } });
    press('Add this time');
  };
  const added = time('new', '2090-01-10T19:00', { theaterName: 'Rialto' });

  it('sends typed-in times, also after a pick, and shows them', async () => {
    open(picked);
    press('Add times');
    typeIn(' Rialto ');
    expect(screen.getByText('Tue, Jan 10, 7:00 PM')).toBeTruthy();
    fetchMock.mockResolvedValueOnce(reply(200, { plan: { ...picked, times: [...plan.times, added] } }));
    press('Add 1 time');

    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: 'Times you’ll add' })).toBeNull());
    expect(sent()).toEqual([['POST', '/times', {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      times: [{ city: null, format: null, showing: null, startsAt: '2090-01-10T19:00', theaterName: 'Rialto' }],
    }]]);
  });

  it('keeps the choices when it doesn’t work, and doesn’t add a time twice', async () => {
    open({ times: [...plan.times, time('old', '2090-01-11T19:00')] });
    press('Add times');
    typeIn('malco grill', '2090-01-11');
    expect(screen.getByRole('alert').textContent).toBe('That time is already in the plan.');
    fireEvent.change(screen.getByLabelText('Theater'), { target: { value: 'Rialto' } });
    press('Add this time');

    fetchMock.mockResolvedValueOnce(refuse('too_many_times')).mockResolvedValueOnce(reply(200, { plan }));
    press('Add 1 time');
    expect((await screen.findByRole('alert')).textContent).toBe('A plan can have 50 times at most.');
    expect(button('Add 1 time').disabled).toBe(false);
  });

  it('isn’t offered once the plan is over', () => {
    open({ isOver: true });
    expect(screen.queryByRole('button', { name: 'Add times' })).toBeNull();
  });
});

describe('a plan that was just started', () => {
  const show = (startedBy: string) => render(
    <PlanPageClient accountId="account-1" initialPlan={{ ...plan, people: [ana, ben, cat], startedBy }} wasJustStarted />,
  );

  it('says who was asked and has a message for the group chat, only for who started it', () => {
    show('ana');
    expect(screen.getByText('You asked Ben and Cat')).toBeTruthy();
    expect(screen.getByText(/^Want to see The Matrix together\?/)).toBeTruthy();
    expect(button('Copy message')).toBeTruthy();
    cleanup();
    show('ben');
    expect(screen.queryByRole('button', { name: 'Copy message' })).toBeNull();
  });
});

describe('running a plan', () => {
  const people = [ana, { ...ben, answer: 'times' as const }, { ...cat, answer: 'not_this_time' as const }];

  it('says who would be going, picks, and says who hears about it', async () => {
    open({ canManage: true, people });
    press('Pick the time');
    const group = within(screen.getByRole('group', { name: 'Times to pick from' }));
    expect(button('Pick this time').disabled).toBe(true);
    fireEvent.click(group.getByRole('radio', { name: /12:15 AM/ }));
    expect(group.getByText(/Nobody marked this time, so nobody would be going yet\./)).toBeTruthy();
    fireEvent.click(group.getByRole('radio', { name: /7:00 PM/ }));
    expect(group.getByText('Ben would be going. Anyone can still join or drop out.')).toBeTruthy();

    fetchMock.mockResolvedValueOnce(reply(200, { plan: { ...picked, canManage: true, people } }));
    press('Pick this time');
    const done = await screen.findByText(/MovieCal notifies friends who turned on notifications in the iPhone app, except Cat, who said not this time\./);
    expect(done.textContent).toContain('The time for The Matrix is Friday, January 8 at 7:00 PM, at Malco Grill, IMAX.');
    expect(sent()).toEqual([['PUT', '/pick', { timeId: 'fri' }]]);
  });

  it('says who loses their place when the time changes', () => {
    open({ ...picked, canManage: true });
    press('Change the time');
    fireEvent.click(screen.getByRole('radio', { name: /12:15 AM/ }));
    expect(screen.getByText(/Ben would no longer be going\./)).toBeTruthy();
    expect(button('Change to this time').disabled).toBe(false);
  });

  it('asks before cancelling', async () => {
    open({ canManage: true, people });
    press('Cancel the plan');
    expect(screen.getByRole('group', { name: 'Cancel this plan?' }).textContent).toContain('It goes away for Ben and Cat too.');
    press('Keep plan');
    expect(fetchMock).not.toHaveBeenCalled();

    press('Cancel the plan');
    fetchMock.mockResolvedValueOnce(reply(204));
    press('Yes, cancel it');
    expect(await screen.findByText('The plan was cancelled')).toBeTruthy();
  });

  it('lets someone who took the plan over run it without an answer of their own', () => {
    open({ canManage: true, people: [ben], startedBy: null });
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(button('Pick the time')).toBeTruthy();
  });
});
