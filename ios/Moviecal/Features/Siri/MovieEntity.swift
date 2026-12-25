import AppIntents
import Foundation

/// A movie as Siri and Shortcuts know it, identified by its TMDb ID.
struct MovieEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Movie"
    static let defaultQuery = MovieEntityQuery()

    let id: Int

    @Property(title: "Title")
    var title: String

    @Property(title: "Release Date")
    var releaseDate: Date?

    @Property(title: "Poster")
    var posterURL: URL?

    @Property(title: "Overview")
    var overview: String?

    init(_ movie: MovieSearchResult) {
        id = movie.tmdbId
        title = movie.title
        releaseDate = movie.releaseDate.flatMap(Self.date(from:))
        posterURL = movie.posterPath.flatMap {
            $0.isEmpty ? nil : URL(string: "https://image.tmdb.org/t/p/w200\($0)")
        }
        overview = movie.overview
    }

    /// The year tells movies with similar titles apart.
    var year: String? {
        releaseDate.map { String(Calendar(identifier: .gregorian).component(.year, from: $0)) }
    }

    var titleAndYear: String {
        year.map { "\(title) (\($0))" } ?? title
    }

    /// One label per movie, never the same twice: Siri hands back only the label
    /// that was picked.
    static func choiceLabels(for movies: [MovieEntity]) -> [String] {
        var seen: [String: Int] = [:]
        return movies.map { movie in
            let label = movie.titleAndYear
            seen[label, default: 0] += 1
            let count = seen[label] ?? 1
            return count == 1 ? label : "\(label), number \(count)"
        }
    }

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(
            title: "\(title)",
            subtitle: year.map { "\($0)" },
            image: posterURL.map { DisplayRepresentation.Image(url: $0) }
        )
    }

    /// TMDb sends a calendar day (`yyyy-MM-dd`), so it is read in the device's
    /// time zone to stay on that day.
    private static func date(from day: String) -> Date? {
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return Calendar(identifier: .gregorian).date(
            from: DateComponents(year: parts[0], month: parts[1], day: parts[2])
        )
    }
}

struct MovieEntityQuery: EntityStringQuery {
    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        try await watchlist.movies(matching: string).map(MovieEntity.init)
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}
