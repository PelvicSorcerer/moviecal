'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';

import { formatRuntime } from '../../../lib/movie-page';
import { describeTotals, namesOf, type Ballot } from '../../../lib/watchlist-vote/ballot';
import { keepCrossingOut, startCrossingOut, type CrossingOut } from '../../../lib/watchlist-vote/crossing-out';
import { describeArea, describeShowing, describeTimes, toTheaters } from '../../../lib/watchlist-vote/still-playing';
import type { ListPerson, MoviePlace, OfferedMovie, VoteAnswer } from '../../../lib/watchlist-vote/types';
import { NAME_LIMITS, findNameProblem, tidyName } from '../../friends/friends-requests';
import { MoviePoster, getMoviePosterUrl } from '../../movie-poster';
import { Alert, Badge, Button, Card, EmptyState, PageHeader, TextField } from '../../ui';
import { once, toOrdinal } from '../help-me-order';
import { ShowtimesCredits, Theater, TIMES_CAN_CHANGE } from '../showtimes-panel';
import { CrossOut } from './cross-out';
import { TheaterPlaceFields, useTheaterPlace } from './theater-place';
import type { TonightsVote, VoteStep } from './tonights-vote';
import { useFollowing, useTonightsVote } from './use-tonights-vote';
import { Actions, Heading, useHeadingFocus } from './vote-parts';

const ANSWERS: Array<[VoteAnswer, string]> = [
  ['yes', 'Yes, tonight'], ['fine', 'I’d be fine with it'], ['no', 'Not tonight'],
];
const CHOICE = '-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-subtle';
const nameOf = ({ name }: ListPerson) => name ?? 'Someone with no name yet';
const describePlace = ({ order, position }: MoviePlace) =>
  `${toOrdinal(position)} in ${order === 'everyone' ? 'everyone’s order' : 'the list order'}`;

function NameForm({ tonight }: { tonight: TonightsVote }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = findNameProblem(name, NAME_LIMITS.person);
    setProblem(found);
    if (!found) void tonight.setName(tidyName(name));
  }

  return (
    <form className="flex flex-col gap-4 p-4 sm:p-6" onSubmit={submit}>
      <Heading detail="Everyone on this list sees this name when you choose a movie together. They don’t see your email.">
        What should the others call you?
      </Heading>
      <TextField
        label="Your name"
        autoComplete="given-name"
        className="sm:max-w-sm"
        error={problem}
        value={name}
        onChange={(event) => { setName(event.target.value); setProblem(null); }}
      />
      <Button type="submit" variant="primary" className="sm:self-start" aria-disabled={tonight.isBusy || undefined}>
        {tonight.isBusy ? 'Saving…' : 'Continue'}
      </Button>
    </form>
  );
}

