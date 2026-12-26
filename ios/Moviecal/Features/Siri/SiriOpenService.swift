import Foundation

/// The work behind Siri's action that opens a movie's page.
@MainActor
final class SiriOpenService {
    private let watchlist: SiriWatchlistService
    private let lists: SiriListService
    private let navigator: AppNavigator

    init(watchlist: SiriWatchlistService, lists: SiriListService, navigator: AppNavigator) {
        self.watchlist = watchlist
        self.lists = lists
        self.navigator = navigator
    }

    var isSignedIn: Bool { (try? watchlist.requireSignedIn()) != nil }

    /// The movies a spoken title could mean. One with exactly this title on the
    /// person's lists wins over the same title elsewhere.
    func movies(titled title: String, year: Int? = nil) async throws -> SpokenTitleMatch {
        let listed: [MovieSearchResult]
        do {
            listed = try await lists.listedMovies(matching: title)
        } catch SiriError.notOnLists {
            listed = []
        }
        let wanted = SiriWatchlistService.comparable(title)
        func isNamed(_ movie: MovieSearchResult) -> Bool {
            SiriWatchlistService.comparable(movie.title) == wanted
                && (year.map { movie.releaseDate?.hasPrefix("\($0)-") == true } ?? true)
        }
        let named = listed.filter(isNamed)
        if !named.isEmpty { return named.count == 1 ? .clear(named[0]) : .unclear(named) }

        var found: [MovieSearchResult] = []
        do {
            found = try await watchlist.movies(matching: title)
        } catch SiriError.noMatch where !listed.isEmpty {
            // The similar ones on the lists are still worth offering.
        }
        let listedIDs = Set(listed.map(\.tmdbId))
        found.removeAll { listedIDs.contains($0.tmdbId) }
        // Only the first few are offered, so the exact title goes first.
        let candidates = found.filter(isNamed) + listed + found.filter { !isNamed($0) }
        return SiriWatchlistService.match(for: title, year: year, in: candidates)
    }

    func choices(from matches: [MovieSearchResult], limit: Int) async -> [MovieEntity] {
        await watchlist.withPosters(Array(matches.prefix(limit)))
    }

    /// Takes the app to the page of a movie found earlier. Signed out, the app
    /// stays on its sign-in screen.
    func open(tmdbId: Int?) {
        guard isSignedIn, let tmdbId, let movie = watchlist.movies(ids: [tmdbId]).first else { return }
        navigator.open(movie)
    }
}
