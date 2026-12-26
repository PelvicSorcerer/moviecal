interface MoviePosterProps {
  posterPath: string | null;
  /** "small" for a row, "large" for the movie's own page. */
  size?: 'small' | 'large';
  title: string;
}

export function getMoviePosterUrl(
  posterPath: string | null,
  size: 'small' | 'large' = 'small',
): string | null {
  return posterPath
    ? `https://image.tmdb.org/t/p/${size === 'large' ? 'w500' : 'w154'}${posterPath}`
    : null;
}

export function MoviePoster({ posterPath, size = 'small', title }: MoviePosterProps) {
  const source = getMoviePosterUrl(posterPath, size);
  const isLarge = size === 'large';
  const className = `${isLarge ? 'aspect-2/3 w-28 sm:w-56' : 'h-24 w-16'} shrink-0 rounded-md border border-line bg-subtle object-cover`;

  return source ? (
    <img
      src={source}
      alt={title}
      width={isLarge ? 224 : 64}
      height={isLarge ? 336 : 96}
      loading={isLarge ? 'eager' : 'lazy'}
      className={className}
    />
  ) : (
    <div
      role="img"
      aria-label={`No poster available for ${title}`}
      className={`${className} flex items-center justify-center p-1 text-center text-xs text-muted`}
    >
      No poster
    </div>
  );
}
