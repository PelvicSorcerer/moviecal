import { imdbLinkHref } from '../lib/imdb';
import { ButtonLink } from './ui';

/** Opens a movie on IMDb in a new tab. */
export function ImdbLink({
  className,
  movie,
}: {
  className?: string;
  movie: { imdbId?: string; title: string; tmdbId: number };
}) {
  return (
    <ButtonLink
      href={imdbLinkHref(movie)}
      // A prefetch would look every movie on the page up before anyone asked.
      prefetch={false}
      target="_blank"
      rel="noopener noreferrer"
      variant="quiet"
      className={className}
    >
      IMDb <span className="sr-only">({movie.title}, opens in a new tab)</span>
    </ButtonLink>
  );
}