function SetUp({ tonight }: { tonight: TonightsVote }) {
  const [isAtTheater, setIsAtTheater] = useState(false);
  const place = useTheaterPlace(isAtTheater, () => tonight.forgetMessage());
  const homeRef = useRef<HTMLInputElement>(null);
  const [absentIds, setAbsentIds] = useState<string[]>([]);
  const [isOnOnePhone, setIsOnOnePhone] = useState(false);
  const others = tonight.people.filter(({ isYou }) => !isYou);
  const watching = others.filter(({ id }) => !absentIds.includes(id));

  const isSearching = tonight.isBusy && isAtTheater;

  function choosePlace(atTheater: boolean) {
    setIsAtTheater(atTheater);
    tonight.forgetMessage();
  }

  if (others.length === 0) {
    return (
      <EmptyState
        className="border-0!"
        title="Nobody to vote with yet"
        description="You can vote once someone else is on this list."
      />
    );
  }

  return (
    <>
      {/* A search can take a while, and what it was started with holds for the whole vote. */}
      <fieldset disabled={isSearching} className="flex min-w-0 flex-col gap-6 p-4 sm:p-6">
        {tonight.isSearchRefused && isAtTheater ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={place.edit}>Use another ZIP</Button>
            <Button onClick={() => { choosePlace(false); homeRef.current?.focus(); }}>Watch at home</Button>
          </div>
        ) : null}
        <fieldset>
          <legend><h2 className="text-lg font-semibold text-ink">Who’s watching?</h2></legend>
          {tonight.people.filter(({ isYou }) => isYou).map(({ id, name }) => (
            <p key={id} className="flex min-h-11 items-center text-sm text-ink">{`${name} (you)`}</p>
          ))}
          {others.map((person) => (
            <label key={person.id} className={CHOICE}>
              <input
                type="checkbox"
                className="size-5 shrink-0 accent-accent"
                checked={watching.includes(person)}
                onChange={() => setAbsentIds((ids) => (
                  ids.includes(person.id) ? ids.filter((id) => id !== person.id) : [...ids, person.id]
                ))}
              />
              <span className="min-w-0 font-medium text-ink [overflow-wrap:anywhere]">{nameOf(person)}</span>
            </label>
          ))}
          <p role="status" className="text-sm text-muted">
            {watching.length === 0 ? 'Choose at least one other person.' : ''}
          </p>
        </fieldset>
        <fieldset>
          <legend className="text-lg font-semibold text-ink">Where are you watching?</legend>
          {([[false, 'At home'], [true, 'At a theater']] as const).map(([value, label]) => (
            <label key={label} className={CHOICE}>
              <input
                ref={value ? undefined : homeRef}
                type="radio"
                name="where"
                className="size-5 shrink-0 accent-accent"
                checked={isAtTheater === value}
                onChange={() => choosePlace(value)}
              />
              <span className="font-medium text-ink">{label}</span>
            </label>
          ))}
        </fieldset>
        {isAtTheater ? <TheaterPlaceFields place={place} /> : null}
        <fieldset>
          <legend className="text-lg font-semibold text-ink">How do you want to vote?</legend>
          {([[false, 'On our own phones'], [true, 'Pass one phone around']] as const).map(([value, label]) => (
            <label key={label} className={CHOICE}>
              <input
                type="radio"
                name="how-to-vote"
                className="size-5 shrink-0 accent-accent"
                checked={isOnOnePhone === value}
                onChange={() => setIsOnOnePhone(value)}
              />
              <span className="font-medium text-ink">{label}</span>
            </label>
          ))}
          <p className="text-sm text-muted">
            {isOnOnePhone ? 'You take turns on this device. The answers stay on it.'
              : 'Each of you votes in MovieCal, in the app or here. You all see the result once everyone has finished.'}
          </p>
        </fieldset>
      </fieldset>
      <Actions>
        <Button
          variant="primary"
          disabled={watching.length === 0 || (isAtTheater && place.zip === null)}
          aria-disabled={tonight.isBusy || undefined}
          onClick={() => void tonight.start(watching, isOnOnePhone, isAtTheater ? place.zip : null)}
        >
          {isSearching ? 'Finding what’s playing…' : tonight.isBusy ? 'Starting…'
            : isAtTheater && place.zip ? `Start near ${place.zip}` : 'Start'}
        </Button>
      </Actions>
    </>
  );
}

function VoteOnMovie({ ballot: { answers, index, movies }, tonight }: { ballot: Ballot; tonight: TonightsVote }) {
  const { genres, movie, runtimeMinutes, showings } = movies[index];
  const poster = getMoviePosterUrl(movie.posterPath, 'medium');
  const count = `${index + 1} of ${movies.length}`;
  const posterClass = 'aspect-2/3 h-[min(34vh,22rem)] min-h-36 rounded-md border border-line bg-subtle object-cover';

  return (
    <>
      <div className="flex flex-col items-center gap-2 p-4 text-center sm:p-6">
        <p className="text-sm text-muted">
          <span aria-hidden="true">{`${count} · `}</span>
          {describeArea(tonight.area)}
        </p>
        {poster ? <img src={poster} alt="" className={posterClass} /> : (
          <span aria-hidden="true" className={`${posterClass} flex items-center justify-center text-sm text-muted`}>
            No poster
          </span>
        )}
        <h2 className="text-xl font-semibold text-ink [overflow-wrap:anywhere]">
          {movie.title}
          <span className="sr-only">{` Movie ${count}`}</span>
        </h2>
        <p className="text-sm text-muted empty:hidden">
          {[runtimeMinutes ? formatRuntime(runtimeMinutes) : null, genres[0]].filter(Boolean).join(' · ')}
        </p>
        {showings ? <p className="text-sm text-muted">{describeTimes(showings, tonight.area.date)}</p> : null}
        <div className="text-xs text-muted empty:hidden"><ShowtimesCredits credits={tonight.credits} /></div>
      </div>
      <Actions>
        {ANSWERS.map(([answer, label]) => {
          const isGiven = answers[movie.tmdbId] === answer;

          return (
            <Button
              key={answer}
              variant={answer === 'yes' ? 'primary' : 'secondary'}
              aria-pressed={isGiven}
              onClick={once(() => tonight.answer(answer))}
            >
              {isGiven ? <span aria-hidden="true">✓</span> : null}
              {label}
            </Button>
          );
        })}
        {index > 0 ? <Button variant="quiet" onClick={() => tonight.goBack()}>Previous movie</Button> : null}
      </Actions>
    </>
  );
}

