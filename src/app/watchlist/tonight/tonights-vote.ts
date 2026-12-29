import {
  addToOnePhone, answerOnOnePhone, isOnePhoneFinished, isOnePhoneOver, namesOf, onePhoneBallot,
  onePhoneResult, openBallot, previousIn, startOnePhone,
  type Answers, type Ballot, type OnePhoneVote,
} from '../../../lib/watchlist-vote/ballot';
import type { VoteErrorCode } from '../../../lib/watchlist-vote/errors';
import type {
  ListPerson, OfferedMovie, PickView, VoteAnswer, VoteView,
} from '../../../lib/watchlist-vote/types';

type Result = NonNullable<VoteView['result']>;

export type VoteStep =
  | { kind: 'loading' | 'failed' | 'gone' | 'name' | 'set-up' | 'not-asked' | 'waiting' }
  | { kind: 'hand-over'; person: ListPerson }
  | { ballot: Ballot; kind: 'movie' }
  | { kind: 'result'; result: Result };

/** An answer that isn't a yes. No `code` when none came, or for something unexpected. */
class Refusal extends Error {
  constructor(readonly status: number, readonly code?: VoteErrorCode) {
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
  /** The last try to save answers failed. It is tried again until it works. */
  cantSave = false;

  private loadState: 'loading' | 'loaded' | 'failed' | 'gone' = 'loading';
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
      if (isOnePhoneFinished(onePhone)) return { kind: 'result', result: onePhoneResult(onePhone) };

      return onePhone.isHandingOver
        ? { kind: 'hand-over', person: onePhone.people[onePhone.turn] }
        : { ballot: onePhoneBallot(onePhone), kind: 'movie' };
    }

    if (this.loadState !== 'loaded') return { kind: this.loadState };
    if (vote && !vote.youAreInIt) return { kind: 'not-asked' };
    if (this.people.some(({ isYou, name }) => isYou && name === null)) return { kind: 'name' };
    if (!vote) return { kind: 'set-up' };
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

  get canStartOver() {
    return this.onePhone !== null || this.vote?.youAreInIt === true;
  }

  get notice() {
    return this.cantSave
      ? 'We couldn’t save your last answer. Keep this page open, and we’ll keep trying.' : this.message;
  }

  /** What the list's page says about tonight. Null once nobody else is on the list. */
  get summary(): { detail: string; isOn: boolean; title: string } | null {
    if (this.loadState === 'gone' || (this.loadState === 'loaded' && this.people.length < 2)) return null;

    return {
      detail: this.loadState === 'loading' ? '' : this.detail,
      isOn: this.pick !== null || this.vote !== null || this.onePhone !== null,
      title: this.pick ? `Tonight: ${this.pick.movie.title}` : 'Pick for tonight',
    };
  }

  private get detail(): string {
    const { onePhone, pick, vote } = this;
    const picker = this.people.find(({ id }) => id === pick?.pickedBy);
    const picked = pick && (!picker ? 'Tonight’s pick'
      : picker.isYou ? 'You picked it' : `Picked by ${namesOf([picker])}`);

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
    return this.vote?.youAreInIt === true && !this.hasFinished
      && this.vote.movies.every(({ yourAnswer }) => yourAnswer !== null);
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

    if (!response.ok) throw new Refusal(response.status, payload?.code);

    return payload as T;
  }

  async load() {
    if (this.loadState === 'loading') this.restoreOnePhone();
    await this.read();
    // The page may have been closed before all of it was sent.
    if (this.needsFinish || hasAny(this.unsaved)) void this.save();
  }

  /** Reads the vote again. A failed read keeps what is on screen. */
  async read() {
    this.latest += 1;
    const start = this.latest;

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

    this.vote = next;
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

  /** `others` are who else is watching. */
  start(others: ListPerson[], onOnePhone: boolean) {
    const memberIds = others.map(({ id }) => id);

    return this.change(async () => {
      if (onOnePhone) {
        const people = [...this.people.filter(({ isYou }) => isYou), ...others];
        this.keepOnePhone(startOnePhone(people, await this.askForOnePhone(memberIds, []), Date.now()));

        return;
      }

      const { started, vote } = await this.ask<{ started: boolean; vote: VoteView }>('POST', '/vote', { memberIds });
      this.show(vote);
      if (started) this.pick = null;
      else this.message = 'A vote was already open. This is it.';
    });
  }

  private async askForOnePhone(memberIds: string[], offered: number[]) {
    return (await this.ask<{ movies: OfferedMovie[] }>('POST', '/one-phone-vote', { memberIds, offered })).movies;
  }

  addMore() {
    const { onePhone, vote } = this;

    return this.change(async () => {
      if (onePhone) {
        this.keepOnePhone(addToOnePhone(onePhone, await this.askForOnePhone(
          onePhone.people.filter(({ isYou }) => !isYou).map(({ id }) => id),
          onePhone.movies.map(({ movie }) => movie.tmdbId),
        )));
      } else if (vote) {
        // Someone else may have asked first, which leaves the same vote to go on with.
        this.show((await this.ask<{ vote: VoteView }>('POST', `/vote/${vote.id}/more`)).vote);
        this.wentBackTo = null;
      }
    });
  }

  choose(tmdbId: number) {
    return this.change(async () => {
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

  private async change(work: () => Promise<void>) {
    if (this.isBusy) return;

    this.isBusy = true;
    this.message = null;
    this.latest += 1;
    this.changed();

    try {
      await work();
      this.latest += 1;
    } catch (error) {
      const { code, isFinal, status } = error as Refusal;
      this.latest += 1;
      if (isFinal && code !== 'no_movies') await this.read();
      this.message = status === 401 ? SIGNED_OUT : this.explain(code);
    }

    this.isBusy = false;
    this.changed();
  }

  private explain(code?: VoteErrorCode): string {
    switch (code) {
      case 'no_movies':
        return this.movies.length > 0 ? 'There are no more movies on this list to vote on.'
          : 'There’s nothing here to vote on yet. A movie counts once it has left theaters, if nobody who’s watching has seen it.';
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
