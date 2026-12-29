'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { CircleView, MovieInCircles } from '../../lib/friends';
import { moviePageHref } from '../../lib/movie-page';
import { Alert, Badge, Button, ButtonLink, Card, MovieCard } from '../ui';
import { useLocalToday } from '../watchlist/use-local-today';
import { circleHref, circleListsHref } from './circle-href';
import { lookAtMovies } from './friends-memory';
import { inWords } from './plans/plan-words';

const GROUPS = ['in-theaters', 'coming', 'released', 'undated'] as const;

/** In theaters, then coming ones by date, then the rest, newest first, as in the app. */
function sortForToday(movies: MovieInCircles[], today: string) {
  const groupOf = ({ movie }: MovieInCircles): typeof GROUPS[number] => {
    if (!movie.releaseDate) return 'undated';
    if (movie.releaseDate > today) return 'coming';

    return movie.theaterStatus === 'playing' ? 'in-theaters' : 'released';
  };

  return movies.map((shared) => ({ ...shared, group: groupOf(shared) })).sort((left, right) => {
    const byDate = (left.movie.releaseDate ?? '').localeCompare(right.movie.releaseDate ?? '');

    return GROUPS.indexOf(left.group) - GROUPS.indexOf(right.group)
      || (left.group === 'coming' ? byDate : -byDate)
      || left.movie.title.localeCompare(right.movie.title, 'en');
  });
}

/** One circle in which friends want to see a movie. */
interface Line {
  circle: CircleView;
  isEveryone: boolean;
  /** The friends' names, never empty. */
  names: string[];
}

/** A line for each circle, without those where everyone already knows. */
function findLines({ circles: wanting }: MovieInCircles, circles: CircleView[]): Line[] {
  return circles.flatMap((circle) => {
    const interest = wanting.find(({ circleId }) => circleId === circle.id);

    if (!interest || interest.alreadyKnown) return [];

    const friends = circle.members.filter(({ isYou }) => !isYou);
    // Not someone who is no longer in the circle.
    const names = friends.filter(({ id }) => interest.memberIds.includes(id)).map(({ name }) => name);

    return names.length > 0
      ? [{ circle, isEveryone: names.length === friends.length && names.length > 1, names }] : [];
  });
}

/** Such as "You and Ben want to see it", for someone in one circle. */
const describeWho = ({ isEveryone, names }: Line) => (
  isEveryone ? 'Everyone wants to see it' : `${inWords(['You', ...names])} want to see it`
);

/** Asks once for each circle which lists count there. */
export function ListsQuestion({ circle, namesCircle, onDismiss }: {
  circle: CircleView;
  /** For someone in several. */
  namesCircle: boolean;
  onDismiss: () => void;
}) {
  return (
    <Card
      as="section"
      title={namesCircle
        ? `Which lists do you want to compare in ${circle.name}?`
        : 'Which lists do you want to compare with your circle’s?'}
      description="My Watchlist is always compared. You can compare shared lists too, to find more movies you have in common."
    >
      <div className="flex flex-wrap gap-3">
        <ButtonLink href={circleListsHref(circle.id)} variant="primary">Choose lists</ButtonLink>
        <Button onClick={onDismiss}>Just My Watchlist</Button>
      </div>
    </Card>
  );
}

/** For a circle with nobody else in it yet. */
function InviteFriends({ circle, namesCircle }: { circle: CircleView; namesCircle: boolean }) {
  return (
    <Card
      as="section"
      title={namesCircle ? `Invite your friends to ${circle.name}` : 'Invite your friends'}
      description={`It’s only you ${namesCircle ? `in ${circle.name}` : 'here'} so far. Invite your friends to see which movies you all want to see.`}
    >
      <ButtonLink
        href={circleHref(circle.id)}
        variant="primary"
        aria-label={namesCircle ? `Invite a friend to ${circle.name}` : undefined}
      >
        Invite a friend
      </ButtonLink>
    </Card>
  );
}

/**
 * "Friends want to see these too", with each movie once, whichever circles it is
 * shared with. The words speak of wanting to see a movie, never of going.
 */
