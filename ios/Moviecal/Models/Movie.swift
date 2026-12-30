import Foundation

/// A movie as it appears inside a watchlist item. Matches `WatchlistMovie` in
/// `docs/api/v1-contract.md`.
public struct Movie: Codable, Hashable, Identifiable {
    public let id: Int
    public let tmdbId: Int
    public let title: String
    public let releaseDate: String?
    public let posterPath: String?
    public let overview: String?
    /// IMDb's id, such as `tt0133093`, when the server knows it.
    public let imdbId: String?
    /// Nil when it has no showtimes to expect, such as a movie that is only streaming.
    public let showtimesDates: ShowtimesDates?
    /// Nil from a server, or in an answer saved, from before the field existed.
    public let theaterStatus: TheaterStatus?
    /// Nil in the same cases.
    public let nearHome: NearHome?

    public init(
        id: Int,
        tmdbId: Int,
        title: String,
        releaseDate: String?,
        posterPath: String?,
        overview: String?,
        imdbId: String? = nil,
        showtimesDates: ShowtimesDates? = nil,
        theaterStatus: TheaterStatus? = nil,
        nearHome: NearHome? = nil
    ) {
        self.id = id
        self.tmdbId = tmdbId
        self.title = title
        self.releaseDate = releaseDate
        self.posterPath = posterPath
        self.overview = overview
        self.imdbId = imdbId
        self.showtimesDates = showtimesDates
        self.theaterStatus = theaterStatus
        self.nearHome = nearHome
    }
}

extension Movie {
    var posterURL: URL? {
        TMDbImage.url(posterPath, width: 200)
    }

    /// For the movie page, which shows the poster larger than a row does.
    var largePosterURL: URL? {
        TMDbImage.url(posterPath, width: 500)
    }

    /// The website's wording: "Mar 31, 1999", or "Release date TBA".
    var formattedReleaseDate: String {
        Self.formattedReleaseDate(releaseDate)
    }

    static func formattedReleaseDate(_ releaseDate: String?) -> String {
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = TimeZone(identifier: "UTC")
        parser.dateFormat = "yyyy-MM-dd"
        guard let releaseDate, releaseDate.wholeMatch(of: /\d{4}-\d{2}-\d{2}/) != nil,
              let date = parser.date(from: releaseDate)
        else { return "Release date TBA" }
        parser.dateFormat = "MMM d, yyyy"
        return parser.string(from: date)
    }

    /// The movie's Letterboxd page, to rate it there.
    var letterboxdURL: URL {
        URL(string: "https://letterboxd.com/tmdb/\(tmdbId)")!
    }

    /// Straight to IMDb when its id is known, and otherwise through the
    /// website's public route, which looks the id up (`src/lib/imdb.ts`).
    func imdbURL(websiteURL: URL) -> URL {
        if let imdbId, imdbId.wholeMatch(of: /tt\d{7,10}/) != nil,
           let url = URL(string: "https://www.imdb.com/title/\(imdbId)/") {
            return url
        }
        return websiteURL
            .appending(path: "api/movies/imdb/\(tmdbId)")
            .appending(queryItems: [URLQueryItem(name: "title", value: title)])
    }
}
