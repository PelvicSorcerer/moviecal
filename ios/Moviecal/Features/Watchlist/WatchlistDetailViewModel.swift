import Foundation
import Observation

/// One list, personal or shared: loads it from `GET /api/v1/watchlists/{id}`,
/// removes items from it, marks them watched, puts them in order, and deletes or
/// leaves the list itself.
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
    /// The person is putting the list in order.
    private(set) var isArranging = false
    /// "Who is this order for?" is on screen.
    private(set) var isAskingWhoFor = false
    /// Help Me Order, while it is open.
    private(set) var helper: HelpMeOrder?
    /// Movies skipped there, which it doesn't suggest again while this list is open.
    private var skippedIds: Set<String> = []
    private(set) var orderErrorMessage: String?
    /// The owner is deciding who can change the list order.
    private(set) var isChoosingWhoCanOrder = false
    private(set) var isSavingWhoCanOrder = false
    private(set) var whoCanOrderErrorMessage: String?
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
    /// Changes to the order that are on screen and not saved yet, first made first.
    private var pendingChanges: [(change: ListOrderChange, order: ListOrderKind)] = []
    /// Saves them, one at a time. Exposed so tests can await it.
    private(set) var orderTask: Task<Void, Never>?
    private var hasOpened = false
    private var latestLoad = 0

    init(watchlistId: String, apiClient: APIClient) {
        self.watchlistId = watchlistId
        self.apiClient = apiClient
    }

    /// The list on screen, once there is one.
    var loadedDetail: WatchlistDetail? {
        if case .loaded(let detail) = state { detail } else { nil }
    }

    func load() async {
        if case .loaded = state {} else {
            state = .loading
        }
        await fetch(keepingListOnFailure: isArranging || !pendingChanges.isEmpty)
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

        if removed { serverDetail?.items.removeAll { $0.id == item.id } }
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

    /// Choosing the list's own order before anyone has made one starts it.
    func arrange(_ arrangement: WatchlistArrangement) {
        let choosesOrder = arrangement.sort == .custom && self.arrangement.sort != .custom
        self.arrangement = arrangement
        if choosesOrder, serverDetail?.isArranged == false {
            self.arrangement.filter = .all
            startArranging(.list)
        }
    }

    // MARK: - The orders people make

    /// Asks who the order is for where this person can make more than one.
    func startNewOrder() {
        guard let orders = serverDetail?.changeableOrders, let first = orders.first else { return }
        if orders.count > 1 { isAskingWhoFor = true } else { startArranging(first) }
    }

    func stopAskingWhoFor() {
        isAskingWhoFor = false
    }

    /// Movies move only while all of them are on screen, so this ends any filter.
    func startArranging(_ order: ListOrderKind) {
        isAskingWhoFor = false
        guard serverDetail?.canChange(order) == true else { return }
        arrangement = WatchlistArrangement(sort: order.sort)
        recentChanges = [:]
        isArranging = true
    }

    /// Without an order, it asks whom the order is for where there is a choice.
    func startHelping(with order: ListOrderKind? = nil) {
        guard helper == nil, case .loaded(let detail) = state else { return }
        let orders = order.map { [$0] } ?? detail.changeableOrders
        guard !orders.isEmpty, orders.allSatisfy(detail.canChange) else { return }
        isAskingWhoFor = false
        helper = HelpMeOrder(
            detail: detail, orders: orders, apiClient: apiClient, earlierSaves: orderTask, skippedIds: skippedIds
        )
    }

    /// Shows the order that was worked out, also when the person stopped halfway.
    /// Returns what is left to do, so tests can await it.
    @discardableResult
    func finishHelping() -> Task<Void, Never>? {
        guard let helper else { return nil }
        self.helper = nil
        skippedIds = helper.skippedIds
        helper.stop()
        // While earlier moves are still being saved, nothing was saved there yet.
        guard helper.task != nil, orderTask == nil else { return orderTask }
        let hadSaved = helper.hasSaved
        if hadSaved {
            takeOrder(from: helper)
            showOrder(helper.order)
        }
        // The last movie's place may still be on its way. Moves made meanwhile, and
        // Help Me Order when it is opened again, wait for it.
        orderTask = Task {
            await helper.task?.value
            if helper.hasSaved {
                takeOrder(from: helper)
                if !hadSaved, !isArranging { showOrder(helper.order) }
            }
            await savePendingChanges()
        }
        return orderTask
    }

    private func takeOrder(from helper: HelpMeOrder) {
        guard serverDetail != nil else { return }
        // Discards any load that may have read the list before the last place.
        latestLoad += 1
        serverDetail = helper.detail
        publish()
    }

    private func showOrder(_ order: ListOrderKind) {
        isArranging = false
        recentChanges = [:]
        show = .toWatch
        arrangement = WatchlistArrangement(sort: order.sort)
        publish()
    }

    func finishArranging() async {
        isArranging = false
        settleOrder()
        // Otherwise the reload comes after the last save.
        if orderTask == nil { await fetch(keepingListOnFailure: true) }
    }

    /// Shows the change at once and saves it in the background. If that fails,
    /// the list goes back to what the server has and `orderErrorMessage` says so.
    func changeOrder(_ change: ListOrderChange, in order: ListOrderKind = .list) {
        guard let detail = serverDetail else { return }
        guard detail.canChange(order) else {
            // The owner's choice arrived while the person was making this change.
            if detail.isKeptByOwner(order) { orderErrorMessage = Self.keptByOwnerMessage }
            return
        }
        orderErrorMessage = nil
        pendingChanges.append((change, order))
        publish()
        if orderTask == nil { orderTask = Task { await savePendingChanges() } }
    }

    /// Places every movie in the order on screen, also the ones this person has
    /// watched: on a shared list, leaving those out would show the others which
    /// they are. The order everyone on a shared list sees leaves out what plays
    /// near this person's home.
    func placeAllSoonestFirst(today: String = WatchlistArrangement.day()) {
        guard let detail = serverDetail, let order = arrangement.sort.order else { return }
        let isForEveryone = detail.watchlist.kind == .shared && order == .list
        let ids = WatchlistArrangement().apply(to: detail.items, today: today, byHome: !isForEveryone).map(\.id)
        for start in stride(from: 0, to: ids.count, by: Self.mostPlacedAtOnce) {
            changeOrder(.placeLast(Array(ids[start..<min(start + Self.mostPlacedAtOnce, ids.count)])), in: order)
        }
    }

    /// The server's limit on one request.
    private static let mostPlacedAtOnce = 1000

    func dismissOrderError() {
        orderErrorMessage = nil
    }

    private static let keptByOwnerMessage = "The last change wasn’t saved. \(ListOrderText.keptByOwner)"

    private func savePendingChanges() async {
        while let (change, order) = pendingChanges.first {
            do {
                try await apiClient.changeOrder(change, in: order, ofWatchlist: watchlistId)
                if let items = serverDetail?.items { serverDetail?.items = items.applying(change, to: order) }
                pendingChanges.removeFirst()
                // Discards any load that may have read the list before the change.
                latestLoad += 1
                publish()
            } catch APIClientError.onlyOwnerCanChangeOrder {
                // Changes to the person's own order don't depend on the owner's choice.
                pendingChanges.removeAll { $0.order == .list }
                serverDetail?.keepOrderToOwner()
                publish()
                await fetch(keepingListOnFailure: true)
                if state != .unavailable { orderErrorMessage = Self.keptByOwnerMessage }
            } catch {
                // The later ones were made on top of this one.
                pendingChanges = []
                publish()
                await fetch(keepingListOnFailure: true)
                if state != .unavailable {
                    orderErrorMessage = "The last change wasn’t saved, so the list is back in its saved order. "
                        + "Please try again."
                }
            }
        }
        orderTask = nil
        // Not while arranging, when other people's moves would shift the rows
        // under the person's finger.
        if !isArranging { await fetch(keepingListOnFailure: true) }
    }

    // MARK: - Who can change the list order

    func startChoosingWhoCanOrder() {
        guard serverDetail?.watchlist.canChooseWhoOrders == true else { return }
        whoCanOrderErrorMessage = nil
        isChoosingWhoCanOrder = true
    }

    func stopChoosingWhoCanOrder() {
        isChoosingWhoCanOrder = false
    }

    /// Saves the owner's choice, which never changes the order itself. The question
    /// stays open until the server has it.
    func setOnlyOwnerCanChangeOrder(_ onlyOwner: Bool) async {
        guard isChoosingWhoCanOrder, !isSavingWhoCanOrder, let detail = serverDetail else { return }
        whoCanOrderErrorMessage = nil
        guard detail.onlyOwnerCanChangeOrder != onlyOwner else { return stopChoosingWhoCanOrder() }
        isSavingWhoCanOrder = true
        defer { isSavingWhoCanOrder = false }

        do {
            try await apiClient.setOnlyOwnerCanChangeOrder(onlyOwner, ofWatchlist: watchlistId)
            // Discards any load that may have read the list before the choice.
            latestLoad += 1
            serverDetail?.onlyOwnerCanChangeOrder = onlyOwner
            publish()
            stopChoosingWhoCanOrder()
        } catch {
            // The choice may have been saved all the same.
            await fetch(keepingListOnFailure: true)
            if serverDetail?.onlyOwnerCanChangeOrder == onlyOwner {
                stopChoosingWhoCanOrder()
            } else {
                whoCanOrderErrorMessage = "Your choice wasn’t saved. Please try again."
            }
        }
    }

    /// Without a placed movie there is no order to show, except while making one.
    private func settleOrder() {
        // What the server has, so a removal that may still fail doesn't count.
        guard let detail = serverDetail else { return }
        if detail.changeableOrders.count < 2 { isAskingWhoFor = false }
        if !detail.watchlist.canChooseWhoOrders { isChoosingWhoCanOrder = false }
        guard let order = arrangement.sort.order else { return }
        if !detail.canChange(order) { isArranging = false }
        if !detail.isArranged(order), !isArranging, !pendingChanges.contains(where: { $0.order == order }) {
            arrangement.sort = detail.openingSort
        }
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
        guard let index = serverDetail?.items.firstIndex(where: { $0.id == itemId }) else { return }
        serverDetail?.items[index].watchedAt = watchedAt
    }

    private func fetch(keepingListOnFailure: Bool) async {
        latestLoad += 1
        let load = latestLoad
        do {
            let detail = try await apiClient.fetchWatchlistDetail(id: watchlistId)
            guard load == latestLoad else { return }
            serverDetail = detail
            if !hasOpened {
                hasOpened = true
                arrangement.sort = detail.openingSort
            }
            publish()
        } catch APIClientError.notFound, APIClientError.accessDenied {
            guard load == latestLoad else { return }
            serverDetail = nil
            state = .unavailable
            isArranging = false
            isAskingWhoFor = false
            isChoosingWhoCanOrder = false
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            if keepingListOnFailure, serverDetail != nil { return }
            serverDetail = nil
            state = .failed("Unable to load this watchlist. Pull to refresh to try again.")
        }
    }

    private func publish() {
        guard var detail = serverDetail else { return }
        detail.items = pendingChanges.reduce(detail.items) { $0.applying($1.change, to: $1.order) }
            .filter { !removingIds.contains($0.id) }
            .map { item in
                var item = item
                if let pending = pendingMarks[item.id] { item.watchedAt = pending }
                return item
            }
        state = .loaded(detail)
        settleOrder()
    }
}
