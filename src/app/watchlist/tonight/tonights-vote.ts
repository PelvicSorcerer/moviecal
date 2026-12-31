import { toLocalDate } from '../../../lib/local-date';
import { describeReset, SHOWTIMES_BUSY } from '../../../lib/showtimes/shared';
import {
  addToOnePhone, answerOnOnePhone, isOnePhoneFinished, isOnePhoneOver, keepOnePhonePlaying, keepVotePlaying,
  namesOf, onePhoneBallot, onePhoneResult, openBallot, previousIn, startOnePhone,
  type Answers, type Ballot, type OnePhoneVote,
} from '../../../lib/watchlist-vote/ballot';
import type { VoteErrorCode } from '../../../lib/watchlist-vote/errors';
import { describeShowing, findNextStart, type VoteArea } from '../../../lib/watchlist-vote/still-playing';
import type {
  ListPerson, OfferedMovie, PickView, ShowtimesCredit, VoteAnswer, VoteView,
} from '../../../lib/watchlist-vote/types';

type Result = NonNullable<VoteView['result']>;

export type VoteStep =
  | { kind: 'loading' | 'failed' | 'gone' | 'name' | 'set-up' | 'not-asked' | 'waiting' | 'ran-out' }
  | { kind: 'hand-over'; person: ListPerson }
  | { ballot: Ballot; kind: 'movie' }
  | { kind: 'result'; result: Result };

/** An answer that isn't a yes. No `code` when none came, or for something unexpected. */
class Refusal extends Error {
  constructor(readonly status: number, readonly code?: VoteErrorCode, readonly resetsAt?: string) {
    super(code);
  }

  /** Whether trying the same again is no use. */
  get isFinal() {
    return this.code !== undefined && this.code !== 'try_again';
  }
}

const OVER = 'That vote is over.';
const REPLACED = 'That vote is over, and there’s a new one.';
const SIGNED_OUT = 'Your session expired. Sign in again to continue.';
/** Theaters couldn't be searched, or nothing plays there. Nothing was started or added. */
const SEARCH_REFUSALS: readonly unknown[] = [
  'unknown_zip', 'nothing_playing', 'too_many_lookups', 'showtimes_limit_reached', 'showtimes_busy',
  'showtimes_unavailable',
] satisfies VoteErrorCode[];
const EVERYONE_VOTED = 'Everyone has voted. See the result.';
const RETRY_MS = 3000;

const hasAny = (answers: Answers) => Object.keys(answers).length > 0;
const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * Tonight's vote on one shared list: who is watching, the person's own answers, the
 * result and the pick. Works like the app's (`TonightsVote.swift`). It lives outside
 * the page, so an answer still being saved survives leaving it.
 */
export class TonightsVote {
  people: ListPerson[] = [];
  vote: VoteView | null = null;
  pick: PickView | null = null;
  onePhone: OnePhoneVote | null = null;
  /** Something the person should know, until they do the next thing. */
  message: string | null = null;
  /** Something other than an answer is being sent. */
  isBusy = false;
  isAddingMore = false;
  /** The last try to save answers failed. It is tried again until it works. */
  cantSave = false;

  private loadState: 'loading' | 'loaded' | 'failed' | 'gone' = 'loading';
  /** The message, when it is why theaters near a ZIP code gave no movies. */
  private searchRefusal: string | null = null;
  /** Answers the server doesn't have yet. */
  private unsaved: Answers = {};
  private wentBackTo: number | null = null;
  private isSaving = false;
  /** Counts reads and changes. What a read says only holds if nothing came after it. */
  private latest = 0;
  private version = 0;
  private readonly listeners = new Set<() => void>();

