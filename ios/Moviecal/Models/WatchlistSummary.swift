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
    public let canChangeOrder: Bool

    public init(watchlist: WatchlistSummary, items: [WatchlistItem], canChangeOrder: Bool = false) {
        self.watchlist = watchlist
        self.items = items
        self.canChangeOrder = canChangeOrder
    }

    /// Whether anyone has placed a movie.
    var isArranged: Bool { items.contains { $0.listPlace != nil } }
}