function Waiting({ tonight }: { tonight: TonightsVote }) {
  const people = tonight.vote?.people ?? [];
  const unfinished = people.filter(({ finished, isYou }) => !isYou && !finished);

  return (
    <>
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        <Heading detail="The result shows here once everyone has finished.">
          {unfinished.length > 0 ? `Waiting for ${namesOf(unfinished)}` : 'Saving your answers'}
        </Heading>
        <ul className="divide-y divide-line border-t border-line">
          {people.map((person) => (
            <li key={person.id} className="flex min-h-11 items-center justify-between gap-4 py-2 text-sm">
              <span className="min-w-0 font-medium text-ink [overflow-wrap:anywhere]">
                {person.isYou ? 'You' : nameOf(person)}
              </span>
              <span className="shrink-0 text-muted">
                {person.isYou || person.finished ? 'Finished' : 'Still answering'}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Actions><Button onClick={() => tonight.goBack()}>Change my answers</Button></Actions>
    </>
  );
}

type ResultProps = { result: Extract<VoteStep, { kind: 'result' }>['result']; tonight: TonightsVote };

/** The result, or people crossing its best movies out, which only this page knows about. */
function Result({ result, tonight }: ResultProps) {
  const [started, setCrossing] = useState<CrossingOut | null>(null);
  // Movies can leave the vote meanwhile.
  const crossing = started && keepCrossingOut(started, tonight.movies);
  const ref = useHeadingFocus(crossing ? `${crossing.crossedOut.length} crossed out` : 'result');

  return (
    <div ref={ref} className="scroll-mt-4">
      {crossing
        ? <CrossOut crossing={crossing} tonight={tonight} onChange={setCrossing} onClose={() => setCrossing(null)} />
        : <BestMatches result={result} tonight={tonight} onCrossOut={setCrossing} />}
    </div>
  );
}

/** All of a movie's showings that the vote knows of. Opening them looks nothing up. */
function AllTimes({ offered, tonight }: { offered: OfferedMovie; tonight: TonightsVote }) {
  const [isOpen, setIsOpen] = useState(false);
  const id = useId();
  const { movie: { title }, showings = [] } = offered;

  return (
    <div className="flex flex-col items-start gap-3 pl-9 text-sm">
      <Button
        variant="quiet"
        // Under the movie's words, next to its poster.
        className="ml-13.5 sm:ml-16"
        aria-controls={id}
        aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
      >
        <span>
          {showings.length === 1 ? 'Time and tickets' : `All ${showings.length} times`}{' '}
          <span className="sr-only">{`for ${title}`}</span>
        </span>
      </Button>
      <div id={id} hidden={!isOpen} className="pb-2 text-muted">
        <ul className="flex flex-col gap-5">
          {toTheaters(showings).map((theater) => (
            <Theater
              key={theater.id}
              date={tonight.area.date ?? ''}
              heading="h3"
              movieTitle={title}
              theater={theater}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

function BestMatches({ onCrossOut, result, tonight }: ResultProps & {
  onCrossOut: (crossing: CrossingOut) => void;
}) {
  /** The movie the person chose here. Otherwise the pick, or the best one. */
  const [chosenId, setChosenId] = useState<number | null>(null);
  const suitable = result.movies.filter(({ no }) => no === 0);
  const pickedId = tonight.pick?.movie.tmdbId;
  const shownId = [chosenId, pickedId].find((id) => suitable.some(({ tmdbId }) => tmdbId === id))
    ?? suitable[0]?.tmdbId;
  const others = result.movies.length - suitable.length;
  const isPicked = shownId !== undefined && shownId === pickedId;

  return (
    <>
      <div className="flex flex-col gap-4 p-4 sm:p-6">
        {suitable.length === 0 ? (
          <Heading detail="Each of these movies got a “Not tonight”. You can go on with more movies from the list.">
            Nothing suits everyone
          </Heading>
        ) : (
          <>
            <Heading detail={tonight.area.place === 'home' ? 'Everyone has answered.' : describeArea(tonight.area)}>
              Best for tonight
            </Heading>
            <fieldset className="divide-y divide-line border-y border-line">
              <legend className="sr-only">Movies that suit everyone, best first</legend>
              {suitable.map((total) => {
                const offered = tonight.movies.find(({ movie }) => movie.tmdbId === total.tmdbId);

                const next = offered?.showings?.[0];

                return offered ? (
                  <div key={total.tmdbId}>
                    <label className="flex cursor-pointer items-center gap-4 py-3 text-sm">
                      <input
                        type="radio"
                        name="tonight"
                        className="size-5 shrink-0 accent-accent"
                        checked={total.tmdbId === shownId}
                        onChange={() => setChosenId(total.tmdbId)}
                      />
                      <span aria-hidden="true">
                        <MoviePoster posterPath={offered.movie.posterPath} title={offered.movie.title} />
                      </span>
                      <span className="flex min-w-0 flex-col items-start gap-1 [overflow-wrap:anywhere]">
                        <span className="text-base font-semibold text-ink">{offered.movie.title}</span>{' '}
                        <span className="text-muted">{describeTotals(total)}</span>{' '}
                        {offered.place ? <span className="text-muted">{describePlace(offered.place)}</span> : null}{' '}
                        {next ? (
                          <>
                            <span className="text-muted">
                              <span aria-hidden="true">{describeShowing(next, tonight.area.date)}</span>
                              <span className="sr-only">{describeShowing(next, tonight.area.date, true)}</span>
                            </span>
                            {' '}
                          </>
                        ) : null}
                        {total.tmdbId === pickedId ? <Badge tone="accent">Tonight’s pick</Badge> : null}
                      </span>
                    </label>
                    {next ? <AllTimes offered={offered} tonight={tonight} /> : null}
                  </div>
                ) : null;
              })}
            </fieldset>
            {others > 0 ? (
              <p className="text-sm text-muted">
                {`${others} other ${others === 1 ? 'movie' : 'movies'} didn’t suit everyone.`}
              </p>
            ) : null}
            {tonight.area.place === 'theater' ? (
              <div className="flex flex-col gap-1 text-sm text-muted">
                <p>{TIMES_CAN_CHANGE}</p>
                <ShowtimesCredits credits={tonight.credits} />
              </div>
            ) : null}
          </>
        )}
      </div>
      <Actions>
        {shownId !== undefined ? (
          <Button
            variant="primary"
            aria-disabled={tonight.isBusy || isPicked || undefined}
            onClick={() => { if (!isPicked) void tonight.choose(shownId); }}
          >
            {isPicked ? '✓ Tonight’s pick' : 'Watch this one'}
          </Button>
        ) : null}
        {suitable.length > 1 ? (
          <Button
            onClick={once(() => {
              const crossing = startCrossingOut(tonight.voters, tonight.movies, result.movies);
              if (crossing) onCrossOut(crossing);
            })}
          >
            Cross them out
            <span className="sr-only">, taking turns on this device until one movie is left</span>
          </Button>
        ) : null}
        <MoreButton tonight={tonight} isMain={shownId === undefined} />
      </Actions>
    </>
  );
}

function MoreButton({ isMain = false, tonight }: { isMain?: boolean; tonight: TonightsVote }) {
  // Fewer than eight may be left to play tonight.
  const [label, busy] = tonight.area.place === 'home'
    ? ['Try 8 more', 'Try 8 more'] : ['Try more', 'Finding what’s playing…'];

  return (
    <Button
      variant={isMain ? 'primary' : 'secondary'}
      aria-disabled={tonight.isBusy || undefined}
      onClick={once(() => void tonight.addMore())}
    >
      {tonight.isAddingMore ? busy : label}
    </Button>
  );
}

/** For a vote for a theater that went on until nothing in it plays any more. */
function RanOut({ tonight }: { tonight: TonightsVote }) {
  return (
    <>
      <div className="px-4 py-12 text-center sm:px-6">
        <Heading detail="The last showing of every movie in this vote has started. You can start another vote, also for watching at home.">
          Nothing left tonight
        </Heading>
      </div>
      <Actions>
        <Button
          variant="primary"
          aria-disabled={tonight.isBusy || undefined}
          onClick={once(() => void tonight.startOver())}
        >
          Start another vote
        </Button>
        {tonight.onePhone || tonight.vote?.result ? <MoreButton tonight={tonight} /> : null}
      </Actions>
    </>
  );
}

function Step({ step, tonight }: { step: VoteStep; tonight: TonightsVote }) {
  switch (step.kind) {
    case 'loading':
      return <p role="status" className="p-4 text-sm text-muted sm:p-6">Loading the vote…</p>;
    case 'failed':
      return (
        <EmptyState
          className="border-0!"
          title="We couldn’t load the vote"
          description="Check your connection, then try again."
          action={<Button onClick={() => void tonight.load()}>Try again</Button>}
        />
      );
    case 'gone':
      return (
        <EmptyState
          className="border-0!"
          title="This list isn’t available"
          description="It was removed, or you’re no longer on it."
        />
      );
    case 'not-asked':
      return (
        <EmptyState
          className="border-0!"
          title="A vote is open"
          description={`${namesOf(tonight.vote?.people ?? [])} are choosing a movie. You weren’t asked this time.`}
        />
      );
    case 'name':
      return <NameForm tonight={tonight} />;
    case 'set-up':
      return <SetUp tonight={tonight} />;
    case 'hand-over': {
      const { name } = step.person;

      return (
        <>
          <div className="px-4 py-12 text-center sm:px-6">
            <Heading detail="Everyone answers by themselves. You see the result together at the end.">
              {name ? `Pass the phone to ${name}` : 'Pass the phone to the next person'}
            </Heading>
          </div>
          <Actions>
            <Button variant="primary" onClick={once(() => tonight.takePhone())}>
              {name ? `I’m ${name}` : 'I have the phone'}
            </Button>
          </Actions>
        </>
      );
    }
    case 'movie':
      return <VoteOnMovie ballot={step.ballot} tonight={tonight} />;
    case 'waiting':
      return <Waiting tonight={tonight} />;
    case 'ran-out':
      return <RanOut tonight={tonight} />;
    case 'result':
      return <Result key={tonight.onePhone ? 'this device' : tonight.vote?.id} result={step.result} tonight={tonight} />;
  }
}

/** Changes when another screen shows. */
function keyOf(step: VoteStep): string {
  switch (step.kind) {
    case 'movie':
      return `movie ${step.ballot.movies[step.ballot.index].movie.tmdbId}`;
    case 'hand-over':
      return `hand-over ${step.person.id}`;
    default:
      return step.kind;
  }
}

/** Choosing a movie for tonight on a shared list, with the words of the app (`VoteScreen.swift`). */
export function VotePageClient({ accountId, listId }: { accountId: string; listId: string }) {
  const tonight = useTonightsVote(accountId, listId);
  const [endingId, setEndingId] = useState<string | null>(null);
  const { canStartOver, notice, ranOutText, step } = tonight;
  const key = keyOf(step);
  const stepRef = useHeadingFocus(key);
  // The question is about one vote, so it goes when another vote takes its place.
  const voteId = tonight.onePhone ? 'this device' : tonight.vote?.id ?? null;
  const isStartingOver = voteId !== null && endingId === voteId;
  useFollowing(tonight);
  const noticeRef = useRef<HTMLDivElement>(null);

  // The button that failed can be a long way down.
  useEffect(() => {
    if (notice) noticeRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [notice]);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <PageHeader
        title="Pick for tonight"
        back={{ href: `/watchlist/${listId}`, label: 'Back to the list' }}
        actions={canStartOver && !isStartingOver
          ? <Button variant="quiet" className="-ml-4 sm:ml-0" onClick={() => setEndingId(voteId)}>Start over</Button> : null}
      />
      {canStartOver && isStartingOver ? (
        <Alert
          role="group"
          aria-label="Start over?"
          title="Start over?"
          action={(
            <>
              <Button
                variant="danger"
                aria-disabled={tonight.isBusy || undefined}
                onClick={() => { setEndingId(null); void tonight.startOver(); }}
              >
                Yes, start over
              </Button>
              <Button autoFocus onClick={() => setEndingId(null)}>Cancel</Button>
            </>
          )}
        >
          {tonight.onePhone ? 'This deletes the answers on this device.'
            : 'This ends the vote for everyone in it and deletes the answers.'}
        </Alert>
      ) : null}
      <div ref={noticeRef} aria-live="polite" className="flex scroll-mt-4 flex-col gap-4 empty:-mb-6">
        {notice ? <Alert role={undefined}>{notice}</Alert> : null}
        {ranOutText ? <p className="text-sm text-muted">{ranOutText}</p> : null}
      </div>
      <div ref={stepRef} className="scroll-mt-4">
        <Card flush><Step key={key} step={step} tonight={tonight} /></Card>
      </div>
    </div>
  );
}
