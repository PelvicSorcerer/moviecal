import Foundation
import Observation

/// One list, personal or shared: loads it from `GET /api/v1/watchlists/{id}`,
/// removes items from it, marks them watched, and deletes or leaves the list itself.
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

        /// Whether to offer adding movies. `summary` answers until the list loads.
        func canAdd(to summary: WatchlistSummary) -> Bool {
            switch self {
            case .unavailable: false
            case .loaded(let detail): detail.watchlist.canEdit
            case .idle, .loading, .failed: summary.canEdit
            }
        }
    }

    private(set) var state: LoadState = .idle
    private(set) var removalErrorMessage: String?
    private(set) var watchedErrorMessage: String?
    private(set) var show = WatchlistShow.toWatch
    /// Kept while switching views, and for as long as the screen is open.
    private(set) var arrangement = WatchlistArrangement()
    /// Marks made in the view on screen, by item id.
    private(set) var recentChanges: [String: WatchedChange] = [:]
    /// Items whose mark is being saved.
    private(set) var savingIds: Set<String> = []
    private(set) var isDeletingList = false
    /// True once the server has deleted the list at this person's request.
    private(set) var isListDeleted = false
    private(set) var deleteListErrorMessage: String?
    private(set) var isLeavingList = false
    /// True once the server has taken this person off the list, as they asked.
    private(set) var hasLeftList = false
    private(set) var leaveListErrorMessage: String?

    let watchlistId: String
    private let apiClient: APIClient

    /// The list as the server last sent it. `state` shows it without the
    /// items that are being removed, and with marks that are being saved.
    private var serverDetail: WatchlistDetail?
    private var removingIds: Set<String> = []
    /// What each mark being saved will make the item's `watchedAt`.
    private var pendingMarks: [String: String?] = [:]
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

    /// Switches views, which turns confirmations back into plain rows.
    func select(_ show: WatchlistShow) {
        self.show = show
        recentChanges = [:]
    }

    func arrange(_ arrangement: WatchlistArrangement) {
        self.arrangement = arrangement
    }

    /// Moves `item` at once, then asks the server to keep the mark. If that
    /// fails the movie goes back and `watchedErrorMessage` says so.
    func setWatched(_ watched: Bool, item: WatchlistItem) async {
        guard let current = serverDetail?.items.first(where: { $0.id == item.id }),
              !savingIds.contains(item.id)
        else { return }

        watchedErrorMessage = nil
        let previousChange = recentChanges[item.id]
        let optimisticDate = watched ? Date.now.ISO8601Format() : nil
        savingIds.insert(item.id)
        pendingMarks[item.id] = .some(optimisticDate)
        // Undoing the change on screen leaves a plain row again.
        recentChanges[item.id] = previousChange == nil
            ? WatchedChange(watched: watched, watchedAt: optimisticDate ?? current.watchedAt ?? "")
            : nil
        publish()

        do {
            let watchedAt = try await apiClient.setWatched(watched, itemId: item.id, inWatchlist: watchlistId)
            updateServerItem(item.id, watchedAt: watchedAt)
            finishMark(item.id)
            // Also discards any load that started before the mark was saved.
            await fetch(keepingListOnFailure: true)
        } catch {
            // The view may have changed meanwhile, which cleared the rows.
            if recentChanges[item.id] != nil || previousChange != nil {
                recentChanges[item.id] = previousChange
            }
            finishMark(item.id)
            if case APIClientError.notFound = error {
                await fetch(keepingListOnFailure: true)
            }
            if state != .unavailable {
                watchedErrorMessage = "Unable to save that for \"\(item.movie.title)\". Please try again."
            }
        }
    }

    func dismissWatchedError() {
        watchedErrorMessage = nil
    }

    /// Deletes the whole list for everyone. If the request fails, a reload
    /// tells a list that is gone after all (deleted elsewhere, or the reply
    /// was lost) from one that is still there and can be tried again.
    func deleteList() async {
        guard !isDeletingList, !isListDeleted else { return }
        deleteListErrorMessage = nil
        isDeletingList = true
        defer { isDeletingList = false }

        do {
            try await apiClient.deleteSharedWatchlist(id: watchlistId)
            // Discards any load still running, which would find no list.
            latestLoad += 1
            isListDeleted = true
        } catch {
            await fetch(keepingListOnFailure: true)
            if state != .unavailable {
                deleteListErrorMessage = "We couldn’t delete this list. Try again."
            }
        }
    }

    func dismissDeleteListError() {
        deleteListErrorMessage = nil
    }

    /// Takes this person off the list, which stays for everyone else. A
    /// failure is checked with a reload, as for `deleteList()`.
    func leaveList() async {
        guard !isLeavingList, !hasLeftList else { return }
        leaveListErrorMessage = nil
        isLeavingList = true
        defer { isLeavingList = false }

        do {
            try await apiClient.leaveSharedWatchlist(id: watchlistId)
            latestLoad += 1
            hasLeftList = true
        } catch {
            await fetch(keepingListOnFailure: true)
            if state != .unavailable {
                leaveListErrorMessage = "We couldn’t take you off this list. Try again."
            }
        }
    }

    func dismissLeaveListError() {
        leaveListErrorMessage = nil
    }

    private func finishMark(_ itemId: String) {
        savingIds.remove(itemId)
        pendingMarks[itemId] = nil
        publish()
    }

    private func updateServerItem(_ itemId: String, watchedAt: String?) {
        guard let detail = serverDetail else { return }
        serverDetail = WatchlistDetail(
            watchlist: detail.watchlist,
            items: detail.items.map { item in
                var item = item
                if item.id == itemId { item.watchedAt = watchedAt }
                return item
            }
        )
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
            items: detail.items.filter { !removingIds.contains($0.id) }.map { item in
                var item = item
                if let pending = pendingMarks[item.id] { item.watchedAt = pending }
                return item
            }
        ))
    }
}
