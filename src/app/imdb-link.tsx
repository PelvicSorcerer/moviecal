import { imdbLinkHref } from '../lib/imdb';
import { TextLink } from './ui';

/** Opens a movie on IMDb in a new tab. A small text link for a movie's details line. */
export function ImdbLink({
  movie,
}: {
  movie: { imdbId?: string; title: string; tmdbId: number };
}) {
  return (
    <TextLink
      href={imdbLinkHref(movie)}
      // A prefetch would look every movie on the page up before anyone asked.
      prefetch={false}
      target="_blank"
      rel="noopener noreferrer"
      // The negative margin keeps the line its height around a 44px touch target.
      className="-mx-2 -my-3 inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-sm"
    >
      IMDb <span className="sr-only">({movie.title}, opens in a new tab)</span>
    </TextLink>
  );
}
