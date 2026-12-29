import Foundation

/// Which movies a round of Help Me Order suggests. The website suggests the same
/// ones, so both are tested with `ios/MoviecalTests/Watchlist/OrderRoundsExamples.json`.
enum OrderRound {
    static let size = 5
    private static let days = 14

    /// Up to two that are in theaters or out within two weeks, then up to one added in
    /// the last two weeks, then any. `shuffled` holds the movies without a place in a
    /// random order, which is what makes one round differ from the next.
    static func suggestions(from shuffled: [WatchlistItem], today: String) -> [WatchlistItem] {
        let lastDay = WatchlistArrangement.day(today, adding: days) ?? today
        let firstDay = WatchlistArrangement.day(today, adding: -days) ?? today
        let soon = shuffled.filter { item in
            guard let release = item.movie.knownReleaseDate else { return false }
            return item.movie.isInTheaters(on: today) || (today < release && release <= lastDay)
        }.prefix(2)
        // `addedAt` starts with its day.
        let new = shuffled.filter { $0.addedAt >= firstDay && !soon.contains($0) }.prefix(1)
        let first = Array(soon + new)
        return Array((first + shuffled.filter { !first.contains($0) }).prefix(size))
    }
}

/// Two movies next to each other in an order, for "Still the right way round?".
struct OrderPair: Equatable {
    let upper: WatchlistItem
    let lower: WatchlistItem
    /// The upper one's place on screen, from 1.
    let number: Int

    var ids: Set<String> { [upper.id, lower.id] }

    /// The neighbours that weren't asked about yet.
    static func all(in placed: [WatchlistItem], except asked: Set<Set<String>> = []) -> [OrderPair] {
        zip(placed, placed.dropFirst()).enumerated()
            .map { OrderPair(upper: $1.0, lower: $1.1, number: $0 + 1) }
            .filter { !asked.contains($0.ids) }
    }

    /// Close calls first: a movie placed roughly, with the one above it. Then the pair
    /// that was left alone longest, which starts when the later of the two was placed.
    static func next(
        in placed: [WatchlistItem], order: ListOrderKind, except asked: Set<Set<String>> = []
    ) -> OrderPair? {
        func rank(_ pair: OrderPair) -> (Int, String, String, Int) {
            let upper = pair.upper.place(in: order), lower = pair.lower.place(in: order)
            let times = [upper?.placedAt ?? "", lower?.placedAt ?? ""].sorted()
            let closeness = lower?.roughly == true ? 0 : upper?.roughly == true ? 1 : 2
            return (closeness, times[1], times[0], pair.number)
        }
        return all(in: placed, except: asked).min { rank($0) < rank($1) }
    }

    /// Saves both movies again, in the same spots or in each other's. That renews when
    /// they were placed and ends "roughly". `items` is the whole list, because a movie
    /// hidden as watched keeps its place too.
    func changes(swapping: Bool, in items: [WatchlistItem], order: ListOrderKind) -> [ListOrderChange] {
        let ids = ListOrderRows(items, in: order).placed.map(\.id)
        guard let top = ids.firstIndex(of: upper.id), let bottom = ids.firstIndex(of: lower.id), top < bottom
        else { return [] }
        let above = top == 0 ? nil : ids[top - 1]
        let between = ids[bottom - 1]
        return swapping
            ? [.place(lower.id, after: above), .place(upper.id, after: between == upper.id ? lower.id : between)]
            : [.place(upper.id, after: above), .place(lower.id, after: between)]
    }
}
