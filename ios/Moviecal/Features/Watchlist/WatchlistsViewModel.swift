import Foundation
import Observation

/// Loads every list the caller may read from `GET /api/v1/watchlists`.
@Observable
@MainActor
final class WatchlistsViewModel {
    enum LoadState: Equatable {
        case idle
        case loading
        case loaded([WatchlistSummary])
        case failed(String)
    }

    private(set) var state: LoadState = .idle

    /// Counts by list id. A list with no entry is shown without them.
    private(set) var overviews: [String: WatchlistOverview] = [:]

    private let apiClient: APIClient
    private var latestLoad = 0

    init(apiClient: APIClient) {
        self.apiClient = apiClient
    }

    /// Reloads the lists. Already-loaded lists stay visible while a refresh
    /// is in flight; a failed refresh replaces them so lists the caller may
    /// no longer be authorized for are not left on screen.
    ///
    /// Counts come from their own request, so lists show even when it fails.
    func load() async {
        latestLoad += 1
        let thisLoad = latestLoad
        if case .loaded = state {} else {
            state = .loading
        }
        async let fetchedOverviews = apiClient.fetchWatchlistOverviews()
        do {
            state = .loaded(try await apiClient.fetchWatchlists())
        } catch {
            guard !Task.isCancelled else { return }
            overviews = [:]
            state = .failed("Unable to load your watchlists. Pull to refresh to try again.")
            return
        }
        let newOverviews = try? await fetchedOverviews
        // A slow, older load must not overwrite a newer one's counts.
        guard !Task.isCancelled, thisLoad == latestLoad else { return }
        overviews = newOverviews ?? [:]
    }
}
