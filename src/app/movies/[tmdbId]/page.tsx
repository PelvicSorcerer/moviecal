import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { Suspense, cache } from 'react';

import { TOO_MANY_LOOKUPS } from '../../../lib/api/rate-limit';
import { getOptionalPageSession } from '../../../lib/auth/session';
import {
  findE2EUserById,
  getE2EMoviePageDetails,
  isE2ETestModeEnabled,
  readE2EHomeZip,
  readE2ESavedMovies,
  readE2ETheaterStanding,
  readE2EWatchedMovies,
  readE2EWatchlists,
} from '../../../lib/e2e/fixtures';
import { moviePageHref, readMoviePageOrigin } from '../../../lib/movie-page';
import { readTheaterStanding } from '../../../lib/showtimes/near-home';
import type { NearHome, TheaterStatus } from '../../../lib/showtimes/shared';
import { areShowtimesConfigured } from '../../../lib/showtimes/sources';
import { loadTheaterFacts } from '../../../lib/supabase/area-checks';
import { readHomeZip } from '../../../lib/supabase/home-zips';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../lib/supabase/watchlist';
import {
  getMoviePageDetails,
  TMDbEnvironmentError,
  TMDbRequestError,
  type MoviePageDetails,
} from '../../../lib/tmdb/client';
import { parseMovieId } from '../../../lib/tmdb/movie-id';
import { getMovieListState, listUserWatchlists } from '../../../lib/watchlist';
import { getMoviePosterUrl } from '../../movie-poster';
import { Alert, PageHeader } from '../../ui';
import { MovieFriends } from './movie-friends';
import { MoviePageClient, type MovieStanding, type NotNearHome } from './movie-page-client';

