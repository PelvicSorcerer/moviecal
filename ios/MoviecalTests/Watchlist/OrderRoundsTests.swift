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

/// Rounds and checks against the server of `ListOrderViewModelTests`.
extension ListOrderViewModelTests {
    private var allPlaced: [Movie] { "abcd".enumerated().map { Movie(id: String($1), position: $0 + 1) } }

    private func check(_ helper: HelpMeOrder, swapping: Bool) async {
        helper.answerCheck(swapping: swapping)
        await helper.task?.value
    }

    /// The pair on screen, such as "ab".
    private func pair(_ helper: HelpMeOrder) -> String {
        guard case .checking(let pair) = helper.step else { return "\(helper.step)" }
        return pair.upper.id + pair.lower.id
    }

    func testARoundSuggestsMoviesWithoutAPlaceAndTheNextOneTheRest() async throws {
        let (_, helper) = try await opened(waiting("abcdefg"))
        XCTAssertEqual(helper.picked.count, 5)
        XCTAssertEqual(helper.choices.prefix(5).map(\.id), helper.picked)
        XCTAssertEqual(helper.choices.count, 7)
        let first = Set(helper.picked)

        helper.start()
        await helper.task?.value
        while case .asking = helper.step { await answer(helper, .movie) }
        XCTAssertEqual(helper.step, .roundDone)
        XCTAssertEqual(helper.roundIds, first)
        XCTAssertEqual(OrderProgress(helper).text, "5 of 7 placed")
        XCTAssertEqual(helper.nextRoundSize, 2)

        helper.startNextRound()
        XCTAssertEqual(helper.step, .picking)
        XCTAssertEqual(helper.roundIds, [])
        XCTAssertEqual(Set(helper.picked), Set("abcdefg".map(String.init)).subtracting(first))
    }

    func testStartingAgainSuggestsOtherMovies() async throws {
        let many = (10..<50).map { Movie(id: "m\($0)") }
        var starts: Set<Set<String>> = []
        for _ in 0..<5 {
            let (_, helper) = try await opened(many)
            XCTAssertEqual(helper.picked.count, 5)
            starts.insert(Set(helper.picked))
        }
        XCTAssertGreaterThan(starts.count, 1)
    }

    func testASkippedMovieHasNoPlaceAndIsNotSuggestedAgain() async throws {
        let (viewModel, helper) = try await opened(arranged + waiting("e"))
        await start(helper, with: "de")
        await answer(helper, .other)
        XCTAssertEqual(asked(helper), "d?c")
        helper.skip()
        await helper.task?.value
        XCTAssertEqual(asked(helper), "e?b")

        helper.goBack()
        XCTAssertEqual(asked(helper), "d?c", "Back where it was skipped")
        XCTAssertEqual(helper.skippedIds, [])
        helper.skip()
        await helper.task?.value
        await answer(helper, .movie, .movie)
        XCTAssertEqual(helper.step, .roundDone)
        XCTAssertNil(helper.nextRoundSize, "Only the skipped one is left")
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "eabc|d")

