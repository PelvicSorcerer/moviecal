import Foundation
import Observation

/// One list, personal or shared: loads it from `GET /api/v1/watchlists/{id}`
/// and removes items from it.
@Observable
@MainActor
final class WatchlistDetailViewModel {
    enum LoadState: Equatable {
        case idle
        case loading
        case loaded(WatchlistDetail)
        case failed(String)
        /// The list no longer exists or the caller lost access (`403`/`404`).
        case unavailable
    }

    private(set) var state: LoadState = .idle
    private(set) var removalErrorMessage: String?

    let watchlistId: String
    private let apiClient: APIClient

    /// The list as the server last sent it. `state` shows it without the
    /// items that are being removed.
    private var serverDetail: WatchlistDetail?
    private var removingIds: Set<String> = []
    private var latestLoad = 0

    init(watchlistId: String, apiClient: APIClient) {
        self.watchlistId = watchlistId
        self.apiClient = apiClient
    }

    func load() async {
        if case .loaded = state {} else {
            state = .loading
        }
        await fetch(keepingListOnFailure: false)
    }

    /// Takes `item` off the screen at once, asks the server to remove it, then
    /// reloads so the list matches the server. A `404` for the item means it
    /// was already gone; a `404` for the list shows up in the reload.
    func remove(item: WatchlistItem) async {
        guard serverDetail?.items.contains(where: { $0.id == item.id }) == true,
              !removingIds.contains(item.id)
        else { return }

        removalErrorMessage = nil
        removingIds.insert(item.id)
        publish()

        var removed = true
        do {
            try await apiClient.removeItem(item.id, fromWatchlist: watchlistId)
        } catch APIClientError.notFound {
        } catch {
            removed = false
        }

        if removed, let detail = serverDetail {
            serverDetail = WatchlistDetail(
                watchlist: detail.watchlist,
                items: detail.items.filter { $0.id != item.id }
            )
        }
        removingIds.remove(item.id)
        publish()
        await fetch(keepingListOnFailure: true)

        if !removed, state != .unavailable {
            removalErrorMessage = "Unable to remove \"\(item.movie.title)\". Please try again."
        }
    }

    func dismissRemovalError() {
        removalErrorMessage = nil
    }

    private func fetch(keepingListOnFailure: Bool) async {
        latestLoad += 1
        let load = latestLoad
        do {
            let detail = try await apiClient.fetchWatchlistDetail(id: watchlistId)
            guard load == latestLoad else { return }
            serverDetail = detail
            publish()
        } catch APIClientError.notFound, APIClientError.accessDenied {
            guard load == latestLoad else { return }
            serverDetail = nil
            state = .unavailable
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            if keepingListOnFailure, serverDetail != nil { return }
            serverDetail = nil
            state = .failed("Unable to load this watchlist. Pull to refresh to try again.")
        }
    }

    private func publish() {
        guard let detail = serverDetail else { return }
        state = .loaded(WatchlistDetail(
            watchlist: detail.watchlist,
            items: detail.items.filter { !removingIds.contains($0.id) }
        ))
    }
}
