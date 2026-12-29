import Foundation

/// A movie's place in its list's own order. `position` is only for comparing
/// with the other places of one reading of the list; see `docs/api/v1-contract.md`.
public struct ListPlace: Codable, Hashable {
    public let position: Int
    /// When someone last placed the movie, in the server's one UTC format, so text
    /// order is date order.
    public let placedAt: String?
    /// A close call, or a spot that Help Me Order didn't settle.
    public let roughly: Bool?

    public init(position: Int) {
        self.init(position: position, placedAt: nil, roughly: nil)
    }

    public init(position: Int, placedAt: String?, roughly: Bool?) {
        self.position = position
        self.placedAt = placedAt
        self.roughly = roughly
    }
}

/// The orders that people make. A shared list can have all three, and none of
/// them changes another.
enum ListOrderKind: CaseIterable {
    /// The list's, the same for everyone on it.
    case list
    /// This person's, which nobody else sees.
    case own
    /// Everyone's own orders put together by the server. Nobody can change it.
    case everyones

    var sort: WatchlistSort {
        switch self {
        case .list: .custom
        case .own: .own
        case .everyones: .everyones
        }
    }

    /// Who the order is for, on a shared list.
    var audience: String {
        switch self {
        case .list: "The same for everyone"
        case .own: "Only you see it"
        case .everyones: "Everyone’s own, put together"
        }
    }
}

/// How many people's orders everyone's order is made from.
struct EveryonesOrder: Decodable, Equatable {
    let orderCount: Int
    let peopleCount: Int

    var summary: String { "Made from \(orderCount) of \(peopleCount) people’s orders" }
}

/// One change to a list's own order, or to a person's. It names the movie to go after, never the
/// whole order, so people who move different movies don't undo each other.
enum ListOrderChange: Equatable {
    /// Right after that item, or at the top when there is none. `roughly` marks a
    /// close call, or a spot that Help Me Order didn't settle.
    case place(String, after: String?, roughly: Bool = false)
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
    func applying(
        _ change: ListOrderChange, to order: ListOrderKind = .list,
        at now: String = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(.now)
    ) -> [WatchlistItem] {
        let known = Set(map(\.id))
        var placed = filter { $0.isPlaced(in: order) }
            .sorted { WatchlistItem.isEarlier($0, $1, in: order) }.map(\.id)
        var moved: (id: String, roughly: Bool)?
        switch change {
        case .place(let id, let after, let roughly):
            guard known.contains(id), id != after else { return self }
            // The movie to go after is gone, which the server will say too.
            if let after, !placed.contains(after) { return self }
            placed.removeAll { $0 == id }
            placed.insert(id, at: after.flatMap { placed.firstIndex(of: $0) }.map { $0 + 1 } ?? 0)
            moved = (id, roughly)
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
            let place = positions[item.id].map { position in
                // Being shifted by another movie's move doesn't count as being placed.
                if item.id != moved?.id, let old = item.place(in: order) {
                    return ListPlace(position: position, placedAt: old.placedAt, roughly: old.roughly)
                }
                return ListPlace(position: position, placedAt: now, roughly: item.id == moved?.id && moved?.roughly == true)
            }
            switch order {
            case .list: item.listPlace = place
            case .own: item.ownPlace = place
            case .everyones: break
            }
            return item
        }
    }
}

extension WatchlistItem {
    /// Only for comparing, and nil for a movie without a place in that order.
    private func position(in order: ListOrderKind) -> Int? {
        switch order {
        case .list: listPlace?.position
        case .own: ownPlace?.position
        case .everyones: everyonesPlace
        }
    }

    /// Nil for everyone's order too, which nobody places movies in.
    func place(in order: ListOrderKind) -> ListPlace? {
        switch order {
        case .list: listPlace
        case .own: ownPlace
        case .everyones: nil
        }
    }

    func isPlaced(in order: ListOrderKind) -> Bool { position(in: order) != nil }

    /// Placed movies by place, then the rest, oldest added first, as in
    /// `sortByListOrder` (`src/lib/watchlist/list-order.ts`).
    static func isEarlier(_ left: WatchlistItem, _ right: WatchlistItem, in order: ListOrderKind) -> Bool {
        let leftPlace = left.position(in: order) ?? .max
        let rightPlace = right.position(in: order) ?? .max
        return (leftPlace, left.addedAt, left.id) < (rightPlace, right.addedAt, right.id)
    }
}

/// The movies on screen in one of the orders people made, and the changes that can be
/// made there. A move is made next to a movie on screen, so one the person has
/// hidden as watched keeps its place among the others.
struct ListOrderRows {
    let placed: [WatchlistItem]
    let waiting: [WatchlistItem]
    let order: ListOrderKind

    init(_ shown: [WatchlistItem], in order: ListOrderKind = .list) {
        let sorted = shown.sorted { WatchlistItem.isEarlier($0, $1, in: order) }
        placed = sorted.filter { $0.isPlaced(in: order) }
        waiting = sorted.filter { !$0.isPlaced(in: order) }
        self.order = order
    }

    /// The moves that would change something for this movie.
    func moves(for item: WatchlistItem) -> [ListOrderMove] {
        ListOrderMove.allCases.filter { move in
            switch move {
            case .top: placed.first?.id != item.id
            case .bottom: placed.last?.id != item.id
            case .notPlaced: item.isPlaced(in: order)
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
    /// does. The title can be dragged too: down, it places the movies it passes.
    /// Up, it changes nothing, because a slip there could take out a whole order
    /// without asking. Empty when nothing changes.
    func changes(movingRow source: Int, to destination: Int) -> [ListOrderChange] {
        let titleRow = placed.count
        if source == titleRow {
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
        case .place(let id, nil, _):
            return title(id).map { "Moved \($0) to the top" }
        case .place(let id, let after?, _):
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
