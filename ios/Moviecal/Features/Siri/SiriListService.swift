import Foundation

/// The work behind Siri's actions on lists: marking a movie watched and making
/// a list. `SiriWatchlistService` holds what all of Siri's actions share.
@MainActor
final class SiriListService {
    let apiClient: APIClient
    let watchlist: SiriWatchlistService
    /// For the list of choices on screen, by TMDb ID.
    private(set) var choiceOutcomes: [Int: MovieChoiceOutcome] = [:]

    init(apiClient: APIClient, watchlist: SiriWatchlistService) {
        self.apiClient = apiClient
        self.watchlist = watchlist
    }

    // MARK: - Marking watched

    /// The movies on the person's lists that a spoken title could mean. A list
    /// name only narrows the search, because a mark belongs to the movie and
    /// shows on every list that has it.
    func listedMovies(
        titled title: String, year: Int? = nil, onListNamed listName: String? = nil
    ) async throws -> SpokenTitleMatch {
        let similar = try await listedMovies(matching: title, onListNamed: listName)
        return SiriWatchlistService.match(for: title, year: year, in: similar)
    }

    /// The movie a typed or spoken title means, asking as `SiriWatchlistService.movie(for:choose:)` does.
    func movie(
        titled title: String,
        choose: ([MovieEntity]) async throws -> MovieEntity
    ) async throws -> MovieEntity {
        try await watchlist.movie(for: listedMovies(titled: title), choose: choose)
    }

    /// Movies not watched yet come first.
    func listedMovies(matching title: String, onListNamed listName: String? = nil) async throws -> [MovieSearchResult] {
        try watchlist.requireSignedIn()
        let listName = listName.flatMap { SiriWatchlistService.comparable($0).isEmpty ? nil : $0 }

        let items: [WatchlistItem]
        do {
            var lists = try await apiClient.fetchWatchlists()
            if let listName {
                lists = Self.lists(named: listName, in: lists)
                guard !lists.isEmpty else { throw SiriError.noSuchList }
            }
            items = try await self.items(on: lists)
        } catch let error as SiriError {
            throw error
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }

        let movies = Self.movies(from: items.filter { SiriWatchlistService.isSimilar(title, $0.movie.title) })
        guard !movies.isEmpty else { throw listName == nil ? SiriError.notOnLists : .notOnThatList }
        watchlist.remember(movies)
        return movies
    }

