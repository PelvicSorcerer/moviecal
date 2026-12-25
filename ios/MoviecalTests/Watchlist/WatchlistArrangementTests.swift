import XCTest
@testable import Moviecal

/// The same cases as the website's `test/watchlist-view.test.ts`.
final class WatchlistArrangementTests: XCTestCase {
    private let today = "2026-06-20"

    private func item(_ id: String, added: String = "2026-06-13T05:00:00.000Z", title: String = "Movie", release: String?) -> WatchlistItem {
        WatchlistItem(
            id: id,
            addedAt: added,
            movie: Movie(id: 1, tmdbId: 1, title: title, releaseDate: release, posterPath: nil, overview: nil)
        )
    }

    private var items: [WatchlistItem] {
        [
            item("future", added: "2026-06-19T12:00:00.000Z", title: "Bravo", release: "2026-06-21"),
            item("past", added: "2026-06-18T12:00:00.000Z", title: "Charlie", release: "2026-06-19"),
            item("today", added: "2026-06-20T12:00:00.000Z", title: "Alpha", release: "2026-06-20"),
            item("unknown", added: "2026-06-17T12:00:00.000Z", title: "Delta", release: nil),
        ]
    }

    private func ids(_ sort: WatchlistSort, _ filter: WatchlistFilter = .all, of list: [WatchlistItem]? = nil) -> [String] {
        WatchlistArrangement(sort: sort, filter: filter).apply(to: list ?? items, today: today).map(\.id)
    }

    func testStartsWithTheWebsitesChoice() {
        XCTAssertEqual(WatchlistArrangement(), WatchlistArrangement(sort: .addedNewest, filter: .all))
    }

    func testEverySort() {
        XCTAssertEqual(ids(.addedNewest), ["today", "future", "past", "unknown"])
        XCTAssertEqual(ids(.addedOldest), ["unknown", "past", "future", "today"])
        XCTAssertEqual(ids(.releaseSoonest), ["past", "today", "future", "unknown"])
        XCTAssertEqual(ids(.releaseLatest), ["future", "today", "past", "unknown"])
        XCTAssertEqual(ids(.title), ["today", "future", "past", "unknown"])
    }

    func testEveryFilter() {
        XCTAssertEqual(ids(.addedNewest, .all), ["today", "future", "past", "unknown"])
        XCTAssertEqual(ids(.addedNewest, .upcoming), ["future"])
        XCTAssertEqual(ids(.addedNewest, .released), ["today", "past"])
    }

    func testEqualKeysAreOrderedById() {
        let pair = [item("b", release: today), item("a", release: today)]
        for sort in WatchlistSort.allCases {
            XCTAssertEqual(ids(sort, of: pair), ["a", "b"], "\(sort)")
            XCTAssertEqual(ids(sort, of: pair.reversed()), ["a", "b"], "\(sort)")
        }
    }

    func testUndatedMoviesGoLastInBothDirections() {
        let list = [items[3], item("another-unknown", release: ""), items[0]]
        XCTAssertEqual(ids(.releaseSoonest, of: list), ["future", "another-unknown", "unknown"])
        XCTAssertEqual(ids(.releaseLatest, of: list), ["future", "another-unknown", "unknown"])
    }

    func testSoonestFirstLeavesOutMoviesReleasedMoreThan45DaysAgo() {
        let list = items + [
            item("day-45", release: "2026-05-06"),
            item("day-46", release: "2026-05-05"),
            item("old", release: "1999-03-31"),
        ]

        XCTAssertEqual(ids(.releaseSoonest, of: list), ["day-45", "past", "today", "future", "unknown"])
        for sort in WatchlistSort.allCases where sort != .releaseSoonest {
            XCTAssertEqual(ids(sort, of: list).count, list.count)
            XCTAssertEqual(WatchlistArrangement(sort: sort).countLeftTheaters(in: list, today: today), 0)
        }
        for (filter, count) in [(WatchlistFilter.all, 2), (.released, 2), (.upcoming, 0)] {
            let arrangement = WatchlistArrangement(sort: .releaseSoonest, filter: filter)
            XCTAssertEqual(arrangement.countLeftTheaters(in: list, today: today), count, "\(filter)")
        }
    }

    /// The expected order is what JavaScript's
    /// `localeCompare(…, 'en', { sensitivity: 'base' })` gives.
    func testTitlesSortAsOnTheWebsite() {
        let expected = [
            "(500) Days of Summer", "12 Angry Men", "2001", "alien", "Alien 3", "Alien³", "Aliens",
            "Amelia", "Amélie", "Eternals", "Éternité", "Spider Man", "Spider-Man", "Spiderman",
            "The Thing", "Them", "Wall Street", "WALL·E", "Zodiac",
        ]
        let list = expected.reversed().map { item($0, title: $0, release: nil) }

        XCTAssertEqual(ids(.title, of: list), expected)
    }

    func testTitlesThatDifferOnlyInCaseOrAccentsAreOrderedById() {
        let list = [item("b", title: "amelie", release: nil), item("a", title: "Amélie", release: nil)]

        XCTAssertEqual(ids(.title, of: list), ["a", "b"])
    }

    func testTodayIsTheDevicesLocalDate() {
        let instant = Date(timeIntervalSince1970: 1_781_920_800) // 2026-06-20T02:00:00Z
        XCTAssertEqual(WatchlistArrangement.day(instant, timeZone: TimeZone(identifier: "UTC")!), "2026-06-20")
        XCTAssertEqual(WatchlistArrangement.day(instant, timeZone: TimeZone(identifier: "America/Chicago")!), "2026-06-19")
    }
}
