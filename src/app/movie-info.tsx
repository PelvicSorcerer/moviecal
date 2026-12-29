import { formatReleaseDate } from '../lib/format-release-date';
import { formatRuntime } from '../lib/movie-page';
import type { MovieCastMember, MoviePageDetails } from '../lib/tmdb/client';

/** Under the title of the movie's own page, or of a dialog about the movie. */
type SectionHeading = 'h2' | 'h3';

/** "Mar 31, 1999 · 2h 16m · Action, Science Fiction", with what is known. */
export function describeMovie({ genres = [], releaseDate, runtimeMinutes }: {
  genres?: string[];
  releaseDate: string | null;
  runtimeMinutes?: number | null;
}): string {
  return [
    releaseDate ? formatReleaseDate(releaseDate) : null,
    runtimeMinutes ? formatRuntime(runtimeMinutes) : null,
    genres.join(', '),
  ].filter(Boolean).join(' · ');
}

export function MovieOverview({ heading: Heading = 'h2', overview }: {
  heading?: SectionHeading;
  overview: string | null;
}) {
  return (
    <section className="flex flex-col gap-2">
      <Heading className="text-lg font-semibold text-ink">Overview</Heading>
      <p className={`max-w-2xl text-base ${overview ? 'text-ink' : 'text-muted'}`}>
        {overview ?? 'No overview yet.'}
      </p>
    </section>
  );
}

function CastMember({ member }: { member: MovieCastMember }) {
  const photo = 'size-18 rounded-full border border-line bg-subtle';

  return (
    <li className="flex w-21 shrink-0 flex-col items-center text-center [overflow-wrap:anywhere]">
      {member.profilePath ? (
        <img
          src={`https://image.tmdb.org/t/p/w185${member.profilePath}`}
          alt=""
          width={72}
          height={72}
          loading="lazy"
          // Portraits are taller than wide, so keep the top, where the face is.
          className={`${photo} object-cover object-top`}
        />
      ) : (
        <span aria-hidden="true" className={`${photo} flex items-center justify-center text-xl text-muted`}>
          {member.name.charAt(0)}
        </span>
      )}
      <span className="mt-2 text-xs font-semibold text-ink">{member.name}</span>
      {member.character ? <span className="mt-0.5 text-xs text-muted">{member.character}</span> : null}
    </li>
  );
}

/** The cast and who directed it. */
export function MovieCredits({ heading: Heading = 'h2', movie: { cast, directors } }: {
  heading?: SectionHeading;
  movie: Pick<MoviePageDetails, 'cast' | 'directors'>;
}) {
  return (
    <>
      {cast.length > 0 ? (
        <section className="flex min-w-0 flex-col gap-3">
          <Heading className="text-lg font-semibold text-ink">Cast</Heading>
          {/* One row that scrolls sideways on phones. Its edges line up with the screen's. */}
          <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 sm:mx-0 sm:flex-wrap sm:gap-y-5 sm:overflow-visible sm:px-0">
            {cast.map((member, index) => <CastMember key={index} member={member} />)}
          </ul>
        </section>
      ) : null}

      {directors.length > 0 ? (
        <p className="text-sm text-muted">Directed by {directors.join(', ')}</p>
      ) : null}
    </>
  );
}
