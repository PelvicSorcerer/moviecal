import XCTest
@testable import Moviecal

/// The same cases as the website's `test/watchlist-view.test.ts`.
final class WatchlistArrangementTests: XCTestCase {
    private let today = "2026-06-20"

    private func item(_ id: String, added: String = "2026-06-13T05:00:00.000Z", title: String = "Movie", release: String?, status: TheaterStatus? = nil,
                      near: NearHome.Status? = nil) -> WatchlistItem {
        WatchlistItem(
            id: id,
            addedAt: added,
            movie: Movie(id: 1, tmdbId: 1, title: title, releaseDate: release, posterPath: nil, overview: nil,
                         theaterStatus: status, nearHome: near.map { NearHome(status: $0, checkedOn: nil) })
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

    func testStartsWithSoonestFirst() {
        XCTAssertEqual(WatchlistArrangement(), WatchlistArrangement(sort: .releaseSoonest, filter: .all))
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

    func testSoonestFirstPutsMoviesThatLeftTheatersBelowTheRest() {
        let list = [
            item("old", release: "1999-03-31", status: .left),
            item("streaming", release: "2026-06-18", status: .left),
            item("long-run", release: "2025-12-19", status: .playing),
            item("back-again", release: "1980-05-21", status: .playing),
            item("unchecked", release: "2026-01-16", status: .unknown),
            item("older-server", release: "2026-01-17"),
            item("on-sale", release: "2026-06-26", status: .playing),
            item("coming", release: "2026-12-18", status: .upcoming),
            item("undated", release: nil, status: .upcoming),
        ]
        func groups(_ sort: WatchlistSort, _ filter: WatchlistFilter = .all) -> [[String]] {
            let groups = WatchlistArrangement(sort: sort, filter: filter).groups(of: list, today: today)
            return [groups.current.map(\.id), groups.leftTheaters.map(\.id)]
        }
        let out = ["back-again", "long-run", "unchecked", "older-server"]
        let ahead = ["on-sale", "coming"]
        let left = ["streaming", "old"]

        XCTAssertEqual(groups(.releaseSoonest), [out + ahead + ["undated"], left])
        XCTAssertEqual(groups(.releaseSoonest, .released), [out, left])
        XCTAssertEqual(groups(.releaseSoonest, .upcoming), [ahead, []])
        XCTAssertEqual(ids(.releaseSoonest, of: list), out + ahead + ["undated"] + left)
        for sort in WatchlistSort.allCases where sort != .releaseSoonest && sort.order == nil {
            XCTAssertEqual(groups(sort)[0].count, list.count, "\(sort)")
            XCTAssertEqual(groups(sort)[1], [], "\(sort)")
        }
    }

    func testSoonestFirstPutsReleasedMoviesNotFoundNearHomeAboveTheOnesThatLeft() {
        let list = [
            item("left", release: "2026-06-01", status: .left),
            // Over near home, but playing elsewhere in the US.
            item("left-nearby", release: "2026-05-15", status: .left, near: .no),
            item("scrooged", release: "1988-11-22", status: .playing, near: .no),
            // Its title is playing, but the source doesn't say which movie that is.
            item("labyrinth", release: "1986-06-27", status: .unknown, near: .no),
            item("today-elsewhere", release: today, status: .playing, near: .no),
            item("advance-sales", release: "2026-06-21", status: .playing, near: .no),
            item("undated-no", release: nil, status: .playing, near: .no),
            item("nearby", release: "2026-05-01", status: .playing, near: .yes),
            item("not-known", release: "2020-01-01", status: .playing, near: .unknown),
            item("no-answer", release: "2021-01-01", status: .playing),
        ]
        func groups(_ filter: WatchlistFilter = .all, byHome: Bool = true) -> [[String]] {
            let groups = WatchlistArrangement(filter: filter).groups(of: list, today: today, byHome: byHome)
            XCTAssertEqual(groups.notPlaced, [])
            return [groups.current, groups.elsewhere, groups.leftTheaters].map { $0.map(\.id) }
        }
        let near = ["not-known", "no-answer", "nearby"]
        let elsewhere = ["today-elsewhere", "scrooged", "labyrinth"]
        let left = ["left", "left-nearby"]

        XCTAssertEqual(groups(), [near + ["advance-sales", "undated-no"], elsewhere, left])
        XCTAssertEqual(groups(.released), [near, elsewhere, left])
        XCTAssertEqual(groups(.upcoming), [["advance-sales"], [], []])
        XCTAssertEqual(ids(.releaseSoonest, of: list), near + ["advance-sales", "undated-no"] + elsewhere + left)
        XCTAssertEqual(
            groups(byHome: false),
            [["labyrinth", "scrooged"] + near + ["left-nearby", "today-elsewhere", "advance-sales", "undated-no"], [], ["left"]]
        )
        for sort in WatchlistSort.allCases where sort != .releaseSoonest {
            XCTAssertEqual(WatchlistArrangement(sort: sort).groups(of: list, today: today).elsewhere, [], "\(sort)")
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
