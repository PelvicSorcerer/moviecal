import AppIntents
import CoreSpotlight
import Foundation

/// A movie as Siri and Shortcuts know it, identified by its TMDb ID.
struct MovieEntity: IndexedEntity {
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

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(
            title: "\(title)",
            subtitle: year.map { "\($0)" },
            image: MoviePosterStore.caches.data(for: posterURL).map { DisplayRepresentation.Image(data: $0) }
        )
    }

    /// `@Property(indexingKey:)` needs iOS 18.4, so the keys are set here.
    var attributeSet: CSSearchableItemAttributeSet {
        let attributes = defaultAttributeSet
        attributes.title = title
        attributes.displayName = title
        attributes.contentDescription = [year, overview].compactMap(\.self).joined(separator: " · ")
        return attributes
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
    @Dependency private var library: SiriLibrary

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        await watchlist.withPosters(try await watchlist.movies(matching: string))
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        // iOS may have cleared the app's caches but not Spotlight.
        if library.contents == nil { await library.sync() }
        return watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}

/// Lets iOS ask for entries it has lost. Older versions get them back with the
/// daily refresh in `SiriLibrary`.
@available(iOS 27.0, *)
extension MovieEntityQuery: IndexedEntityQuery {
    @MainActor
    func reindexEntities(for identifiers: [Int], indexDescription: CSSearchableIndexDescription) async throws {
        await library.reindex(movieIDs: Set(identifiers), listIDs: [])
    }

    @MainActor
    func reindexAllEntities(indexDescription: CSSearchableIndexDescription) async throws {
        await library.reindex(listIDs: [])
    }
}
