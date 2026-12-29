import XCTest
@testable import Moviecal

/// The rules of a list's own order, apart from any request.
final class ListOrderTests: XCTestCase {
    /// `position` nil means not placed. Later ones were added later.
    private func list(_ positions: KeyValuePairs<String, Int?>) -> [WatchlistItem] {
        positions.enumerated().map { index, entry in
            WatchlistItem(
                id: entry.key, addedAt: "2026-06-1\(index)T05:00:00.000Z",
                movie: Movie(id: 1, tmdbId: 1, title: entry.key.uppercased(), releaseDate: nil, posterPath: nil, overview: nil),
                listPlace: entry.value.map(ListPlace.init)
            )
        }
    }

    /// The order on screen, with `|` where the movies nobody placed begin.
    private func order(_ items: [WatchlistItem]) -> String {
        let rows = ListOrderRows(items)
        return rows.placed.map(\.id).joined() + "|" + rows.waiting.map(\.id).joined()
    }

    func testPlacedMoviesComeFirstAndTheRestOldestAddedFirst() {
        let items = list(["a": nil, "b": 90, "c": nil, "d": 7])

        XCTAssertEqual(order(items.reversed()), "db|ac")
        let custom = WatchlistArrangement(sort: .custom)
        XCTAssertEqual(custom.apply(to: items, today: "2026-06-20").map(\.id), ["d", "b", "a", "c"])
        XCTAssertEqual(custom.groups(of: items, today: "2026-06-20").leftTheaters, [])
    }

    func testWords() {
        XCTAssertEqual(WatchlistSort.allCases.first, .custom)
        XCTAssertEqual(WatchlistSort.custom.label(for: .personal), "Custom order")
        XCTAssertEqual(WatchlistSort.custom.label(for: .shared), "List order")
    }
}
