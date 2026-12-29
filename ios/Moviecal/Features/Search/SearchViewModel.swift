import Foundation
import Observation

/// Debounces the Search tab's query text and calls
/// `GET /api/v1/movies/search` through `APIClient`.
@Observable
@MainActor
final class SearchViewModel {
    enum SearchState: Equatable {
        case idle
        case loading
        case loaded([MovieSearchResult])
        case noResults
        case failed(String)
    }

    /// The lists a result can be saved to.
    enum ListsState: Equatable {
        case loading
        case loaded([WatchlistSummary])
        case failed
    }

    /// One movie on one list.
    struct Placement: Hashable {
        let tmdbId: Int
        let listId: String
    }

    private(set) var state: SearchState = .idle
    private(set) var listsState: ListsState = .loading
    /// TMDb ID, then list ID, then the ID of the item on that list.
    private(set) var savedMovies: [Int: [String: String]] = [:]
    private(set) var saving: Set<Placement> = []
    /// Why the last change to a movie failed, by TMDb ID.
    private(set) var changeErrors: [Int: String] = [:]

    /// Asks the questions about the movie that was just added, while they are open.
    private(set) var placing: HelpMeOrder?
    /// Where that movie went.
    private(set) var placedText: String?
    /// Works out the offer, or where the movie went. Exposed so tests can await it.
    private(set) var placingTask: Task<Void, Never>?
    private var latestOffer: PlacingOffer?
    /// The lists each movie was added to since the last search.
    private var addedTo: [Int: Set<String>] = [:]

    /// Counts changes, so a reload that started before one can't undo it.
    private var revision = 0
    private var changedAt: [Placement: Int] = [:]
    private var latestListsLoad = 0

    var query: String = "" {
        didSet {
            guard query != oldValue else { return }
            queryDidChange()
        }
    }

    /// Exposed so tests can await the in-flight debounce/search without
    /// polling `state`.
    private(set) var searchTask: Task<Void, Never>?

    private let apiClient: APIClient
    private let siriDonations: SiriAddDonations
    private let debounceInterval: Duration

    init(
        apiClient: APIClient,
        siriDonations: SiriAddDonations = SiriAddDonations(),
        debounceInterval: Duration = .milliseconds(300)
    ) {
        self.apiClient = apiClient
        self.siriDonations = siriDonations
        self.debounceInterval = debounceInterval
    }

