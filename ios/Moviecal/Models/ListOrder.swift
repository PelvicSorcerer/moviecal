import Foundation

/// A movie's place in its list's own order. `position` is only for comparing
/// with the other places of one reading of the list; see `docs/api/v1-contract.md`.
public struct ListPlace: Codable, Hashable {
    public let position: Int

    public init(position: Int) {
        self.position = position
    }
}

/// One change to a list's own order. It names the movie to go after, never the
/// whole order, so people who move different movies don't undo each other.
enum ListOrderChange: Equatable {
    /// Right after that item, or at the top when there is none.
    case place(String, after: String?)
    case unplace(String)
    /// Below the last placed movie, in this order.
    case placeLast([String])
    case clear
}

/// Where the menu on a movie can send it.
enum ListOrderMove: CaseIterable {
    case top
    case bottom
    case notPlaced

    var label: String {
        switch self {
        case .top: "Move to Top"
        case .bottom: "Move to Bottom"
        case .notPlaced: "Move to Not Placed"
        }
    }

    var symbol: String {
        switch self {
        case .top: "arrow.up.to.line"
        case .bottom: "arrow.down.to.line"
        case .notPlaced: "minus.circle"
        }
    }
}

extension Array where Element == WatchlistItem {
    /// What the server's own rule for the same change gives.
    func applying(_ change: ListOrderChange) -> [WatchlistItem] {
        let known = Set(map(\.id))
        var placed = filter { $0.listPlace != nil }.sorted(by: WatchlistItem.isEarlierInListOrder).map(\.id)
        switch change {
        case .place(let id, let after):
            guard known.contains(id), id != after else { return self }
            // The movie to go after is gone, which the server will say too.
            if let after, !placed.contains(after) { return self }
            placed.removeAll { $0 == id }
            placed.insert(id, at: after.flatMap { placed.firstIndex(of: $0) }.map { $0 + 1 } ?? 0)
        case .unplace(let id):
            placed.removeAll { $0 == id }
        case .placeLast(let ids):
            for id in ids where known.contains(id) && !placed.contains(id) { placed.append(id) }
        case .clear:
            placed = []
        }
        let positions = Dictionary(uniqueKeysWithValues: placed.enumerated().map { ($1, $0) })
        return map { item in
            var item = item
            item.listPlace = positions[item.id].map(ListPlace.init)
            return item
        }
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

/// The movies on screen in the list's own order, and the changes that can be
/// made there. A move is made next to a movie on screen, so one the person has
/// hidden as watched keeps its place among the others.
struct ListOrderRows {
    let placed: [WatchlistItem]
    let waiting: [WatchlistItem]

    init(_ shown: [WatchlistItem]) {
        let sorted = shown.sorted(by: WatchlistItem.isEarlierInListOrder)
        placed = sorted.filter { $0.listPlace != nil }
        waiting = sorted.filter { $0.listPlace == nil }
    }

    /// The moves that would change something for this movie.
    func moves(for item: WatchlistItem) -> [ListOrderMove] {
        ListOrderMove.allCases.filter { move in
            switch move {
            case .top: placed.first?.id != item.id
            case .bottom: placed.last?.id != item.id
            case .notPlaced: item.listPlace != nil
            }
        }
    }

    func change(_ move: ListOrderMove, _ item: WatchlistItem) -> ListOrderChange {
        switch move {
        case .top: .place(item.id, after: nil)
        case .bottom: .place(item.id, after: placed.last { $0.id != item.id }?.id)
        case .notPlaced: .unplace(item.id)
        }
    }

    /// A row dragged among the placed movies, the "Not placed yet" title, and
    /// the rest. `destination` counts the rows before the drag, as `onMove`
    /// does. The title can be dragged too: it places the movies it passes on the
    /// way down, and takes them out on the way up. Empty when nothing changes.
    func changes(movingRow source: Int, to destination: Int) -> [ListOrderChange] {
        let titleRow = placed.count
        if source == titleRow {
            if destination < titleRow { return placed[destination...].map { .unplace($0.id) } }
            let passed = waiting.prefix(max(0, destination - titleRow - 1))
            return passed.isEmpty ? [] : [.placeLast(passed.map(\.id))]
        }
        if source > titleRow {
            guard destination <= titleRow, waiting.indices.contains(source - titleRow - 1) else { return [] }
            return [.place(waiting[source - titleRow - 1].id, after: destination == 0 ? nil : placed[destination - 1].id)]
        }
        let item = placed[source]
        if destination > titleRow { return [.unplace(item.id)] }
        // Dropped where it was.
        if destination == source || destination == source + 1 { return [] }
        return [.place(item.id, after: destination == 0 ? nil : placed[destination - 1].id)]
    }

    /// What VoiceOver says once the change is on screen.
    func announcement(for change: ListOrderChange) -> String? {
        func title(_ id: String) -> String? { (placed + waiting).first { $0.id == id }?.movie.title }
        switch change {
        case .place(let id, nil):
            return title(id).map { "Moved \($0) to the top" }
        case .place(let id, let after?):
            guard let moved = title(id), let above = title(after) else { return nil }
            let isLast = placed.last { $0.id != id }?.id == after
            return isLast ? "Moved \(moved) to the bottom, below \(above)" : "Moved \(moved) below \(above)"
        case .unplace(let id):
            return title(id).map { "Moved \($0) to Not placed yet" }
        case .placeLast(let ids):
            return ids.count == 1 ? "Placed 1 movie" : "Placed \(ids.count) movies"
        case .clear:
            return "Cleared the order"
        }
    }
}
