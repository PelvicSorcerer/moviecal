import XCTest
@testable import Moviecal

/// The rules of a list's own order, apart from any request.
final class ListOrderTests: XCTestCase {
    /// `position` nil means not placed. Later ones were added later.
    private func list(_ positions: KeyValuePairs<String, Int?>, watched: Set<String> = []) -> [WatchlistItem] {
        positions.enumerated().map { index, entry in
            WatchlistItem(
                id: entry.key, addedAt: "2026-06-1\(index)T05:00:00.000Z",
                movie: Movie(id: 1, tmdbId: 1, title: entry.key.uppercased(), releaseDate: nil, posterPath: nil, overview: nil),
                watchedAt: watched.contains(entry.key) ? "2026-06-20T00:00:00.000Z" : nil,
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

    func testEachChange() {
        let items = list(["a": 1, "b": 2, "c": 3, "d": nil, "e": nil])

        XCTAssertEqual(order(items.applying(.place("c", after: nil))), "cab|de")
        XCTAssertEqual(order(items.applying(.place("a", after: "c"))), "bca|de")
        XCTAssertEqual(order(items.applying(.place("e", after: "a"))), "aebc|d")
        XCTAssertEqual(order(items.applying(.unplace("b"))), "ac|bde")
        XCTAssertEqual(order(items.applying(.placeLast(["e", "a", "gone", "e", "d"]))), "abced|")
        XCTAssertEqual(order(items.applying(.clear)), "|abcde")
        // The server refuses these two.
        XCTAssertEqual(order(items.applying(.place("a", after: "d"))), "abc|de")
        XCTAssertEqual(order(items.applying(.place("gone", after: "a"))), "abc|de")
    }

    func testDraggingARow() {
        let items = list(["a": 1, "b": 2, "c": 3, "d": nil, "e": nil])
        let rows = ListOrderRows(items)
        // Rows: a b c, the title at 3, d e.
        XCTAssertEqual(rows.changes(movingRow: 2, to: 0), [.place("c", after: nil)])
        XCTAssertEqual(rows.changes(movingRow: 0, to: 2), [.place("a", after: "b")])
        XCTAssertEqual(rows.changes(movingRow: 0, to: 3), [.place("a", after: "c")])
        XCTAssertEqual(rows.changes(movingRow: 5, to: 1), [.place("e", after: "a")])
        XCTAssertEqual(rows.changes(movingRow: 4, to: 3), [.place("d", after: "c")])
        XCTAssertEqual(rows.changes(movingRow: 1, to: 4), [.unplace("b")])
        for (source, destination) in [(1, 1), (1, 2), (3, 3), (3, 4), (4, 6), (5, 4)] {
            XCTAssertEqual(rows.changes(movingRow: source, to: destination), [], "\(source) to \(destination)")
        }
        // The title places the movies it passes on the way down, and never takes any out.
        XCTAssertEqual(rows.changes(movingRow: 3, to: 5), [.placeLast(["d"])])
        XCTAssertEqual(rows.changes(movingRow: 3, to: 6), [.placeLast(["d", "e"])])
        for destination in 0...2 {
            XCTAssertEqual(rows.changes(movingRow: 3, to: destination), [], "title to \(destination)")
        }

        let unplaced = ListOrderRows(list(["a": nil, "b": nil]))
        XCTAssertEqual(unplaced.changes(movingRow: 2, to: 0), [.place("b", after: nil)])
    }

    func testMenuMoves() {
        let items = list(["a": 1, "b": 2, "c": 3, "d": nil])
        let rows = ListOrderRows(items)

        XCTAssertEqual(rows.moves(for: items[0]), [.bottom, .notPlaced])
        XCTAssertEqual(rows.moves(for: items[1]), [.top, .bottom, .notPlaced])
        XCTAssertEqual(rows.moves(for: items[2]), [.top, .notPlaced])
        XCTAssertEqual(rows.moves(for: items[3]), [.top, .bottom])
        XCTAssertEqual(rows.change(.top, items[3]), .place("d", after: nil))
        XCTAssertEqual(rows.change(.bottom, items[0]), .place("a", after: "c"))
        XCTAssertEqual(rows.change(.notPlaced, items[1]), .unplace("b"))
    }

    func testAMoveGoesNextToAMovieOnScreenAndHiddenOnesKeepTheirPlace() {
        let items = list(["a": 1, "w": 2, "b": 3, "c": 4], watched: ["w"])
        let rows = ListOrderRows(items.shown(.toWatch))

        XCTAssertEqual(rows.placed.map(\.id), ["a", "b", "c"])
        XCTAssertEqual(rows.changes(movingRow: 2, to: 1), [.place("c", after: "a")])
        XCTAssertEqual(order(items.applying(.place("c", after: "a"))), "acwb|")
    }

    func testVoiceOverSaysWhereAMovieWent() {
        let rows = ListOrderRows(list(["a": 1, "b": 2, "c": 3, "d": nil]))

        XCTAssertEqual(rows.announcement(for: .place("c", after: nil)), "Moved C to the top")
        XCTAssertEqual(rows.announcement(for: .place("c", after: "a")), "Moved C below A")
        XCTAssertEqual(rows.announcement(for: .place("d", after: "c")), "Moved D to the bottom, below C")
        XCTAssertEqual(rows.announcement(for: .unplace("a")), "Moved A to Not placed yet")
        XCTAssertEqual(rows.announcement(for: .placeLast(["d"])), "Placed 1 movie")
        XCTAssertEqual(rows.announcement(for: .placeLast(["d", "e"])), "Placed 2 movies")
    }

    func testWords() {
        XCTAssertEqual(WatchlistSort.allCases.first, .custom)
        XCTAssertEqual(WatchlistSort.custom.label(for: .personal), "Custom order")
        XCTAssertEqual(WatchlistSort.custom.label(for: .shared), "List order")
        XCTAssertEqual(ListOrderText.clearQuestion(.personal), "Clear Custom Order?")
        XCTAssertTrue(ListOrderText.clearConsequences(.shared).contains("for everyone"))
        XCTAssertFalse(ListOrderText.clearConsequences(.personal).contains("everyone"))
    }
}
