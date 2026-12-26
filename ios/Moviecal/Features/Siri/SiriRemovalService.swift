import Foundation

/// The work behind taking a movie off the person's own watchlist with Siri. Only
/// movies on that list can be meant, and nothing is removed before a clear yes.
@MainActor
final class SiriRemovalService {
    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    /// For the list of choices on screen, by TMDb ID.
    private(set) var choiceOutcomes: [Int: MovieChoiceOutcome] = [:]
    /// The movie in that list tapped once. A second tap removes it.
    private(set) var chosen: Int?

    init(apiClient: APIClient, watchlist: SiriWatchlistService) {
        self.apiClient = apiClient
        self.watchlist = watchlist
    }

    // MARK: - Finding the movie

    /// The movies on the watchlist that a title could mean.
    func listedMovies(titled title: String, year: Int? = nil) async throws -> SpokenTitleMatch {
        SiriWatchlistService.match(for: title, year: year, in: try await listedMovies(matching: title))
    }

    func listedMovies(matching title: String) async throws -> [MovieSearchResult] {
        let similar = try await items().filter { SiriWatchlistService.isSimilar(title, $0.movie.title) }
        guard !similar.isEmpty else { throw SiriError.notOnWatchlist }
        let movies = SiriListService.movies(from: similar)
        watchlist.remember(movies)
        return movies
    }

    /// Movies to pick from while someone sets up a shortcut.
    func suggestedMovies(limit: Int = 50) async throws -> [MovieSearchResult] {
        let movies = Array(SiriListService.movies(from: try await items()).prefix(limit))
        watchlist.remember(movies)
        return movies
    }

    private func items() async throws -> [WatchlistItem] {
        try watchlist.requireSignedIn()
        do {
            return try await apiClient.fetchWatchlist()
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    // MARK: - Removing it

    /// Removes the movie once `confirm` returns. `confirm` throws when the person
    /// says no or walks away, which leaves the list as it was. Returns `false` if
    /// the movie was already gone by then.
    func remove(tmdbId: Int, confirm: () async throws -> Void) async throws -> Bool {
        guard let item = try await items().first(where: { $0.movie.tmdbId == tmdbId }) else {
            throw SiriError.notOnWatchlist
        }
        try await confirm()
        do {
            try await apiClient.removeWatchlistItem(watchlistItemId: item.id)
            return true
        } catch APIClientError.notFound {
            return false
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    static func question(for movie: MovieEntity) -> String {
        "Remove \(movie.titleAndYear) from your MovieCal watchlist?"
    }

    static func answer(for movie: MovieEntity, removed: Bool) -> String {
        removed
            ? "\(movie.title) is off your MovieCal watchlist."
            : "\(movie.title) isn’t on your MovieCal watchlist."
    }

    // MARK: - The list of choices

    func choices(from matches: [MovieSearchResult]) async -> [MovieEntity] {
        choiceOutcomes = [:]
        chosen = nil
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.choiceLimit)))
    }

    /// The first tap only picks the movie.
    func choose(tmdbId: Int) {
        chosen = tmdbId
        choiceOutcomes[tmdbId] = nil
    }

    /// The second tap is the yes. One from an older list, or on a movie that isn't
    /// the one picked, does nothing.
    func removeChosen(tmdbId: Int) async {
        guard chosen == tmdbId else { return }
        chosen = nil
        do {
            _ = try await remove(tmdbId: tmdbId) {}
            choiceOutcomes[tmdbId] = .done
        } catch SiriError.notOnWatchlist {
            choiceOutcomes[tmdbId] = .done
        } catch {
            choiceOutcomes[tmdbId] = .failed(error as? SiriError ?? .serverTrouble)
        }
    }
}
