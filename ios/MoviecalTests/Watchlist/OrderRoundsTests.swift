import XCTest
@testable import Moviecal

/// What a round suggests and a check asks, by the examples the website shares.
final class OrderRoundsTests: XCTestCase {
    private struct Examples: Decodable {
        struct Facts: Decodable {
            let releaseDate: String?
            let theaterStatus: TheaterStatus?
            let addedAt: String
        }

        struct Suggestion: Decodable {
            let shuffled: String
            let suggests: String
        }

        struct Check: Decodable {
            let placed: String
            let oldestFirst: String
            let roughly: String
            let answers: [String]
            let asks: [String]
            let order: String
        }

        let today: String
        let movies: [String: Facts]
        let suggestions: [Suggestion]
        let checks: [Check]
    }

    private func examples() throws -> Examples {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "OrderRoundsExamples", withExtension: "json"))
        return try JSONDecoder().decode(Examples.self, from: Data(contentsOf: url))
    }

    private func item(_ id: String, _ facts: Examples.Facts? = nil, place: ListPlace? = nil) -> WatchlistItem {
        WatchlistItem(
            id: id, addedAt: facts?.addedAt ?? "",
            movie: Movie(
                id: 1, tmdbId: 1, title: id, releaseDate: facts?.releaseDate, posterPath: nil, overview: nil,
                theaterStatus: facts?.theaterStatus
            ),
            listPlace: place
        )
    }

    func testTheSharedSuggestions() throws {
        let examples = try examples()
        for example in examples.suggestions {
            let shuffled = example.shuffled.map { item(String($0), examples.movies[String($0)]) }
            let suggested = OrderRound.suggestions(from: shuffled, today: examples.today)
            XCTAssertEqual(suggested.map(\.id).joined(), example.suggests, "\(example)")
        }
    }

    func testTheSharedChecks() throws {
        for example in try examples().checks {
            var items = example.placed.enumerated().map { index, letter in
                let age = example.oldestFirst.distance(
                    from: example.oldestFirst.startIndex, to: example.oldestFirst.firstIndex(of: letter)!
                )
                return item(String(letter), place: ListPlace(
                    position: index, placedAt: "2026-01-0\(age + 1)T00:00:00.000Z", roughly: example.roughly.contains(letter)
                ))
            }
            var asked: Set<Set<String>> = [], asks: [String] = [], saves = 0
            for answer in example.answers {
                let pair = try XCTUnwrap(OrderPair.next(in: ListOrderRows(items).placed, order: .list, except: asked))
                asks.append(pair.upper.id + pair.lower.id)
                asked.insert(pair.ids)
                for change in pair.changes(swapping: answer == "swap", in: items, order: .list) {
                    saves += 1
                    items = items.applying(change, at: String(format: "2026-02-01T00:00:00.%03dZ", saves))
                }
            }
            XCTAssertEqual(asks, example.asks, "\(example)")
            XCTAssertEqual(ListOrderRows(items).placed.map(\.id).joined(), example.order, "\(example)")
        }
    }

    /// Movies the person has hidden as watched keep their place among the others.
    func testAPairWithAHiddenMovieAroundItKeepsThatOneInPlace() {
        let items = "xaybz".enumerated().map { item(String($1), place: ListPlace(position: $0)) }
        let pair = OrderPair(upper: items[1], lower: items[3], number: 1)
        func order(swapping: Bool) -> String {
            let changed = pair.changes(swapping: swapping, in: items, order: .list).reduce(items) { $0.applying($1) }
            return ListOrderRows(changed).placed.map(\.id).joined()
        }
        XCTAssertEqual(order(swapping: false), "xaybz")
        XCTAssertEqual(order(swapping: true), "xbyaz")
    }

    func testOnlyTheMovedMovieGetsANewTime() {
        let items = "ab".enumerated().map { item(String($1), place: ListPlace(position: $0, placedAt: "old", roughly: true)) }
        let moved = items.applying(.place("b", after: nil), at: "new")
        XCTAssertEqual(moved.map(\.listPlace?.placedAt), ["old", "new"])
        XCTAssertEqual(moved.map(\.listPlace?.roughly), [true, false])
    }
}
