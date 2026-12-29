import Foundation

/// The orders a list can be shown in, as on the website
/// (`src/lib/watchlist-view.ts`).
enum WatchlistSort: CaseIterable {
    /// The list's own order (`ListOrder.swift`).
    case custom
    /// This person's own order of a shared list.
    case own
    /// Everyone's own orders put together.
    case everyones
    case addedNewest
    case addedOldest
    case releaseSoonest
    case releaseLatest
    case title

    var label: String {
        switch self {
        case .custom: "Custom order"
        case .own: "My order"
        case .everyones: "Everyone’s order"
        case .addedNewest: "Date added: newest first"
        case .addedOldest: "Date added: oldest first"
        case .releaseSoonest: "Release date: soonest first"
        case .releaseLatest: "Release date: latest first"
        case .title: "Title: A–Z"
        }
    }

    /// A shared list has one order for everyone, so there it is the list's.
    func label(for kind: WatchlistSummary.Kind) -> String {
        self == .custom && kind == .shared ? "List order" : label
    }

    /// The order that people made, or nil for a sort by date or title.
    var order: ListOrderKind? {
        switch self {
        case .custom: .list
        case .own: .own
        case .everyones: .everyones
        default: nil
        }
    }
}

enum WatchlistFilter: CaseIterable {
    case all
    case upcoming
    case released

    var label: String {
        switch self {
        case .all: "All"
        case .upcoming: "Upcoming"
        case .released: "Released"
        }
    }
}

/// How To watch is sorted and filtered. Watched keeps its own order.
struct WatchlistArrangement: Equatable {
    var sort = WatchlistSort.releaseSoonest
    var filter = WatchlistFilter.all

    /// How long after its release date a movie is assumed to stay in theaters.
    static let theatricalRunDays = 45

    /// The device's local date as `yyyy-MM-dd`, the form release dates take.
    static func day(_ date: Date = .now, timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// The items to show, in order. `today` comes from `day(_:timeZone:)`.
    func apply(to items: [WatchlistItem], today: String) -> [WatchlistItem] {
        let groups = groups(of: items, today: today)
        return groups.current + groups.leftTheaters + groups.notPlaced
    }

    /// The items to show, in order. "Soonest first" puts the movies that have left
    /// theaters in their own group below the rest, most recent first. The
    /// list's own order does the same with the movies nobody has placed. The other
    /// orders keep every movie in `current`.
    func groups(
        of items: [WatchlistItem], today: String
    ) -> (current: [WatchlistItem], leftTheaters: [WatchlistItem], notPlaced: [WatchlistItem]) {
        let shown = items.filter { matches($0, today: today) }
        if let order = sort.order {
            let rows = ListOrderRows(shown, in: order)
            return (rows.placed, [], rows.waiting)
        }
        guard sort == .releaseSoonest else { return (shown.sorted(by: isOrderedBefore), [], []) }
        let cutoff = Self.theatersCutoff(today: today)
        let latestFirst = WatchlistArrangement(sort: .releaseLatest)
        return (
            shown.filter { !Self.hasLeftTheaters($0, cutoff: cutoff) }.sorted(by: isOrderedBefore),
            shown.filter { Self.hasLeftTheaters($0, cutoff: cutoff) }.sorted(by: latestFirst.isOrderedBefore),
            []
        )
    }

    private func matches(_ item: WatchlistItem, today: String) -> Bool {
        if filter == .all { return true }
        guard let releaseDate = item.movie.knownReleaseDate else { return false }
        return filter == .upcoming ? releaseDate > today : releaseDate <= today
    }

    private static func theatersCutoff(today: String) -> String {
        day(today, adding: -theatricalRunDays) ?? ""
    }

    /// The `yyyy-MM-dd` day that many days after `day`, or nil if `day` isn't one.
    static func day(_ day: String, adding days: Int) -> String? {
        let utc = TimeZone(identifier: "UTC")!
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = utc
        let parts = day.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3,
              let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
              let result = calendar.date(byAdding: .day, value: days, to: date)
        else { return nil }
        return Self.day(result, timeZone: utc)
    }

    private static func hasLeftTheaters(_ item: WatchlistItem, cutoff: String) -> Bool {
        guard let releaseDate = item.movie.knownReleaseDate else { return false }
        return releaseDate < cutoff
    }

    private func isOrderedBefore(_ left: WatchlistItem, _ right: WatchlistItem) -> Bool {
        var comparison = ComparisonResult.orderedSame
        switch sort {
        case .custom, .own, .everyones:
            return WatchlistItem.isEarlier(left, right, in: sort.order ?? .list)
        case .addedNewest:
            comparison = Self.compare(right.addedAt, left.addedAt)
        case .addedOldest:
            comparison = Self.compare(left.addedAt, right.addedAt)
        case .title:
            comparison = left.movie.title.compare(
                right.movie.title,
                options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive],
                range: nil,
                locale: Locale(identifier: "en")
            )
        case .releaseSoonest, .releaseLatest:
            // Movies without a date go last in both directions.
            switch (left.movie.knownReleaseDate, right.movie.knownReleaseDate) {
            case (nil, .some): return false
            case (.some, nil): return true
            case (nil, nil): break
            case (.some(let leftDate), .some(let rightDate)):
                comparison = sort == .releaseSoonest
                    ? Self.compare(leftDate, rightDate)
                    : Self.compare(rightDate, leftDate)
            }
        }
        if comparison == .orderedSame { return left.id < right.id }
        return comparison == .orderedAscending
    }

    private static func compare(_ left: String, _ right: String) -> ComparisonResult {
        left == right ? .orderedSame : left < right ? .orderedAscending : .orderedDescending
    }
}

private extension Movie {
    var knownReleaseDate: String? {
        releaseDate?.isEmpty == false ? releaseDate : nil
    }
}
