import { letterboxdMovieUrl } from '../../lib/letterboxd';
import type { WatchlistMovie } from '../../lib/watchlist';
import { ButtonLink, type ButtonLinkProps } from '../ui';

/** Opens a movie on Letterboxd in a new tab, so the list stays where it was. */
export function RateOnLetterboxdLink({
  movie,
  ...props
}: { movie: Pick<WatchlistMovie, 'title' | 'tmdbId'> } & Pick<
  ButtonLinkProps,
  'className' | 'fullWidth' | 'variant'
>) {
  return (
    <ButtonLink
      href={letterboxdMovieUrl(movie.tmdbId)}
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    >
      Rate on Letterboxd{' '}
      <span className="sr-only">({movie.title}, opens in a new tab)</span>
    </ButtonLink>
  );
}