        viewModel.startHelping(with: .list)
        XCTAssertEqual(viewModel.helper?.step, .picking)
        XCTAssertEqual(viewModel.helper?.picked, [])
        XCTAssertEqual(viewModel.helper?.choices.map(\.id), ["d"])
    }

    func testAPlacedMovieThatWasGoneBackToCannotBeSkipped() async throws {
        let (_, helper) = try await opened(arranged + waiting("e"))
        await start(helper, with: "de")
        await answer(helper, .movie, .movie)
        XCTAssertTrue(helper.canSkip)
        helper.goBack()
        XCTAssertEqual(asked(helper), "d?a")
        XCTAssertFalse(helper.canSkip)
    }

    func testACheckChangesOnlyThePairsThatAreSwapped() async throws {
        let (viewModel, helper) = try await opened(allPlaced)
        XCTAssertTrue(helper.isCheck)
        XCTAssertEqual(helper.pairCount, 3)
        XCTAssertEqual(pair(helper), "ab")
        XCTAssertEqual(requests, [], "Opening it saves nothing")

        await check(helper, swapping: false)
        XCTAssertEqual(requests, [#"PUT /items/a/place {"afterItemId":null}"#, #"PUT /items/b/place {"afterItemId":"a"}"#])
        XCTAssertEqual(pair(helper), "cd")
        XCTAssertEqual(helper.pairNumber, 2)
        await check(helper, swapping: true)
        XCTAssertEqual(
            requests.suffix(2), [#"PUT /items/d/place {"afterItemId":"b"}"#, #"PUT /items/c/place {"afterItemId":"d"}"#]
        )
        XCTAssertEqual(pair(helper), "bd")
        await check(helper, swapping: false)

        XCTAssertEqual(helper.step, .roundDone)
        XCTAssertEqual(helper.roundIds, ["c", "d"])
        XCTAssertNil(helper.nextRoundSize, "Every pair was checked")
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "abdc|")
    }

    func testACheckStopsAfterFivePairsAndLeavesOutWatchedMovies() async throws {
        var movies = "abcdefghi".enumerated().map { Movie(id: String($1), position: $0 + 1) }
        movies[4].watched = true
        let (_, helper) = try await opened(movies)
        var asked = ""
        while case .checking = helper.step {
            asked += pair(helper)
            await check(helper, swapping: false)
        }
        XCTAssertEqual(asked.count, 10)
        XCTAssertFalse(asked.contains("e"))
        XCTAssertEqual(helper.step, .roundDone)
        XCTAssertEqual(helper.nextRoundSize, 2)
        XCTAssertEqual(self.movies.sorted { $0.position! < $1.position! }.map(\.id).joined(), "abcdefghi")
    }

    func testACloseCallIsCheckedFirstAndNoLongerOneAfterwards() async throws {
        var movies = allPlaced
        movies[3].roughly = true
        let (viewModel, helper) = try await opened(movies)
        XCTAssertEqual(pair(helper), "cd")
        await check(helper, swapping: false)
        XCTAssertFalse(self.movies[3].roughly)
        await viewModel.finishHelping()?.value

        viewModel.startHelping(with: .list)
        XCTAssertEqual(viewModel.helper.map(pair), "ab", "The others are older")
    }

    func testPlacingTheLastMovieOffersACheckWithoutStartingIt() async throws {
        let (_, helper) = try await opened(arranged)
        await start(helper, with: "d")
        await answer(helper, .movie, .movie)
        XCTAssertEqual(helper.step, .roundDone)
        XCTAssertFalse(helper.isCheck)
        XCTAssertEqual(helper.nextRoundSize, 3)
        helper.startNextRound()
        XCTAssertTrue(helper.isCheck)
        // "d" was just placed, so the pairs without it come first.
        XCTAssertEqual(pair(helper), "ab")
    }

    func testAnAnswerInACheckThatIsNotSavedCanBeTriedAgain() async throws {
        let (viewModel, helper) = try await opened(allPlaced)
        failures = [2: 500]
        await check(helper, swapping: true)
        guard case .checkNotSaved(_, let left) = helper.step else { return XCTFail("\(helper.step)") }
        XCTAssertEqual(left, [.place("a", after: "b")])
        helper.tryAgain()
        await helper.task?.value
        XCTAssertEqual(requests.last, #"PUT /items/a/place {"afterItemId":"b"}"#)
        XCTAssertEqual(helper.roundIds, ["a", "b"])
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "bacd|")
    }

    func testAnOrderChangedDuringACheckBringsAPairThatIsStillThere() async throws {
        let (_, helper) = try await opened(allPlaced)
        // Someone takes "a" out of the order.
        movies[0].position = nil
        failures = [1: 409]
        await check(helper, swapping: false)
        XCTAssertEqual(pair(helper), "bc")
        XCTAssertNotNil(helper.notice)
        XCTAssertEqual(helper.pairNumber, 1)
    }

    func testStoppingACheckKeepsTheAnswerBeingSaved() async throws {
        let (viewModel, helper) = try await opened(allPlaced)
        helper.answerCheck(swapping: true)
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "bacd|")
        XCTAssertEqual(requests.count, 2)
    }

    func testOnePlacedMovieHasNothingToCheck() async throws {
        let (_, helper) = try await opened([Movie(id: "a", position: 1)])
        XCTAssertEqual(helper.step, .picking)
        XCTAssertEqual(helper.picked, [])
        XCTAssertFalse(helper.detail.canHelp(with: .list))
    }
}
