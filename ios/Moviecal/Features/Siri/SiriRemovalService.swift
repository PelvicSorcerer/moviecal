import Foundation

/// The work behind taking a movie off a list with Siri: the person's own watchlist,
/// or a shared list (`list`) when one is named. Only movies on that list can be
/// meant, and nothing is removed before a clear yes.
@MainActor
final class SiriRemovalService {
    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    /// For the list of choices on screen, by TMDb ID.
    private(set) var choiceOutcomes: [Int: MovieChoiceOutcome] = [:]
    /// The movie in that list tapped once. A second tap removes it.
    private(set) var chosen: Int?
    /// The shared list those two are about, or `nil` for the person's own.
    private var choiceListID: String?

    init(apiClient: APIClient, watchlist: SiriWatchlistService) {
        self.apiClient = apiClient
        self.watchlist = watchlist
    }

    // MARK: - Finding the movie

    /// The movies on the list that a title could mean.
    func listedMovies(
        titled title: String, year: Int? = nil, listID: String? = nil
    ) async throws -> SpokenTitleMatch {
        SiriWatchlistService.match(for: title, year: year, in: try await listedMovies(matching: title, listID: listID))
    }

    func listedMovies(matching title: String, listID: String? = nil) async throws -> [MovieSearchResult] {
        let similar = try await items(listID).filter { SiriWatchlistService.isSimilar(title, $0.movie.title) }
        guard !similar.isEmpty else { throw Self.notListed(listID) }
        let movies = SiriListService.movies(from: similar)
        watchlist.remember(movies)
        return movies
    }

    /// Movies to pick from while someone sets up a shortcut.
    func suggestedMovies(listID: String? = nil, limit: Int = 50) async throws -> [MovieSearchResult] {
        let movies = Array(SiriListService.movies(from: try await items(listID)).prefix(limit))
        watchlist.remember(movies)
        return movies
    }

    private static func notListed(_ listID: String?) -> SiriError {
        listID == nil ? .notOnWatchlist : .notOnThatList
    }

    private func items(_ listID: String?) async throws -> [WatchlistItem] {
        try watchlist.requireSignedIn()
        do {
            guard let listID else { return try await apiClient.fetchWatchlist() }
            return try await apiClient.fetchWatchlistDetail(id: listID).items
        } catch APIClientError.notFound where listID != nil, APIClientError.accessDenied where listID != nil {
            throw SiriError.listUnavailable
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    // MARK: - Removing it

    /// Removes the movie once `confirm` returns. `confirm` throws when the person
    /// says no or walks away, which leaves the list as it was. Returns `false` if
    /// the movie was already gone by then.
    func remove(
        tmdbId: Int, listID: String? = nil, confirm: () async throws -> Void
    ) async throws -> Bool {
        guard let item = try await items(listID).first(where: { $0.movie.tmdbId == tmdbId }) else {
            throw Self.notListed(listID)
        }
        try await confirm()
        do {
            if let listID {
                try await apiClient.removeItem(item.id, fromWatchlist: listID)
            } else {
                try await apiClient.removeWatchlistItem(watchlistItemId: item.id)
            }
            return true
        } catch APIClientError.notFound {
            // The server says the same when the list itself is out of reach, which
            // reading a shared list again tells apart by throwing.
            if listID != nil { _ = try await items(listID) }
            return false
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    static func question(for movie: MovieEntity, on list: WatchlistSummary? = nil) -> String {
        guard let list else { return "Remove \(movie.titleAndYear) from your MovieCal watchlist?" }
        return "Remove \(movie.titleAndYear) from the shared list \(list.name)? It goes away for everyone on it."
    }

    static func answer(for movie: MovieEntity, on list: WatchlistSummary? = nil, removed: Bool) -> String {
        "\(movie.title) \(removed ? "is off" : "isn’t on") \(list.siriName)."
    }

    // MARK: - The list of choices

    func choices(from matches: [MovieSearchResult], listID: String? = nil) async -> [MovieEntity] {
        choiceListID = listID
        choiceOutcomes = [:]
        chosen = nil
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.choiceLimit)))
    }

    /// What to draw for a card. An older one can still be on screen, about another list.
    func choiceState(listID: String?) -> (chosen: Int?, outcomes: [Int: MovieChoiceOutcome]) {
        listID == choiceListID ? (chosen, choiceOutcomes) : (nil, [:])
    }

    /// The first tap only picks the movie.
    func choose(tmdbId: Int, listID: String? = nil) {
        if listID != choiceListID {
            choiceListID = listID
            choiceOutcomes = [:]
        }
        chosen = tmdbId
        choiceOutcomes[tmdbId] = nil
    }

    /// The second tap is the yes. One from an older list, or on a movie that isn't
    /// the one picked, does nothing.
    func removeChosen(tmdbId: Int, listID: String? = nil) async {
        guard chosen == tmdbId, listID == choiceListID else { return }
        chosen = nil
        do {
            _ = try await remove(tmdbId: tmdbId, listID: listID) {}
            choiceOutcomes[tmdbId] = .done
        } catch SiriError.notOnWatchlist, SiriError.notOnThatList {
            choiceOutcomes[tmdbId] = .done
        } catch {
            choiceOutcomes[tmdbId] = .failed(error as? SiriError ?? .serverTrouble)
        }
    }
}
