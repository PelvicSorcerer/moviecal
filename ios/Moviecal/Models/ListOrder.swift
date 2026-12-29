import Foundation

/// A movie's place in its list's own order. `position` is only for comparing
/// with the other places of one reading of the list; see `docs/api/v1-contract.md`.
public struct ListPlace: Codable, Hashable {
    public let position: Int

    public init(position: Int) {
        self.position = position
    }
}

extension WatchlistItem {
    /// Placed movies by place, then the rest, oldest added first, as in
    /// `sortByListOrder` (`src/lib/watchlist/list-order.ts`).
    static func isEarlierInListOrder(_ left: WatchlistItem, _ right: WatchlistItem) -> Bool {
        let leftPlace = left.listPlace?.position ?? .max
        let rightPlace = right.listPlace?.position ?? .max
        return (leftPlace, left.addedAt, left.id) < (rightPlace, right.addedAt, right.id)
    }
}

/// The movies on screen in the list's own order, and the ones nobody has placed.
struct ListOrderRows {
    let placed: [WatchlistItem]
    let waiting: [WatchlistItem]

    init(_ shown: [WatchlistItem]) {
        let sorted = shown.sorted(by: WatchlistItem.isEarlierInListOrder)
        placed = sorted.filter { $0.listPlace != nil }
        waiting = sorted.filter { $0.listPlace == nil }
    }
}