    func retry() async {
        searchTask?.cancel()
        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            state = .idle
            return
        }
        await performSearch(query: trimmed)
    }

    private func queryDidChange() {
        searchTask?.cancel()

        let trimmed = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            state = .idle
            return
        }

        searchTask = Task { [debounceInterval] in
            do {
                try await Task.sleep(for: debounceInterval)
            } catch {
                return
            }
            guard !Task.isCancelled else { return }
            await self.performSearch(query: trimmed)
        }
    }

    private func performSearch(query: String) async {
        state = .loading
        changeErrors = [:]
        addedTo = [:]
        leaveLast()
        // Together, so results appear already saying which lists they are on.
        async let lists: Void = refreshLists()
        do {
            let results = try await apiClient.searchMovies(query: query)
            await lists
            guard !Task.isCancelled else { return }
            state = results.isEmpty ? .noResults : .loaded(results)
        } catch {
            guard !Task.isCancelled else { return }
            state = .failed(Self.errorMessage(for: error))
        }
    }

    private static func errorMessage(for error: Error) -> String {
        if let text = error.tooManyLookupsText { return text }
        if let apiError = error as? APIClientError {
            switch apiError {
            case .serviceUnavailable:
                return "Movie search is unavailable right now. Try again later."
            case .invalidRequest:
                return "That search couldn't be completed. Try a different query."
            default:
                break
            }
        }
        return "Unable to search movies. Try again."
    }

    /// Reloads the lists and what is on them. A failed reload keeps what was
    /// already loaded; changing a list the caller has lost reloads again.
    func refreshLists() async {
        latestListsLoad += 1
        let load = latestListsLoad
        let startRevision = revision
        do {
            async let lists = apiClient.fetchWatchlists()
            async let saved = apiClient.fetchSavedMovies()
            let newLists = try await lists
            var newSaved = try await saved
            guard load == latestListsLoad, !Task.isCancelled else { return }
            for (placement, changed) in changedAt where changed > startRevision {
                newSaved[placement.tmdbId, default: [:]][placement.listId] =
                    savedMovies[placement.tmdbId]?[placement.listId]
            }
            savedMovies = newSaved
            listsState = .loaded(newLists.filter(\.canEdit))
        } catch {
            guard load == latestListsLoad, !Task.isCancelled else { return }
            if case .loaded = listsState { return }
            listsState = .failed
        }
    }

    /// Adds the movie to `list` or takes it off, changing no other list.
    /// Returns what to announce, or `nil` if nothing changed.
    @discardableResult
    func setOnList(_ tmdbId: Int, _ list: WatchlistSummary, onList: Bool) async -> String? {
        let placement = Placement(tmdbId: tmdbId, listId: list.id)
        guard !saving.contains(placement) else { return nil }
        saving.insert(placement)
        defer { saving.remove(placement) }
        changeErrors[tmdbId] = nil

        let failure = onList
            ? "Couldn't add to \(list.name). Try again."
            : "Couldn't remove from \(list.name). Try again."
        let lostAccess = "\(list.name) is no longer available to you."
        do {
            if onList {
                let item = try await apiClient.addItem(tmdbId: tmdbId, toWatchlist: list.id)
                record(item.id, at: placement)
                offerPlacing(item.id, at: placement)
                // Siri's action adds only to the person's own list.
                if list.kind == .personal {
                    siriDonations.added(tmdbId: tmdbId, title: item.movie.title)
                }
                return "Added to \(list.name)."
            }
            guard let itemId = savedMovies[tmdbId]?[list.id] else { return nil }
            do {
                try await apiClient.removeItem(itemId, fromWatchlist: list.id)
            } catch APIClientError.notFound {
                // Either someone else removed it or the list is gone.
                record(nil, at: placement)
                await refreshLists()
                guard isAvailable(list) else {
                    changeErrors[tmdbId] = lostAccess
                    return lostAccess
                }
            }
            record(nil, at: placement)
            addedTo[tmdbId]?.remove(list.id)
            placedText = nil
            if list.kind == .personal { siriDonations.removed(tmdbId: tmdbId) }
            return "Removed from \(list.name)."
        } catch APIClientError.notFound, APIClientError.accessDenied {
            await refreshLists()
            let message = isAvailable(list) ? failure : lostAccess
            changeErrors[tmdbId] = message
            return message
        } catch {
            let message = error.tooManyLookupsText.map { "Couldn't add to \(list.name). \($0)" } ?? failure
            changeErrors[tmdbId] = message
            return message
        }
    }

    // MARK: - Placing the movie that was just added

    /// Goes away when the movie does.
    var offer: PlacingOffer? {
        latestOffer.flatMap { offer in
            savedMovies.values.contains { $0[offer.detail.watchlist.id] == offer.item.id } ? offer : nil
        }
    }

    /// The movie is on the list by now, whatever comes of this. One added to several
    /// lists brings no offer.
    private func offerPlacing(_ itemId: String, at placement: Placement) {
        leaveLast()
        addedTo[placement.tmdbId, default: []].insert(placement.listId)
        guard addedTo[placement.tmdbId]?.count == 1 else { return }
        placingTask = Task {
            guard let detail = try? await apiClient.fetchWatchlistDetail(id: placement.listId),
                  !Task.isCancelled else { return }
            latestOffer = PlacingOffer(itemId: itemId, detail: detail)
        }
    }

    func leaveLast() {
        placingTask?.cancel()
        latestOffer = nil
        placedText = nil
    }

    func startPlacing() {
        guard placing == nil, let offer else { return }
        placing = HelpMeOrder(placing: offer.item, in: offer.order, of: offer.detail, apiClient: apiClient)
    }

    /// The questions closed, with or without a place for the movie.
    func finishPlacing() {
        guard let helper = placing else { return }
        placing = nil
        leaveLast()
        helper.stop()
        placingTask = Task {
            // Its place may still be on its way.
            await helper.task?.value
            if !Task.isCancelled { placedText = helper.quickPlaceText }
        }
    }

    private func record(_ itemId: String?, at placement: Placement) {
        revision += 1
        changedAt[placement] = revision
        savedMovies[placement.tmdbId, default: [:]][placement.listId] = itemId
    }

    private func isAvailable(_ list: WatchlistSummary) -> Bool {
        guard case .loaded(let lists) = listsState else { return true }
        return lists.contains { $0.id == list.id }
    }
}
