import AppIntents
import SwiftUI

@available(iOS 27.3, *)
@AppEnum(schema: .video.imageType)
enum VideoImageType: String {
    case standardPoster, widePoster, hero, headshot, logo

    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .standardPoster: "Standard Poster",
        .widePoster: "Wide Poster",
        .hero: "Hero",
        .headshot: "Headshot",
        .logo: "Logo",
    ]
}

@available(iOS 27.3, *)
@AppEnum(schema: .video.personRole)
enum VideoPersonRole: String {
    case actor, director, producer, writer, creator, executiveProducer, other

    static let caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .actor: "Actor",
        .director: "Director",
        .producer: "Producer",
        .writer: "Writer",
        .creator: "Creator",
        .executiveProducer: "Executive Producer",
        .other: "Other",
    ]
}

@available(iOS 27.3, *)
@AppEntity(schema: .video.image)
struct VideoImage {
    static let defaultQuery = VideoImageQuery()
    let id: String
    var url: URL
    var type: VideoImageType
    var width: Int?
    var height: Int?
    var displayRepresentation: DisplayRepresentation { "Poster" }

    struct VideoImageQuery: EntityQuery {
        func entities(for identifiers: [String]) async throws -> [VideoImage] { [] }
    }
}

@available(iOS 27.3, *)
@AppEntity(schema: .video.person)
struct VideoPerson {
    static let defaultQuery = VideoPersonQuery()
    let id: String
    var name: String
    var roles: [VideoPersonRole]
    var image: VideoImage?
    var url: URL?
    var description: String?
    var characterNames: [String]
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    struct VideoPersonQuery: EntityQuery {
        func entities(for identifiers: [String]) async throws -> [VideoPerson] { [] }
    }
}

@available(iOS 27.3, *)
@AppEntity(schema: .video.movie)
struct VideoMovieEntity {
    static let defaultQuery = VideoMovieQuery()
    let id: Int
    var title: String
    var description: String?
    var genres: [String]
    var castAndCrew: [VideoPerson]
    var images: [VideoImage]
    var trailers: [URL]
    var releaseDate: Date?
    var duration: Duration?
    var displayRepresentation: DisplayRepresentation { source.displayRepresentation }
    fileprivate let source: MovieEntity

    init(_ movie: MovieEntity) {
        id = movie.id
        source = movie
        title = movie.title
        description = movie.overview
        genres = []
        castAndCrew = []
        images = []
        trailers = []
        releaseDate = movie.releaseDate
        duration = nil
    }

    struct VideoMovieQuery: EntityStringQuery {
        @Dependency private var watchlist: SiriWatchlistService
        @MainActor
        func entities(matching string: String) async throws -> [VideoMovieEntity] {
            let matches: [MovieSearchResult] = switch try await watchlist.movies(titled: string, year: nil) {
            case .clear(let movie): [movie]
            case .unclear(let movies): movies
            }
            return await watchlist.choices(from: matches).map(VideoMovieEntity.init)
        }

        @MainActor
        func entities(for identifiers: [Int]) async throws -> [VideoMovieEntity] {
            watchlist.movies(ids: identifiers).map { VideoMovieEntity(MovieEntity($0)) }
        }
    }
}

@available(iOS 27.3, *)
@UnionValue
enum WatchListContent {
    case movie(VideoMovieEntity)
}

@available(iOS 27.3, *)
@AppIntent(schema: .video.addToWatchList)
struct AddToWatchListIntent {
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication
    var content: WatchListContent
    @Dependency private var watchlist: SiriWatchlistService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        guard case .movie(let movie) = content else { throw SiriError.noMatch }
        let title = try await watchlist.addWithPoster(movie.source)
        return .result(dialog: "\(title) is on your MovieCal watchlist.", view: MovieCard(movie.source))
    }
}

@available(iOS 27.3, *)
extension VideoMovieEntity: SnippetRepresentableEntity {
    static var snippet: some EntitySnippetContent<VideoMovieEntity> {
        CardSnippet(supportedFamilies: [.standard]) { movie, _ in
            MovieCard(movie.source)
        }
    }
}