    /// Some of the movies on the person's lists, to pick from without a title.
    func suggestedMovies(limit: Int = 50) async throws -> [MovieSearchResult] {
        try watchlist.requireSignedIn()
        do {
            let items = try await items(on: try await apiClient.fetchWatchlists())
            let movies = Array(Self.movies(from: items).prefix(limit))
            watchlist.remember(movies)
            return movies
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    /// Each movie once, those not watched yet first.
    static func movies(from items: [WatchlistItem]) -> [MovieSearchResult] {
        var seen: Set<Int> = []
        return (items.filter { $0.watchedAt == nil } + items.filter { $0.watchedAt != nil })
            .map(\.movie)
            .filter { seen.insert($0.tmdbId).inserted }
            .map(MovieSearchResult.init)
    }

    /// Marks the movie through any of the person's lists that has it.
    func markWatched(tmdbId: Int) async throws {
        try watchlist.requireSignedIn()
        do {
            guard let place = try await apiClient.fetchSavedMovies()[tmdbId]?.first else {
                throw SiriError.notOnLists
            }
            _ = try await apiClient.setWatched(true, itemId: place.value, inWatchlist: place.key)
        } catch let error as SiriError {
            throw error
        } catch APIClientError.notFound {
            // Taken off the list a moment ago.
            throw SiriError.notOnLists
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    /// Marks the movie and gets its poster ready at the same time.
    func markWatchedWithPoster(_ movie: MovieEntity) async throws {
        async let poster: Void = watchlist.loadPoster(for: movie)
        try await markWatched(tmdbId: movie.id)
        await poster
    }

    func choices(from matches: [MovieSearchResult]) async -> [MovieEntity] {
        choiceOutcomes = [:]
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.choiceLimit)))
    }

    /// Marks a movie tapped in the list and keeps the outcome for redrawing it.
    func markChoice(tmdbId: Int) async {
        do {
            try await markWatched(tmdbId: tmdbId)
            choiceOutcomes[tmdbId] = .done
        } catch {
            choiceOutcomes[tmdbId] = .failed(error as? SiriError ?? .serverTrouble)
        }
    }

    private func items(on lists: [WatchlistSummary]) async throws -> [WatchlistItem] {
        var items: [WatchlistItem] = []
        for list in lists {
            do {
                items += try await apiClient.fetchWatchlistDetail(id: list.id).items
            } catch APIClientError.notFound, APIClientError.accessDenied {
                // The list was deleted, or the person taken off it, a moment ago.
            }
        }
        return items
    }

    /// The lists a spoken name could mean. The app calls the personal list "My
    /// Watchlist", whatever its stored name.
    nonisolated static func lists(named spoken: String, in lists: [WatchlistSummary]) -> [WatchlistSummary] {
        // The name to the letter comes first. It also tells apart names that differ
        // only in what `comparable` drops, such as an emoji.
        let said = spoken.trimmingCharacters(in: .whitespacesAndNewlines)
        let same = lists.filter { $0.shownName == said }
        if !same.isEmpty { return same }
        let wanted = SiriWatchlistService.comparable(spoken)
        guard !wanted.isEmpty else { return [] }
        let exact = lists.filter { list in
            let names = list.kind == .personal ? [list.name, "My Watchlist", "Watchlist", "Personal"] : [list.name]
            return names.contains { SiriWatchlistService.comparable($0) == wanted }
        }
        if !exact.isEmpty { return exact }
        // "my horror list" is the list called "Horror".
        let filler: Set = ["my", "our", "the", "list", "watchlist", "moviecal"]
        let words = SiriWatchlistService.words(spoken).subtracting(filler)
        // "my MovieCal watchlist" is the person's own, but "our list" isn't, and
        // neither is a name with a part that can't be compared.
        let own = filler.subtracting(["our"]).union(["own", "personal"])
        if said.split(whereSeparator: \.isWhitespace).allSatisfy({
            own.contains(SiriWatchlistService.comparable(String($0)))
        }) {
            return lists.filter { $0.kind == .personal }
        }
        guard !words.isEmpty else { return [] }
        return lists.filter { words.isSubset(of: SiriWatchlistService.words($0.name)) }
    }

    func list(id: String) async throws -> WatchlistSummary {
        let lists: [WatchlistSummary]
        do { lists = try await apiClient.fetchWatchlists() } catch { throw SiriWatchlistService.siriError(for: error) }
        guard let list = lists.first(where: { $0.id == id }) else { throw SiriError.listUnavailable }
        return list
    }

    // MARK: - Making a list

    /// Makes a shared list and returns its name. The request isn't safe to
    /// repeat, so when its outcome is unknown the answer says to check first.
    func createList(named name: String) async throws -> String {
        try watchlist.requireSignedIn()
        let valid: String
        switch WatchlistNameValidator.validate(name) {
        case .success(let name): valid = name
        case .failure(.blank): throw SiriError.listNameBlank
        case .failure(.tooLong): throw SiriError.listNameTooLong
        }
        do {
            return try await apiClient.createSharedWatchlist(name: valid).name
        } catch APIClientError.invalidRequest, APIClientError.accessDenied, APIClientError.notFound {
            throw SiriError.serverTrouble
        } catch where error.needsSignIn || error is URLError {
            // Refused, or never sent because the session couldn't be renewed.
            throw SiriWatchlistService.siriError(for: error)
        } catch {
            throw SiriError.listUnconfirmed
        }
    }
}
