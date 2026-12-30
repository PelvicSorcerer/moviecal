import Foundation

/// Everything the movie page shows about one movie. Matches
/// `GET /api/v1/movies/{tmdbId}` in `docs/api/v1-contract.md`. What TMDb
/// doesn't know is nil or empty.
struct MovieDetails: Decodable, Equatable {
    struct CastMember: Decodable, Equatable {
        let name: String
        let character: String?
        let profilePath: String?

        var photoURL: URL? { TMDbImage.url(profilePath, width: 185) }
    }

    let title: String
    let releaseDate: String?
    let posterPath: String?
    let overview: String?
    let imdbId: String?
    let showtimesDates: ShowtimesDates?
    let theaterStatus: TheaterStatus?
    let nearHome: NearHome?
    let runtimeMinutes: Int?
    let genres: [String]
    let directors: [String]
    let cast: [CastMember]
    let trailerUrl: URL?

    /// "2h 16m", "2h" or "45m".
    var runtimeText: String? { Self.runtime(runtimeMinutes, .narrow) }

    /// The runtime in full words, for VoiceOver.
    var spokenRuntime: String? { Self.runtime(runtimeMinutes, .wide) }

    static func runtime(_ minutes: Int?, _ width: Duration.UnitsFormatStyle.UnitWidth) -> String? {
        guard let minutes, minutes > 0 else { return nil }
        return Duration.seconds(minutes * 60).formatted(
            .units(allowed: [.hours, .minutes], width: width).locale(Locale(identifier: "en_US"))
        )
    }
}

extension Movie {
    /// With the freshest facts, keeping what the details leave out.
    func updated(with details: MovieDetails?) -> Movie {
        guard let details else { return self }
        return Movie(
            id: id,
            tmdbId: tmdbId,
            title: details.title,
            releaseDate: details.releaseDate ?? releaseDate,
            posterPath: details.posterPath ?? posterPath,
            overview: details.overview ?? overview,
            imdbId: details.imdbId ?? imdbId,
            // Once loaded, no days means no showtimes.
            showtimesDates: details.showtimesDates,
            theaterStatus: details.theaterStatus,
            nearHome: details.nearHome
        )
    }

    /// The date, runtime and genres, without the ones TMDb doesn't have.
    func facts(with details: MovieDetails?) -> [(shown: String, spoken: String)] {
        let date = releaseDate.map { _ in formattedReleaseDate }
        let genres = details?.genres.joined(separator: ", ")
        return [
            (date, date), (details?.runtimeText, details?.spokenRuntime), (genres, genres),
        ].compactMap { shown, spoken in
            guard let shown, let spoken, !shown.isEmpty else { return nil }
            return (shown, spoken)
        }
    }
}

/// One of the person's lists that has the movie.
struct MoviePlacement: Decodable, Hashable {
    let watchlistId: String
    let name: String
    let itemId: String
}

/// The movie page's whole answer: the movie, and where it stands for the
/// person who asked.
struct MovieDetailsResponse: Decodable, Equatable {
    let movie: MovieDetails
    let lists: [MoviePlacement]
    let watchedAt: String?
    /// Left out for someone in no circle, and when the server couldn't tell.
    let friendCircles: [MovieCircle]?
}

/// TMDb's pictures, at the size that suits where they are shown.
enum TMDbImage {
    static func url(_ path: String?, width: Int) -> URL? {
        guard let path, !path.isEmpty else { return nil }
        return URL(string: "https://image.tmdb.org/t/p/w\(width)\(path)")
    }
}