  /** `storageKey` names where this browser tab keeps a vote on one phone. */
  constructor(private readonly listId: string, private readonly storageKey: string) {}

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => { this.listeners.delete(listener); };
  };

  readonly getVersion = () => this.version;

  private changed() {
    this.version += 1;
    this.listeners.forEach((listener) => listener());
  }

  get step(): VoteStep {
    const { onePhone, vote } = this;

    if (onePhone) {
      if (this.hasRunOut) return { kind: 'ran-out' };
      if (isOnePhoneFinished(onePhone)) return { kind: 'result', result: onePhoneResult(onePhone) };

      return onePhone.isHandingOver
        ? { kind: 'hand-over', person: onePhone.people[onePhone.turn] }
        : { ballot: onePhoneBallot(onePhone), kind: 'movie' };
    }

    if (this.loadState !== 'loaded') return { kind: this.loadState };
    if (vote && !vote.youAreInIt) return { kind: 'not-asked' };
    if (this.people.some(({ isYou, name }) => isYou && name === null)) return { kind: 'name' };
    if (!vote) return { kind: 'set-up' };
    // Also with a result, which then says that nothing suits everyone.
    if (this.hasRunOut) return { kind: 'ran-out' };
    if (vote.result) return { kind: 'result', result: vote.result };

    const { ballot } = this;

    return ballot.index < ballot.movies.length ? { ballot, kind: 'movie' } : { kind: 'waiting' };
  }

  /** The movies of the vote on screen. */
  get movies(): OfferedMovie[] {
    return (this.onePhone ?? this.vote)?.movies ?? [];
  }

  /** Who votes in the vote on screen. */
  get voters(): ListPerson[] {
    return (this.onePhone ?? this.vote)?.people ?? [];
  }

  get area(): VoteArea {
    const { onePhone, vote } = this;

    return onePhone ? { ...onePhone.theater, place: onePhone.theater ? 'theater' : 'home' }
      : vote ?? { place: 'home' };
  }

  /** Whoever the showings on screen must be credited to. */
  get credits(): ShowtimesCredit[] {
    return (this.onePhone ? this.onePhone.theater : this.vote)?.credits ?? [];
  }

  /** Every movie of a vote for a theater had its last showing start. */
  get hasRunOut() {
    const isAsked = this.onePhone !== null || this.vote?.youAreInIt === true;

    return isAsked && this.area.place === 'theater' && this.movies.length === 0;
  }

  /** How many movies are missing from the vote on screen, and why. */
  get ranOutText(): string | null {
    const count = (this.onePhone ? this.onePhone.theater : this.vote)?.ranOut ?? 0;

    if (count === 0 || this.hasRunOut) return null;

    return count === 1 ? '1 movie left out: its last showing has started.'
      : `${count} movies left out: their last showings have started.`;
  }

  /** When something on screen is no longer true. Null at home. */
  get nextStart(): number | null {
    return findNextStart(this.movies);
  }

  get canStartOver() {
    return this.onePhone !== null || this.vote?.youAreInIt === true;
  }

  get notice() {
    return this.cantSave
      ? 'We couldn’t save your last answer. Keep this page open, and we’ll keep trying.' : this.message;
  }

  /** Whether what the person should know is why theaters near a ZIP code gave no movies. */
  get isSearchRefused() {
    return this.message !== null && this.message === this.searchRefusal;
  }

  /** What the list's page says about tonight. Null once nobody else is on the list. */
  get summary(): {
    /** For the time in `next`. */
    credits: ShowtimesCredit[]; detail: string; isOn: boolean;
    /** The next showing of the pick, for a theater. */
    next: string | null; title: string;
  } | null {
    if (this.loadState === 'gone' || (this.loadState === 'loaded' && this.people.length < 2)) return null;

    const { area, pick } = this;
    const hasVote = this.vote !== null || this.onePhone !== null;
    const showing = this.movies.find(({ movie }) => movie.tmdbId === pick?.movie.tmdbId)?.showings?.[0];

    return {
      credits: showing ? this.credits : [],
      detail: this.loadState === 'loading' ? '' : this.detail,
      isOn: pick !== null || hasVote,
      next: showing ? `Next: ${describeShowing(showing, area.date)}` : null,
      title: pick ? `Tonight: ${pick.movie.title}` : !hasVote ? 'Pick for tonight'
        : area.place === 'home' ? 'Pick for tonight at home' : 'Pick for tonight at a theater',
    };
  }

  private get detail(): string {
    const { onePhone, pick, vote } = this;
    const picker = this.people.find(({ id }) => id === pick?.pickedBy);
    const picked = pick && (!picker ? 'Tonight’s pick'
      : picker.isYou ? 'You picked it' : `Picked by ${namesOf([picker])}`);

    if (this.hasRunOut) return picked ?? 'Every movie’s last showing has started';
    if (onePhone) return isOnePhoneFinished(onePhone) ? picked ?? EVERYONE_VOTED : 'You’re voting on this device';
    if (!vote || (vote.result && picked)) return picked ?? 'Vote on what to watch';
    if (!vote.youAreInIt) return `${namesOf(vote.people)} are voting`;
    if (vote.result) return EVERYONE_VOTED;

    const others = vote.people.filter(({ isYou }) => !isYou);
    const unfinished = others.filter(({ finished }) => !finished);

    if (this.hasFinished) return `Waiting for ${namesOf(unfinished)}`;
    if (unfinished.length > 0) return 'A vote is open';

    return `${namesOf(others)} ${others.length === 1 ? 'is' : 'are'} waiting for you`;
  }

  private get hasFinished() {
    return this.vote?.people.some(({ finished, isYou }) => isYou && finished) ?? false;
  }

  private get ballot(): Ballot {
    const movies = this.vote?.movies ?? [];
    const saved = movies.flatMap(({ movie, yourAnswer }) =>
      (yourAnswer ? [[movie.tmdbId, yourAnswer] as const] : []));

    return openBallot(movies, { ...Object.fromEntries(saved), ...this.unsaved }, this.wentBackTo);
  }

  /** The person has answered everything, and the server doesn't know that yet. */
  private get needsFinish() {
    const { vote } = this;

    if (!vote?.youAreInIt || this.hasFinished) return false;

    return (vote.place === 'home' || vote.movies.length > 0)
      && vote.movies.every(({ yourAnswer }) => yourAnswer !== null);
  }

  private async ask<T>(method: string, path: string, body?: object): Promise<T> {
    let response: Response;
    let payload;

    try {
      response = await fetch(`/api/watchlist/shared/${encodeURIComponent(this.listId)}${path}`, {
        cache: 'no-store',
        // An answer still goes out when the page is closed right after it.
        keepalive: method === 'PUT',
        method,
        ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
      });
      payload = response.status === 204 ? null : await response.json();
    } catch {
      throw new Refusal(0);
    }

    if (!response.ok) throw new Refusal(response.status, payload?.code, payload?.resetsAt);

    return payload as T;
  }

  async load() {
    if (this.loadState === 'loading') this.restoreOnePhone();
    await this.read();
    // The page may have been closed before all of it was sent.
    if (this.needsFinish || hasAny(this.unsaved)) void this.save();
  }

  /** Takes movies out of the vote once their last showing has started. */
  leaveOutStarted() {
    const { onePhone, vote } = this;
    const nextOnePhone = onePhone && keepOnePhonePlaying(onePhone, Date.now());
    const nextVote = vote && keepVotePlaying(vote, Date.now());

    if (nextOnePhone === onePhone && nextVote === vote) return;

    if (nextOnePhone !== onePhone) this.keepOnePhone(nextOnePhone);
    this.vote = nextVote;
    this.changed();
    // The only one still to answer may have been among them.
    if (this.needsFinish) void this.save();
  }

  /** Reads the vote again. A failed read keeps what is on screen. */
  async read() {
    this.latest += 1;
    const start = this.latest;
    this.leaveOutStarted();

    if (this.onePhone && isOnePhoneOver(this.onePhone, Date.now())) {
      this.keepOnePhone(null);
      this.message = OVER;
      this.changed();
    }

    try {
      const [{ people }, { vote }, { pick }] = await Promise.all([
        this.ask<{ people: ListPerson[] }>('GET', '/people'),
        this.ask<{ vote: VoteView | null }>('GET', '/vote'),
        this.ask<{ pick: PickView | null }>('GET', '/pick'),
      ]);

      if (start !== this.latest) return;

      this.people = people;
      this.pick = pick;
      this.show(vote);
      // Someone else's newer vote. One still going around on this device goes on.
      if (vote && this.onePhone && isOnePhoneFinished(this.onePhone)) {
        this.keepOnePhone(null);
        this.message = REPLACED;
      }
      this.loadState = 'loaded';
    } catch (error) {
      if (start !== this.latest) return;

      const { code, status } = error as Refusal;

      if (code === 'list_not_found') {
        this.show(null);
        this.keepOnePhone(null);
        this.message = null;
        this.loadState = 'gone';
      } else {
        if (this.loadState !== 'loaded') this.loadState = 'failed';
        if (status === 401) this.message = SIGNED_OUT;
      }
    }

    this.changed();
  }

  private show(next: VoteView | null) {
    if (next?.id !== this.vote?.id) {
      if (this.vote?.youAreInIt) this.message = next ? REPLACED : OVER;
      else if (next && this.message === OVER) this.message = REPLACED;
      this.unsaved = {};
      this.cantSave = false;
      this.wentBackTo = null;
    }

    this.vote = next && keepVotePlaying(next, Date.now());
  }

  /** Kept for this tab only, because phones reload pages that were out of sight. */
  private keepOnePhone(next: OnePhoneVote | null) {
    this.onePhone = next;

    try {
      if (next) sessionStorage.setItem(this.storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(this.storageKey);
    } catch {
      // Then it lasts until the page is reloaded.
    }
  }

  private restoreOnePhone() {
    try {
      this.onePhone = JSON.parse(sessionStorage.getItem(this.storageKey) ?? 'null') as OnePhoneVote | null;
    } catch {
      this.onePhone = null;
    }
  }

  takePhone() {
    if (this.onePhone) this.keepOnePhone({ ...this.onePhone, isHandingOver: false });
    this.changed();
  }

  answer(answer: VoteAnswer) {
    const { step } = this;
    this.message = null;

    if (this.onePhone) {
      this.keepOnePhone(answerOnOnePhone(this.onePhone, answer));
    } else if (step.kind === 'movie') {
      const { answers, index, movies } = step.ballot;
      const { tmdbId } = movies[index].movie;
      this.wentBackTo = null;

      // The same answer again needs no saving.
      if (answers[tmdbId] !== answer) {
        this.unsaved = { ...this.unsaved, [tmdbId]: answer };
        void this.save();
      }
    }

    this.changed();
  }

  /** To the movie before, or from waiting to the last one. */
  goBack() {
    this.message = null;

    if (this.onePhone) {
      const wentBackTo = previousIn(onePhoneBallot(this.onePhone)) ?? this.onePhone.wentBackTo;
      this.keepOnePhone({ ...this.onePhone, wentBackTo });
    } else {
      this.wentBackTo = previousIn(this.ballot) ?? this.wentBackTo;
    }

    this.changed();
  }

  /**
   * Sends the answers, and then that the person has finished. One request at a time:
   * with two at once, an older answer could be saved last.
   */
  private async save() {
    if (this.isSaving) return;

    this.isSaving = true;
    let refusal: Refusal | null = null;

    while (!refusal && this.vote && (hasAny(this.unsaved) || this.needsFinish)) {
      refusal = await this.saveNext(this.vote.id);
    }

    // Before the vote is read again, because an answer given meanwhile must be sent.
    this.isSaving = false;
    if (refusal) await this.giveUp(refusal);
  }

  /** Returns why there is no use in going on, if so. */
  private async saveNext(voteId: string): Promise<Refusal | null> {
    const sent = this.unsaved;
    this.latest += 1;

    try {
      const { vote } = await (hasAny(sent)
        ? this.ask<{ vote: VoteView }>('PUT', `/vote/${voteId}/answers`, { answers: sent })
        : this.ask<{ vote: VoteView }>('PUT', `/vote/${voteId}/finish`));
      this.latest += 1;

      if (this.vote?.id === voteId) {
        // An answer changed meanwhile goes next.
        this.unsaved = Object.fromEntries(Object.entries(this.unsaved)
          .filter(([id, answer]) => sent[Number(id)] !== answer));
        this.cantSave = false;
        this.show(vote);
        this.changed();
      }

      return null;
    } catch (error) {
      const refusal = error as Refusal;
      this.latest += 1;

      if (this.vote?.id !== voteId) return null;
      if (refusal.isFinal || refusal.status === 401) return refusal;

      this.cantSave = true;
      this.changed();
      await wait(RETRY_MS);

      return null;
    }
  }

  /** Lets go of the answers that can't be saved, and says so. */
  private async giveUp({ code, status }: Refusal) {
    const lostAnswer = hasAny(this.unsaved);
    this.unsaved = {};
    this.cantSave = false;
    await this.read();

    if (lostAnswer && status !== 401) {
      this.message = code === 'answers_closed'
        ? 'Everyone had finished already, so your last change wasn’t saved.'
        : code === 'vote_over' || code === 'not_in_vote'
          ? 'That vote is over, so your last answer wasn’t saved.'
          : 'Your last answer wasn’t saved. Please answer again.';
      this.changed();
    }
  }

  setName(name: string) {
    return this.change(async () => {
      this.people = (await this.ask<{ people: ListPerson[] }>('PUT', '/people/me', { name })).people;
    });
  }

  /** `others` are who else is watching. `zip` is for a theater, and null for home. */
  start(others: ListPerson[], onOnePhone: boolean, zip: string | null = null) {
    const memberIds = others.map(({ id }) => id);
    const theater = zip === null ? undefined : { date: toLocalDate(new Date()), zip };

    return this.change(async () => {
      if (onOnePhone) {
        const people = [...this.people.filter(({ isYou }) => isYou), ...others];
        const { credits = [], movies } = await this.askForOnePhone(memberIds, [], theater);
        this.keepOnePhone(startOnePhone(people, movies, Date.now(), theater && { ...theater, credits }));

        return;
      }

      const { started, vote } = await this.ask<{ started: boolean; vote: VoteView }>(
        'POST', '/vote', { memberIds, ...(theater && { ...theater, place: 'theater' }) },
      );
      this.show(vote);
      if (started) this.pick = null;
      else this.message = 'A vote was already open. This is it.';
    }, zip ?? undefined);
  }

  private askForOnePhone(memberIds: string[], offered: number[], theater?: { date: string; zip: string }) {
    return this.ask<{ credits?: ShowtimesCredit[]; movies: OfferedMovie[] }>('POST', '/one-phone-vote', {
      memberIds, offered, ...(theater && { date: theater.date, place: 'theater', zip: theater.zip }),
    });
  }

  addMore() {
    const { onePhone, vote } = this;

    return this.change(async () => {
      if (onePhone) {
        const { theater } = onePhone;
        const { credits, movies } = await this.askForOnePhone(
          onePhone.people.filter(({ isYou }) => !isYou).map(({ id }) => id),
          theater?.offered ?? onePhone.movies.map(({ movie }) => movie.tmdbId),
          theater,
        );
        // Some may have run out while the theaters were searched.
        this.keepOnePhone(addToOnePhone(this.onePhone ?? onePhone, movies, credits));
      } else if (vote) {
        // Someone else may have asked first, which leaves the same vote to go on with.
        this.show((await this.ask<{ vote: VoteView }>('POST', `/vote/${vote.id}/more`)).vote);
        this.wentBackTo = null;
      }
    }, this.area.zip, true);
  }

  choose(tmdbId: number) {
    this.leaveOutStarted();

    return this.change(async () => {
      if (this.area.place === 'theater' && !this.movies.some(({ movie }) => movie.tmdbId === tmdbId)) {
        throw new Refusal(409, 'movie_ran_out');
      }
      this.pick = (await this.ask<{ pick: PickView | null }>('PUT', '/pick', { tmdbId })).pick;
    });
  }

  /** Ends the vote for everyone in it, or the one on this device. */
  async startOver() {
    if (this.isBusy) return;

    if (this.onePhone) {
      this.keepOnePhone(null);
      this.message = null;
      this.changed();
      await this.load();

      return;
    }

    await this.change(async () => {
      if (this.vote) await this.ask('DELETE', `/vote/${this.vote.id}`);
      this.show(null);
      this.message = null;
    });
  }

  /** The person is doing something about it. */
  forgetMessage() {
    this.message = null;
    this.changed();
  }

  /** `zip` is for searching theaters, and `isMore` for adding to a vote. */
  private async change(work: () => Promise<void>, zip?: string, isMore = false) {
    if (this.isBusy) return;

    this.isBusy = true;
    this.isAddingMore = isMore;
    this.latest += 1;
    this.forgetMessage();

    try {
      await work();
      this.latest += 1;
    } catch (error) {
      const refusal = error as Refusal;
      this.latest += 1;
      const isSearch = SEARCH_REFUSALS.includes(refusal.code);
      if (refusal.isFinal && refusal.code !== 'no_movies' && !isSearch) await this.read();
      this.message = refusal.status === 401 ? SIGNED_OUT : this.explain(refusal, isMore, zip);
      this.searchRefusal = isSearch ? this.message : null;
    }

    this.isBusy = false;
    this.isAddingMore = false;
    this.changed();
  }

  private explain({ code, resetsAt }: Refusal, isMore: boolean, zip?: string): string {
    switch (code) {
      case 'no_movies':
        return isMore ? 'There are no more movies on this list to vote on.'
          : `There’s nothing here to vote on yet. A movie counts ${zip ? '' : 'once it can be watched at home, '}if nobody who’s watching has seen it.`;
      case 'unknown_zip':
        return `We don’t know ZIP code ${zip}. Check it, or try another one nearby.`;
      case 'nothing_playing':
        return `Nothing ${isMore ? 'else ' : ''}on this list plays tonight near ${zip}.`;
      case 'too_many_lookups':
        return `You’ve searched theaters five times today, which is the most for one day. You can search again ${resetsAt ? describeReset(resetsAt) : 'tomorrow'}.`;
      case 'showtimes_limit_reached':
        return `This week’s showtimes searches are used up. They start again ${resetsAt ? describeReset(resetsAt) : 'on Monday'}.`;
      case 'showtimes_busy':
        return SHOWTIMES_BUSY;
      case 'showtimes_unavailable':
        return 'Showtimes can’t be checked right now. Try again later.';
      case 'movie_ran_out':
        return 'That movie’s last showing has started. Choose another one.';
      case 'member_not_found':
        return 'Someone has left this list. Check who’s watching, then try again.';
      case 'movie_not_found':
        return 'That movie isn’t on the list any more.';
      case 'vote_over':
      case 'not_in_vote':
        return OVER;
      case 'name_required':
        return 'Choose the name others see first, then try again.';
      default:
        return 'That didn’t work. Check your connection, then try again.';
    }
  }
}
