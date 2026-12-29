import XCTest
@testable import Moviecal

/// Which questions are asked, by the examples the website shares.
final class PlacingQuestionsTests: XCTestCase {
    private struct Examples: Decodable {
        struct Example: Decodable {
            let placed: String
            let answers: [PlacingQuestions.Answer]
            let asks: String
            let after: String?
            let roughly: Bool
        }

        struct Round: Decodable {
            let placed: Int
            let picked: Int
            let mostQuestions: Int
        }

        let examples: [Example]
        let rounds: [Round]
    }

    private func examples() throws -> Examples {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "PlacingQuestionsExamples", withExtension: "json"))
        return try JSONDecoder().decode(Examples.self, from: Data(contentsOf: url))
    }

    private func item(_ id: String) -> WatchlistItem {
        WatchlistItem(
            id: id, addedAt: "",
            movie: Movie(id: 1, tmdbId: 1, title: id, releaseDate: nil, posterPath: nil, overview: nil)
        )
    }

    func testTheSharedExamples() throws {
        for example in try examples().examples {
            var questions = PlacingQuestions(movie: item("new"), placed: example.placed.map { item(String($0)) })
            var asks = ""
            for answer in example.answers {
                XCTAssertNil(questions.change)
                asks += questions.other?.id ?? "?"
                questions.answer(answer)
            }
            XCTAssertEqual(asks, example.asks, "\(example)")
            XCTAssertNil(questions.other, "\(example)")
            XCTAssertEqual(
                questions.change, .place("new", after: example.after, roughly: example.roughly), "\(example)"
            )
        }
    }

    private func mostQuestions(_ questions: PlacingQuestions) -> Int {
        guard questions.other != nil else { return 0 }
        return 1 + [PlacingQuestions.Answer.movie, .other, .cantChoose].map { answer in
            var next = questions
            next.answer(answer)
            return mostQuestions(next)
        }.max()!
    }

    func testTheMostQuestionsInARound() throws {
        for round in try examples().rounds {
            let total = (0..<round.picked).reduce(0) { sum, done in
                let placed = (0..<(round.placed + done)).map { item("\($0)") }
                return sum + mostQuestions(PlacingQuestions(movie: item("new"), placed: placed))
            }
            XCTAssertEqual(total, round.mostQuestions, "\(round)")
        }
    }

    /// Each spot among up to seven placed movies can be reached, and is exact.
    func testClearAnswersArePreciseUpToSevenPlacedMovies() {
        for count in 0...7 {
            let placed = (0..<count).map { item("\($0)") }
            for wanted in 0...count {
                var questions = PlacingQuestions(movie: item("new"), placed: placed)
                while let other = questions.other { questions.answer(Int(other.id)! < wanted ? .other : .movie) }
                XCTAssertEqual(questions.change, .place("new", after: wanted == 0 ? nil : "\(wanted - 1)"))
            }
        }
    }

    func testGoingBackAsksTheSameQuestionAgain() {
        var questions = PlacingQuestions(movie: item("new"), placed: ["a", "new", "b", "c"].map(item))
        XCTAssertEqual(questions.other?.id, "b", "A movie is never compared with itself")
        questions.answer(.movie)
        questions.goBack()
        XCTAssertEqual(questions.other?.id, "b")
        questions.goBack()
        XCTAssertEqual(questions.answers, [])
    }
}

/// The steps of Help Me Order, in `ListOrderViewModelTests` because its server keeps
/// an order.
extension ListOrderViewModelTests {
    func waiting(_ ids: String) -> [Movie] { ids.map { Movie(id: String($0)) } }

    func opened(_ movies: [Movie], helping order: ListOrderKind? = nil) async throws
        -> (WatchlistDetailViewModel, HelpMeOrder) {
        let viewModel = await opened(movies)
        viewModel.startHelping(with: order)
        return (viewModel, try XCTUnwrap(viewModel.helper))
    }

    /// Picks these movies instead, one letter each, and waits for the first question.
    func start(_ helper: HelpMeOrder, with ids: String) async {
        helper.picked.forEach(helper.toggle)
        ids.forEach { helper.toggle(String($0)) }
        helper.start()
        await helper.task?.value
    }

    func answer(_ helper: HelpMeOrder, _ answers: PlacingQuestions.Answer...) async {
        for answer in answers {
            helper.answer(answer)
            await helper.task?.value
        }
    }

    /// The two movies on screen, such as "b?a".
    func asked(_ helper: HelpMeOrder) -> String {
        guard case .asking(let questions) = helper.step else { return "\(helper.step)" }
        return "\(questions.movie.id)?\(questions.other?.id ?? "")"
    }

