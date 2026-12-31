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
        case .addedNewest: "Date added: newest"
        case .addedOldest: "Date added: oldest"
        case .releaseSoonest: "Release date: soonest"
        case .releaseLatest: "Release date: latest"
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

    /// The device's local date as `yyyy-MM-dd`, the form release dates take.
    static func day(_ date: Date = .now, timeZone: TimeZone = .current) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// The items to show, in order. `today` comes from `day(_:timeZone:)`.
    /// `byHome` is false for an order that others see too: what plays near this
    /// person's home stays out of it.
    func apply(to items: [WatchlistItem], today: String, byHome: Bool = true) -> [WatchlistItem] {
        let groups = groups(of: items, today: today, byHome: byHome)
        return groups.current + groups.elsewhere + groups.leftTheaters + groups.notPlaced
    }

    /// The parts of the list, top to bottom. Every order fills `current`.
    struct Groups: Equatable {
        var current: [WatchlistItem] = []
        /// Out, but not found near this person's home.
        var elsewhere: [WatchlistItem] = []
        var leftTheaters: [WatchlistItem] = []
        var notPlaced: [WatchlistItem] = []
    }

    /// The items to show, in order. "Soonest first" ends with the movies not found
    /// near home and then the ones that have left theaters, each most recent first.
    /// The orders people make end with the movies nobody has placed.
    func groups(of items: [WatchlistItem], today: String, byHome: Bool = true) -> Groups {
        let shown = items.filter { matches($0, today: today) }
        if let order = sort.order {
            let rows = ListOrderRows(shown, in: order)
            return Groups(current: rows.placed, notPlaced: rows.waiting)
        }
        guard sort == .releaseSoonest else { return Groups(current: shown.sorted(by: isOrderedBefore)) }
        let latestFirst = WatchlistArrangement(sort: .releaseLatest)
        var groups = Groups()
        for item in shown {
            if item.movie.hasLeftTheaters && (byHome || !item.movie.hasLeftOnlyNearHome) {
                groups.leftTheaters.append(item)
            } else if byHome && item.movie.isOutButNotNearHome(on: today) {
                groups.elsewhere.append(item)
            } else {
                groups.current.append(item)
            }
        }
        groups.current.sort(by: isOrderedBefore)
        groups.elsewhere.sort(by: latestFirst.isOrderedBefore)
        groups.leftTheaters.sort(by: latestFirst.isOrderedBefore)
        return groups
    }

    private func matches(_ item: WatchlistItem, today: String) -> Bool {
        if filter == .all { return true }
        guard let releaseDate = item.movie.knownReleaseDate else { return false }
        return filter == .upcoming ? releaseDate > today : releaseDate <= today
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

extension Movie {
    var knownReleaseDate: String? {
        releaseDate?.isEmpty == false ? releaseDate : nil
    }

    /// One that isn't out yet can have a "no" too, with tickets on sale elsewhere,
    /// and stays with what is coming.
    fileprivate func isOutButNotNearHome(on today: String) -> Bool {
        guard nearHome?.status == .no, let knownReleaseDate else { return false }
        return knownReleaseDate <= today
    }

    /// It is over near this person's home, but plays elsewhere: the server never
    /// sends a "no" for one that has left the whole US.
    fileprivate var hasLeftOnlyNearHome: Bool { hasLeftTheaters && nearHome?.status == .no }
}
