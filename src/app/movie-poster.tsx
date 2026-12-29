interface MoviePosterProps {
  posterPath: string | null;
  /** "small" for a row, "large" for the movie's own page. */
  size?: 'small' | 'large';
  title: string;
}

const WIDTHS = { large: 'w500', medium: 'w342', small: 'w154' };

export function getMoviePosterUrl(
  posterPath: string | null,
  size: keyof typeof WIDTHS = 'small',
): string | null {
  return posterPath
    ? `https://image.tmdb.org/t/p/${WIDTHS[size]}${posterPath}`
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