    func testHelpPlacesEachMovieAsSoonAsItHasAPlace() async throws {
        let (viewModel, helper) = try await opened(waiting("abcd"))
        XCTAssertEqual(helper.step, .picking)
        helper.picked.forEach(helper.toggle)
        helper.start()
        XCTAssertEqual(helper.step, .picking, "Nothing is picked")

        await start(helper, with: "acd")
        XCTAssertEqual(requests, [#"PUT /items/a/place {"afterItemId":null}"#], "The first needs no question")
        XCTAssertEqual(asked(helper), "c?a")
        XCTAssertEqual(helper.number, 2)
        XCTAssertFalse(helper.canGoBack)

        await answer(helper, .movie)
        XCTAssertEqual(requests.last, #"PUT /items/c/place {"afterItemId":null}"#)
        XCTAssertEqual(asked(helper), "d?a")
        await answer(helper, .cantChoose)
        for part in ["PUT /items/d/place ", #""afterItemId":"a""#, #""roughly":true"#] {
            XCTAssertEqual(requests.last?.contains(part), true, part)
        }
        XCTAssertEqual(helper.step, .roundDone)

        await viewModel.finishHelping()?.value
        XCTAssertNil(viewModel.helper)
        XCTAssertEqual(viewModel.arrangement, WatchlistArrangement(sort: .custom))
        XCTAssertEqual(order(viewModel), "cad|b")
    }

    func testStoppingLosesOnlyTheMovieBeingAskedAbout() async throws {
        let (viewModel, helper) = try await opened(waiting("abcd"))
        await start(helper, with: "abcd")
        await answer(helper, .other, .movie)
        XCTAssertEqual(asked(helper), "c?a")

        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "ab|cd")
        XCTAssertEqual(requests.count, 2)

        viewModel.startHelping(with: .list)
        XCTAssertEqual(viewModel.helper?.rows.waiting.map(\.id), ["c", "d"])
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "ab|cd", "Cancelling changes nothing")
    }

    func testStoppingWhileAPlaceIsBeingSavedKeepsIt() async throws {
        let (viewModel, helper) = try await opened(arranged + waiting("e"))
        await start(helper, with: "de")
        await answer(helper, .movie)
        helper.answer(.movie)

        await viewModel.finishHelping()?.value

        XCTAssertEqual(order(viewModel), "dabc|e")
        XCTAssertEqual(viewModel.arrangement.sort, .custom)
    }

    func testStoppingBeforeTheFirstQuestionSavesNothing() async throws {
        let (viewModel, helper) = try await opened(waiting("ab"))
        helper.start()

        await viewModel.finishHelping()?.value

        XCTAssertEqual(requests, [])
        XCTAssertNotEqual(viewModel.arrangement.sort, .custom)
    }

    func testMovesAndHelpRightAfterStoppingWaitForTheLastPlace() async throws {
        let (viewModel, helper) = try await opened(arranged + waiting("e"))
        await start(helper, with: "d")
        await answer(helper, .movie)
        helper.answer(.movie)
        let rest = viewModel.finishHelping()
        viewModel.startArranging(.list)
        viewModel.changeOrder(.place("c", after: nil))
        await rest?.value

        XCTAssertTrue(viewModel.isArranging)
        XCTAssertEqual(order(viewModel), "cdab|e")
        XCTAssertEqual(requests.count, 2)

        viewModel.startHelping(with: .list)
        let second = try XCTUnwrap(viewModel.helper)
        await start(second, with: "e")
        await answer(second, .movie, .movie)
        second.answer(.movie)
        viewModel.finishHelping()
        viewModel.startHelping(with: .list)
        let third = try XCTUnwrap(viewModel.helper)
        await start(third, with: "e")
        XCTAssertEqual(third.step, .roundDone, "It has its place by now")
        XCTAssertEqual(requests.count, 3)
    }

    func testAtMostFiveArePicked() async throws {
        let (_, helper) = try await opened(waiting("abcdefg"))
        helper.picked.forEach(helper.toggle)
        "abcdef".forEach { helper.toggle(String($0)) }
        XCTAssertEqual(helper.picked, ["a", "b", "c", "d", "e"])
        helper.toggle("b")
        helper.toggle("g")
        XCTAssertEqual(helper.picked, ["a", "c", "d", "e", "g"])
    }

    func testGoingBackOneQuestionAlsoIntoTheMovieBefore() async throws {
        let (_, helper) = try await opened(arranged + waiting("e"))
        await start(helper, with: "de")
        await answer(helper, .other)
        XCTAssertEqual(asked(helper), "d?c")
        helper.goBack()
        XCTAssertEqual(asked(helper), "d?b")
        await answer(helper, .other, .other)
        XCTAssertEqual(requests, [#"PUT /items/d/place {"afterItemId":"c"}"#])
        XCTAssertEqual(asked(helper), "e?c")

        helper.goBack()
        XCTAssertEqual(asked(helper), "d?c")
        XCTAssertEqual(helper.number, 1)
        await answer(helper, .movie)
        XCTAssertEqual(requests.last, #"PUT /items/d/place {"afterItemId":"b"}"#)
        XCTAssertEqual(asked(helper), "e?d")
        XCTAssertEqual(helper.number, 2)
        XCTAssertEqual(movies.filter { $0.position != nil }.count, 4)
    }

    func testAFailedSaveCanBeTriedAgain() async throws {
        let (viewModel, helper) = try await opened(arranged)
        failures = [1: 0, 2: 500]
        await start(helper, with: "d")
        await answer(helper, .movie, .movie)
        guard case .notSaved = helper.step else { return XCTFail("\(helper.step)") }
        helper.tryAgain()
        await helper.task?.value
        guard case .notSaved = helper.step else { return XCTFail("\(helper.step)") }
        helper.tryAgain()
        await helper.task?.value

        XCTAssertEqual(helper.step, .roundDone)
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "dabc|")
    }

    func testAnOrderChangedMeanwhileStartsTheMovieOver() async throws {
        let (_, helper) = try await opened(arranged)
        await start(helper, with: "d")
        await answer(helper, .other)
        // Someone takes "c" out of the order.
        movies[2].position = nil
        failures = [1: 409]
        await answer(helper, .other)

        XCTAssertEqual(asked(helper), "d?b")
        XCTAssertNotNil(helper.notice)
        await answer(helper, .movie, .other)
        XCTAssertNil(helper.notice)
        XCTAssertEqual(requests.last, #"PUT /items/d/place {"afterItemId":"a"}"#)
    }

    func testMoviesGonePlacedOrWatchedMeanwhileArePassedOver() async throws {
        let (_, helper) = try await opened(arranged + waiting("efgh"))
        await start(helper, with: "defgh")
        // "d" is removed while it is asked about, and the next three change too.
        movies.removeAll { $0.id == "d" || $0.id == "e" }
        movies[movies.firstIndex { $0.id == "f" }!].watched = true
        movies[movies.firstIndex { $0.id == "g" }!].position = 4
        failures = [1: 404]
        await answer(helper, .movie, .movie)

        XCTAssertEqual(asked(helper), "h?c", "Four are placed by now")
        XCTAssertEqual(helper.number, 5)
        XCTAssertEqual(helper.placedIds, [])
    }

    func testHelpEndsWhenTheListOrTheRightToChangeItIsLost() async throws {
        let (_, reader) = try await opened(arranged)
        await start(reader, with: "d")
        canChange = false
        failures = [1: 403]
        await answer(reader, .movie, .movie)
        XCTAssertEqual(reader.step, .readOnly)

        canChange = true
        requests = []
        failures = [:]
        let (viewModel, helper) = try await opened(arranged)
        await start(helper, with: "d")
        let url = URL(string: "https://api.moviecal.test")!
        MockURLProtocol.requestHandler = { _ in
            (HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: nil)!, Data(#"{"error":"No."}"#.utf8))
        }
        await answer(helper, .movie, .movie)
        XCTAssertEqual(helper.step, .unavailable)
        await viewModel.finishHelping()?.value
        XCTAssertEqual(viewModel.state, .unavailable)
    }

    func testHelpOnASharedListAsksWhoItIsForAndChangesOnlyThatOrder() async throws {
        canChangeOwn = true
        let (viewModel, helper) = try await opened(arranged)
        XCTAssertEqual(helper.step, .whoFor)
        helper.choose(.own)
        XCTAssertEqual(helper.rows.waiting.count, 4, "Places in the list order don't count")

        await start(helper, with: "cd")
        await answer(helper, .movie)
        XCTAssertEqual(requests, [
            #"PUT /items/c/own-place {"afterItemId":null}"#, #"PUT /items/d/own-place {"afterItemId":null}"#,
        ])
        await viewModel.finishHelping()?.value
        XCTAssertEqual(viewModel.arrangement.sort, .own)
        XCTAssertEqual(order(viewModel, .own), "dc|ab")
        XCTAssertEqual(order(viewModel), "abc|d")
    }

    func testSomeoneWhoCannotChangeTheListOrderGetsHelpOnlyWithTheirOwn() async throws {
        canChange = false
        let reader = await opened(arranged)
        reader.startHelping()
        XCTAssertNil(reader.helper)

        canChangeOwn = true
        let (viewModel, helper) = try await opened(arranged)
        XCTAssertEqual(helper.step, .picking)
        XCTAssertEqual(helper.order, .own)
        await viewModel.finishHelping()?.value
        viewModel.startHelping(with: .list)
        XCTAssertNil(viewModel.helper)
    }

    func testHelpWaitsForMovesThatAreStillBeingSaved() async throws {
        let viewModel = await opened(arranged)
        viewModel.changeOrder(.place("c", after: nil))
        viewModel.startHelping(with: .list)
        let helper = try XCTUnwrap(viewModel.helper)
        await start(helper, with: "d")
        await answer(helper, .movie, .movie)

        XCTAssertEqual(requests, [#"PUT /items/c/place {"afterItemId":null}"#, #"PUT /items/d/place {"afterItemId":null}"#])
        await viewModel.finishHelping()?.value
        XCTAssertEqual(order(viewModel), "dcab|")
    }
}
