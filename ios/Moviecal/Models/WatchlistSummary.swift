import Foundation

/// A list the caller may read. Matches `WatchlistView` in
/// `docs/api/v1-contract.md`. Decoding fails on an unknown `kind` or `role`
/// so unrecognized data is never shown.
public struct WatchlistSummary: Codable, Equatable, Hashable, Identifiable {
    public enum Kind: String, Codable, Hashable {
        case personal
        case shared
    }

    public enum Role: String, Codable, Hashable {
        case owner
        case editor
    }

    public let id: String
    public let kind: Kind
    public let name: String
    public let ownerUserId: String
    public let role: Role
    public let canEdit: Bool

    public init(id: String, kind: Kind, name: String, ownerUserId: String, role: Role, canEdit: Bool) {
        self.id = id
        self.kind = kind
        self.name = name
        self.ownerUserId = ownerUserId
        self.role = role
        self.canEdit = canEdit
    }

    /// The same list under the name the app shows for it.
    func named(_ name: String) -> WatchlistSummary {
        WatchlistSummary(
            id: id, kind: kind, name: name, ownerUserId: ownerUserId, role: role, canEdit: canEdit
        )
    }

    /// Only a shared list's owner may invite people. The server enforces the same.
    var canInvite: Bool { kind == .shared && role == .owner }

    /// Only a shared list's owner may delete it. The server enforces the same.
    var canDelete: Bool { kind == .shared && role == .owner }

    /// Only a shared list's owner sees who is on it. The server enforces the same.
    var canManageMembers: Bool { kind == .shared && role == .owner }

    /// Only a shared list's owner decides who can change its order. The server enforces the same.
    var canChooseWhoOrders: Bool { kind == .shared && role == .owner }

    /// An editor may leave a shared list. Its owner can't, only delete it.
    var canLeave: Bool { kind == .shared && role == .editor }

    /// What leaving a shared list does, in the website's words.
    static let leavingConsequences =
        "You lose access to its movies right away and they leave your calendar. "
            + "You can rejoin only with an invite link."

    /// What deleting a shared list does, in the website's words
    /// (`shared-watchlist-page-client.tsx`).
    static func deletionConsequences(name: String) -> String {
        "Deleting \(name) removes the list and every movie on it for everyone, and turns off its invite link. "
            + "Movies that are only on this list also leave members’ calendars. This cannot be undone."
    }
}

/// Pagination metadata from the shared/personal list reads.
public struct WatchlistPage: Codable, Equatable {
    public let limit: Int
    public let nextCursor: String?

    public init(limit: Int, nextCursor: String?) {
        self.limit = limit
        self.nextCursor = nextCursor
    }
}

/// A list together with its items, from `GET /api/v1/watchlists/{id}`.
public struct WatchlistDetail: Equatable {
    public let watchlist: WatchlistSummary
    public var items: [WatchlistItem]
    /// Whether this person may change the list's own order. Go by this, not by
    /// `canEdit`.
    public private(set) var canChangeOrder: Bool
    /// The owner's choice. Only says why `canChangeOrder` is false, and what to show
    /// the owner. Go by `canChangeOrder` for everything else.
    var onlyOwnerCanChangeOrder: Bool
    /// Whether this person may keep an order of their own, which takes a shared list.
    let canChangeOwnOrder: Bool
    /// Nil until two people have placed movies in their own orders.
    let everyonesOrder: EveryonesOrder?

    init(
        watchlist: WatchlistSummary, items: [WatchlistItem], canChangeOrder: Bool = false,
        onlyOwnerCanChangeOrder: Bool = false, canChangeOwnOrder: Bool = false, everyonesOrder: EveryonesOrder? = nil
    ) {
        self.watchlist = watchlist
        self.items = items
        self.canChangeOrder = canChangeOrder
        self.onlyOwnerCanChangeOrder = onlyOwnerCanChangeOrder
        self.canChangeOwnOrder = canChangeOwnOrder
        self.everyonesOrder = everyonesOrder
    }

    /// Whether anyone has placed a movie in the list's own order.
    var isArranged: Bool { isArranged(.list) }

    /// Whether that order exists, so that it can be shown.
    func isArranged(_ order: ListOrderKind) -> Bool {
        order == .everyones ? everyonesOrder != nil : items.contains { $0.isPlaced(in: order) }
    }

    func canChange(_ order: ListOrderKind) -> Bool {
        switch order {
        case .list: canChangeOrder
        case .own: canChangeOwnOrder
        case .everyones: false
        }
    }

    /// Whether this person can't change that order because the owner keeps it to themselves.
    func isKeptByOwner(_ order: ListOrderKind) -> Bool {
        order == .list && onlyOwnerCanChangeOrder && !canChangeOrder
    }

    /// The server just refused this person's change to the list order for that reason.
    mutating func keepOrderToOwner() {
        canChangeOrder = false
        onlyOwnerCanChangeOrder = true
    }

    /// What the list opens on. Never everyone's order.
    var openingSort: WatchlistSort {
        isArranged(.list) ? .custom : isArranged(.own) ? .own : .releaseSoonest
    }

    /// The sorts in the menu. An order is there once it exists. Where only one
    /// is possible, choosing it is also how it is started.
    var offeredSorts: [WatchlistSort] {
        WatchlistSort.allCases.filter { sort in
            guard let order = sort.order else { return true }
            return isArranged(order) || (order == .list && canChangeOrder && !canChangeOwnOrder)
        }
    }

    /// The orders this person can make or change.
    var changeableOrders: [ListOrderKind] { ListOrderKind.allCases.filter(canChange) }

    /// Whether Help Me Order has a movie to place, or two to compare again.
    func canHelp(with order: ListOrderKind) -> Bool {
        let rows = ListOrderRows(items.shown(.toWatch), in: order)
        return canChange(order) && (!rows.waiting.isEmpty || rows.placed.count > 1)
    }

    /// The list order or this person's own, where only the other exists and they
    /// could make this one too.
    var missingOrder: ListOrderKind? {
        guard canChangeOwnOrder, isArranged(.list) != isArranged(.own) else { return nil }
        let missing: ListOrderKind = isArranged(.list) ? .own : .list
        return canChange(missing) ? missing : nil
    }
}
