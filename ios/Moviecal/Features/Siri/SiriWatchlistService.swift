import Auth
import Foundation

/// What Siri says when an action can't finish. The wording is fixed, so an
/// underlying error (which could carry a token or a server message) is never
/// spoken or shown. Movie titles are the one thing filled in.
enum SiriError: Error, Equatable, CustomLocalizedStringResourceConvertible {
    case signedOut
    case noMatch
    /// Titles with years, for Siri to ask about.
    case severalMatches([String])
    case offline
    case serverTrouble

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .signedOut: "Open MovieCal and sign in, then try again."
        case .noMatch: "I couldn't find a movie with that title."
        case .severalMatches(let titles):
            """
            MovieCal needs to know which movie: \(titles.formatted(.list(type: .or))). \
            Ask which one, then try again with its full title and year.
            """
        case .offline: "MovieCal can't connect. Check your internet connection and try again."
        case .serverTrouble: "MovieCal is having trouble right now. Try again later."
        }
    }
}

/// What a spoken title turned out to mean.
enum SpokenTitleMatch: Equatable {
    case clear(MovieSearchResult)
    /// The person has to choose or confirm, even if there is only one.
    case unclear([MovieSearchResult])
}

/// The work behind the watchlist's Siri actions. It shares the app's one auth
/// client and `APIClient`.
@MainActor
final class SiriWatchlistService {
    /// How many matches Siri is asked to choose between.
    static let matchLimit = 10

    private let apiClient: APIClient
    private let authClient: any SupabaseAuthClientProtocol
    private let recentMovies: RecentMovieStore

    init(
        apiClient: APIClient,
        authClient: any SupabaseAuthClientProtocol,
        recentMovies: RecentMovieStore = .caches
    ) {
        self.apiClient = apiClient
        self.authClient = authClient
        self.recentMovies = recentMovies
    }

    /// A sign-in still waiting on the Apple new-account question is never saved
    /// to the auth client, so it counts as signed out here.
    func requireSignedIn() throws {
        guard authClient.currentSession != nil else { throw SiriError.signedOut }
    }

    func movies(matching title: String) async throws -> [MovieSearchResult] {
        try requireSignedIn()
        let query = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { throw SiriError.noMatch }

        let results: [MovieSearchResult]
        do {
            results = try await apiClient.searchMovies(query: query)
        } catch {
            throw Self.siriError(for: error)
        }
        guard !results.isEmpty else { throw SiriError.noMatch }

        let matches = Array(results.prefix(Self.matchLimit))
        recentMovies.remember(matches)
        return matches
    }

    /// The movies a spoken title could mean.
    func movies(titled title: String, year: Int?) async throws -> SpokenTitleMatch {
        Self.match(for: title, year: year, in: try await movies(matching: title))
    }

    /// Only one movie with exactly this title, from the year asked for if there
    /// was one, is clear enough to add without asking. Remakes, partial titles
    /// and a year that fits nothing all go back to the person.
    nonisolated static func match(
        for title: String,
        year: Int?,
        in movies: [MovieSearchResult]
    ) -> SpokenTitleMatch {
        let fromYear = movies.filter { movie in
            year.map { movie.releaseDate?.hasPrefix("\($0)-") == true } ?? true
        }
        let wanted = comparable(title)
        let exact = fromYear.filter { !wanted.isEmpty && comparable($0.title) == wanted }
        if exact.count == 1 { return .clear(exact[0]) }
        return .unclear(fromYear.isEmpty ? movies : fromYear)
    }

    /// Speech drops punctuation, accents and capitals, so they don't count.
    private nonisolated static func comparable(_ title: String) -> String {
        title
            .replacingOccurrences(of: "&", with: "and")
            .folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .filter { $0.isLetter || $0.isNumber }
    }

    /// Movies an earlier search returned. The `v1` API has no lookup by TMDb
    /// ID, and Siri and saved shortcuts refer to a movie by ID only.
    func movies(ids: [Int]) -> [MovieSearchResult] {
        recentMovies.movies(ids: ids)
    }

    /// Adds the movie to the personal watchlist and returns its title. A movie
    /// that is already listed succeeds the same way.
    func addToWatchlist(tmdbId: Int) async throws -> String {
        try requireSignedIn()
        do {
            return try await apiClient.addWatchlistItem(tmdbId: tmdbId).movie.title
        } catch {
            throw Self.siriError(for: error)
        }
    }

    private static func siriError(for error: Error) -> SiriError {
        switch error {
        case APIClientError.authenticationExpired:
            .signedOut
        case APIClientError.transportFailed, is URLError:
            // A `URLError` comes from refreshing an expired session.
            .offline
        case AuthError.sessionMissing:
            .signedOut
        case let AuthError.api(_, _, _, response)
            where (400..<500).contains(response.statusCode) && response.statusCode != 429:
            // Supabase refused to refresh the session.
            .signedOut
        default:
            .serverTrouble
        }
    }
}

/// Keeps the movies searches have returned, in the caches directory. It holds
/// public movie details only.
struct RecentMovieStore {
    private static let limit = 100

    let fileURL: URL

    static let caches = RecentMovieStore(
        fileURL: URL.cachesDirectory.appending(path: "siri-recent-movies.json")
    )

    func movies(ids: [Int]) -> [MovieSearchResult] {
        let stored = load()
        return ids.compactMap { id in stored.first { $0.tmdbId == id } }
    }

    func remember(_ movies: [MovieSearchResult]) {
        let new = Set(movies.map(\.tmdbId))
        let kept = movies + load().filter { !new.contains($0.tmdbId) }
        // Losing this only means Siri has to search again.
        try? JSONEncoder().encode(Array(kept.prefix(Self.limit))).write(to: fileURL, options: .atomic)
    }

    private func load() -> [MovieSearchResult] {
        guard let data = try? Data(contentsOf: fileURL) else { return [] }
        return (try? JSONDecoder().decode([MovieSearchResult].self, from: data)) ?? []
    }
}