export function MoviesInCommon({ accountId, circles, movies, offersListsIn }: {
  accountId: string;
  /** All of the person's circles, the one they joined first at the top. */
  circles: CircleView[];
  /** Null when they couldn't be loaded, and undefined while they are. */
  movies: MovieInCircles[] | null | undefined;
  /** Where the person has shared lists that don't count yet, and isn't being asked about them. */
  offersListsIn: CircleView[];
}) {
  const router = useRouter();
  const today = useLocalToday();
  const [isRetrying, startRetry] = useTransition();
  const [newIds, setNewIds] = useState<number[]>([]);
  const isInSeveral = circles.length > 1;
  const withFriends = circles.filter(({ members }) => members.length > 1);

  useEffect(() => {
    if (!movies) return;

    const unseen = circles.flatMap(({ id, members }) => {
      // Everyone there already knows about the others, so they are never new.
      const ids = movies
        .filter(({ circles: wanting }) => (
          wanting.some(({ alreadyKnown, circleId }) => circleId === id && !alreadyKnown)
        ))
        .map(({ movie }) => movie.tmdbId);

      return lookAtMovies({ accountId, memberId: members.find(({ isYou }) => isYou)?.id ?? '' }, ids);
    });
    // A mark stays until the person leaves the page.
    setNewIds((current) => [...current, ...unseen]);
  }, [accountId, circles, movies]);

  const rows = sortForToday(movies ?? [], today).flatMap((shared) => {
    const lines = findLines(shared, circles);

    return lines.length > 0 ? [{ ...shared, lines }] : [];
  });
  const haveKnown = movies?.some(({ circles: wanting }) => wanting.some(({ alreadyKnown, circleId }) => (
    alreadyKnown && circles.some(({ id }) => id === circleId)
  )));

  return (
    <>
      {withFriends.length > 0 ? (
        <Card as="section" flush title="Friends want to see these too">
          {rows.length > 0 ? (
            <ul className="divide-y divide-line border-t border-line px-4 sm:px-6">
              {rows.map(({ group, lines, movie }) => (
                <MovieCard
                  key={movie.tmdbId}
                  as="li"
                  variant="row"
                  title={movie.title}
                  posterPath={movie.posterPath}
                  href={moviePageHref(movie.tmdbId, '/friends')}
                  releaseDate={group === 'in-theaters' ? 'In theaters now' : formatReleaseDate(movie.releaseDate)}
                  badges={newIds.includes(movie.tmdbId) ? <Badge tone="accent">New</Badge> : undefined}
                  overview={isInSeveral ? undefined : describeWho(lines[0])}
                  details={isInSeveral ? lines.map(({ circle, isEveryone, names }) => (
                    <p key={circle.id}>
                      <strong className="font-semibold text-ink">{circle.name}:</strong>{' '}
                      {isEveryone ? 'Everyone' : inWords(names)}
                    </p>
                  )) : undefined}
                />
              ))}
            </ul>
          ) : (
            <div className="px-4 pb-4 text-sm text-muted sm:px-6 sm:pb-6">
              {movies === null ? (
                <Alert
                  tone="error"
                  action={(
                    <Button disabled={isRetrying} onClick={() => startRetry(() => router.refresh())}>
                      {isRetrying ? 'Trying…' : 'Try again'}
                    </Button>
                  )}
                >
                  We couldn’t load the movies your friends want to see too.
                </Alert>
              ) : movies === undefined ? <p role="status">Loading movies…</p> : (
                <>
                  <p>
                    {haveKnown
                      ? 'The movies you have in common so far are all on lists you share. Others show up here.'
                      : 'When a friend wants to see a movie that you want to see too, it shows up here.'}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-3 empty:hidden">
                    {withFriends.filter(({ id }) => offersListsIn.some((circle) => circle.id === id))
                      .map(({ id, name }) => (
                        <ButtonLink key={id} href={circleListsHref(id)}>
                          {isInSeveral ? `Choose lists to compare in ${name}` : 'Choose lists to compare'}
                        </ButtonLink>
                      ))}
                  </div>
                </>
              )}
            </div>
          )}
        </Card>
      ) : null}
      {circles.filter(({ members }) => members.length === 1).map((circle) => (
        <InviteFriends key={circle.id} circle={circle} namesCircle={isInSeveral} />
      ))}
    </>
  );
}