interface MoviePageProps {
  params: Promise<{ tmdbId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Cached for the request, because the title and the page both need it. */
const loadMovie = cache(async (
  rawId: string,
): Promise<MoviePageDetails | 'missing' | 'rate-limited' | 'unavailable'> => {
  const tmdbId = parseMovieId(rawId);

  if (tmdbId === null) {
    return 'missing';
  }

  if (isE2ETestModeEnabled()) {
    return getE2EMoviePageDetails(tmdbId) ?? 'missing';
  }

  try {
    return await getMoviePageDetails(tmdbId);
  } catch (error) {
    if (error instanceof TMDbRequestError) {
      if (error.status === 404) return 'missing';

      return error.code ? 'rate-limited' : 'unavailable';
    }

    if (error instanceof TMDbEnvironmentError) {
      return 'unavailable';
    }

    throw error;
  }
});

/** Where the movie stands with theaters, for someone signed in. */
async function loadTheaterStanding(
  movie: MoviePageDetails,
  session: { accessToken: string; user: { id: string } },
): Promise<{ notNearHome: NotNearHome | null; theaterStatus: TheaterStatus }> {
  if (isE2ETestModeEnabled()) {
    const cookieStore = await cookies();
    const { nearHome, theaterStatus } = readE2ETheaterStanding(cookieStore, movie.tmdbId);
    const zip = readE2EHomeZip(cookieStore);

    return { notNearHome: describeNotNearHome(nearHome, zip), theaterStatus };
  }

  try {
    const userClient = createServerSupabaseClient(session.accessToken);
    const { nearHome, theaterStatus } = readTheaterStanding(movie, await loadTheaterFacts({
      adminClient: createServerSupabaseServiceRoleClient(),
      userClient,
    }));
    // Without the ZIP code, the page offers showtimes as it does when nothing is known.
    const zip = nearHome.status === 'no'
      ? await readHomeZip(userClient, session.user.id).catch(() => null)
      : null;

    return { notNearHome: describeNotNearHome(nearHome, zip), theaterStatus };
  } catch {
    // Supabase is not set up. The page still shows the details.
    return { notNearHome: null, theaterStatus: 'unknown' };
  }
}

function describeNotNearHome(
  { checkedOn, status }: NearHome,
  zip: string | null,
): NotNearHome | null {
  return status === 'no' && checkedOn && zip ? { checkedOn, zip } : null;
}

/** The visitor's lists and mark: null when signed out, "unavailable" when they can't be read. */
async function loadStanding(
  session: Awaited<ReturnType<typeof getOptionalPageSession>>,
  tmdbId: number,
): Promise<MovieStanding | 'unavailable' | null> {
  if (!session) {
    return null;
  }

  if (findE2EUserById(session.user.id)) {
    const cookieStore = await cookies();

    return {
      itemIds: readE2ESavedMovies(cookieStore)[tmdbId] ?? {},
      watchedAt: readE2EWatchedMovies(cookieStore)[tmdbId] ?? null,
      watchlists: readE2EWatchlists(cookieStore),
    };
  }

  try {
    const args = {
      repository: createSupabaseWatchlistRepository({
        userClient: createServerSupabaseClient(session.accessToken),
        adminClient: createServerSupabaseServiceRoleClient(),
      }),
      userId: session.user.id,
    };
    const userWatchlists = listUserWatchlists(args);
    const [watchlists, { lists, watchedAt }] = await Promise.all([
      userWatchlists,
      getMovieListState({ ...args, tmdbId, watchlists: userWatchlists }),
    ]);

    return {
      itemIds: Object.fromEntries(lists.map(({ itemId, watchlistId }) => [watchlistId, itemId])),
      watchedAt,
      watchlists,
    };
  } catch {
    return 'unavailable';
  }
}

export async function generateMetadata({ params }: MoviePageProps): Promise<Metadata> {
  const movie = await loadMovie((await params).tmdbId);

  if (typeof movie === 'string') {
    return { title: movie === 'missing' ? 'Page not found' : 'Movie' };
  }

  const description = movie.overview || `Details about ${movie.title}.`;
  const poster = getMoviePosterUrl(movie.posterPath, 'large');

  return {
    title: movie.title,
    description,
    // Without a poster, a shared link shows the site's own preview.
    ...(poster ? {
      openGraph: {
        title: movie.title,
        description,
        images: [{ url: poster, alt: `Poster for ${movie.title}` }],
        siteName: 'MovieCal',
        type: 'website',
      },
      twitter: { card: 'summary' },
    } : {}),
  };
}

export default async function MoviePage({ params, searchParams }: MoviePageProps) {
  const [{ tmdbId: rawId }, { from }] = await Promise.all([params, searchParams]);
  const details = await loadMovie(rawId);

  if (details === 'missing') {
    notFound();
  }

  const origin = readMoviePageOrigin(from);

  if (typeof details === 'string') {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader
          title="Movie"
          back={{ href: origin?.href ?? '/search', label: 'Back' }}
        />
        <Alert tone="error" title="We couldn’t load this movie">
          {details === 'rate-limited' ? TOO_MANY_LOOKUPS : 'Refresh the page to try again.'}
        </Alert>
      </div>
    );
  }

  const session = await getOptionalPageSession();
  const standing = await loadStanding(session, details.tmdbId);
  // Only showtimes and plans need the status, and they need an account.
  const { notNearHome, theaterStatus } = session
    ? await loadTheaterStanding(details, session)
    : { notNearHome: null, theaterStatus: 'unknown' as const };
  const movie = { ...details, theaterStatus };
  // The name of a list is shown only to someone who can open it.
  const originList = origin?.kind === 'list' && standing && standing !== 'unavailable'
    ? standing.watchlists.find(({ id }) => id === origin.watchlistId)
    : undefined;
  const back = origin && originList
    ? { href: origin.href, label: originList.name }
    : origin?.kind === 'friends' ? { href: origin.href, label: 'Friends' }
      : { href: origin?.kind === 'search' ? origin.href : '/search', label: 'Search' };

  return (
    <MoviePageClient
      // Next.js keeps the state when only the address changes.
      key={movie.tmdbId}
      back={back}
      friends={session ? (
        <Suspense fallback={null}>
          <MovieFriends movie={movie} session={session} />
        </Suspense>
      ) : null}
      movie={movie}
      notNearHome={notNearHome}
      showtimesEnabled={areShowtimesConfigured()}
      signInHref={`/sign-in?next=${encodeURIComponent(moviePageHref(movie.tmdbId, origin?.href))}`}
      standing={standing}
    />
  );
}
