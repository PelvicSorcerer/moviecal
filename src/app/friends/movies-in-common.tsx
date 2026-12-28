'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { CircleView, SharedMovie } from '../../lib/friends';
import { moviePageHref } from '../../lib/movie-page';
import { mayHaveShowtimes } from '../../lib/showtimes/shared';
import { hasLeftTheaters } from '../../lib/watchlist-view';
import { Alert, Badge, Button, ButtonLink, Card, MovieCard } from '../ui';
import { useLocalToday } from '../watchlist/use-local-today';
import { circleHref, circleListsHref } from './circle-href';
import { lookAtMovies, type Place } from './friends-memory';

const GROUPS = ['in-theaters', 'coming', 'released', 'undated'] as const;

/** In theaters, then coming ones by date, then the rest, newest first, as in the app. */
function sortForToday(movies: SharedMovie[], today: string) {
  const groupOf = (shared: SharedMovie): typeof GROUPS[number] => {
    const { movie } = shared;

    if (!movie.releaseDate) return 'undated';
    if (movie.releaseDate > today) return 'coming';

    return !hasLeftTheaters(shared, today) && mayHaveShowtimes(movie, today)
      ? 'in-theaters' : 'released';
  };

  return movies.map((shared) => ({ ...shared, group: groupOf(shared) })).sort((left, right) => {
    const byDate = (left.movie.releaseDate ?? '').localeCompare(right.movie.releaseDate ?? '');

    return GROUPS.indexOf(left.group) - GROUPS.indexOf(right.group)
      || (left.group === 'coming' ? byDate : -byDate)
      || left.movie.title.localeCompare(right.movie.title, 'en');
  });
}

/** Such as "You and Ben want to see it". Null when nobody named is in the circle any more. */
function describeWho({ members }: CircleView, memberIds: string[]): string | null {
  const friends = members.filter(({ isYou }) => !isYou);
  const wanting = friends.filter(({ id }) => memberIds.includes(id));

  if (wanting.length === 0) return null;

  if (wanting.length === friends.length && friends.length > 1) return 'Everyone wants to see it';

  const names = ['You', ...wanting.map(({ name }) => name)];
  const last = names.pop();

  return `${names.join(', ')}${names.length > 1 ? ',' : ''} and ${last} want to see it`;
}

/** Asks once which lists count. */
export function ListsQuestion({ circleId, onDismiss }: { circleId: string; onDismiss: () => void }) {
  return (
    <Card
      as="section"
      title="Which lists do you want to compare with your circle’s?"
      description="My Watchlist is always compared. You can compare shared lists too, to find more movies you have in common."
    >
      <div className="flex flex-wrap gap-3">
        <ButtonLink href={circleListsHref(circleId)} variant="primary">Choose lists</ButtonLink>
        <Button onClick={onDismiss}>Just My Watchlist</Button>
      </div>
    </Card>
  );
}

/** "Friends want to see these too". The words speak of wanting to see a movie, never of going. */
export function MoviesInCommon({ circle, movies, offersLists, place: { accountId, memberId } }: {
  circle: CircleView;
  /** Null when they couldn't be loaded, and undefined while they are. */
  movies: SharedMovie[] | null | undefined;
  /** Whether the person has shared lists that don't count yet, and isn't being asked about them. */
  offersLists: boolean;
  place: Place;
}) {
  const router = useRouter();
  const today = useLocalToday();
  const [isRetrying, startRetry] = useTransition();
  const [newIds, setNewIds] = useState<number[]>([]);

  useEffect(() => {
    if (!movies) return;

    // Everyone already knows about the others, so they are never new.
    const ids = movies.filter(({ alreadyKnown }) => !alreadyKnown).map(({ movie }) => movie.tmdbId);
    const unseen = lookAtMovies({ accountId, memberId }, ids);
    // A mark stays until the person leaves the page.
    setNewIds((current) => [...current, ...unseen]);
  }, [accountId, memberId, movies]);

  if (circle.members.length === 1) {
    return (
      <Card
        as="section"
        title="Invite your friends"
        description="It’s only you here so far. Invite your friends to see which movies you all want to see."
      >
        <ButtonLink href={circleHref(circle.id)} variant="primary">Invite a friend</ButtonLink>
      </Card>
    );
  }

  const rows = sortForToday((movies ?? []).filter(({ alreadyKnown }) => !alreadyKnown), today)
    .flatMap((shared) => {
      const who = describeWho(circle, shared.memberIds);

      return who ? [{ ...shared, who }] : [];
    });

  return (
    <Card as="section" flush title="Friends want to see these too">
      {rows.length > 0 ? (
        <ul className="divide-y divide-line border-t border-line px-4 sm:px-6">
          {rows.map(({ group, movie, who }) => (
            <MovieCard
              key={movie.tmdbId}
              as="li"
              variant="row"
              title={movie.title}
              posterPath={movie.posterPath}
              href={moviePageHref(movie.tmdbId, '/friends')}
              releaseDate={group === 'in-theaters' ? 'In theaters now' : formatReleaseDate(movie.releaseDate)}
              badges={newIds.includes(movie.tmdbId) ? <Badge tone="accent">New</Badge> : undefined}
              overview={who}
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
                {movies.some(({ alreadyKnown }) => alreadyKnown)
                  ? 'The movies you have in common so far are all on lists you share. Others show up here.'
                  : 'When a friend wants to see a movie that you want to see too, it shows up here.'}
              </p>
              {offersLists ? (
                <ButtonLink href={circleListsHref(circle.id)} className="mt-4">Choose lists to compare</ButtonLink>
              ) : null}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
