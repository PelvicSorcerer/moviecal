import XCTest
@testable import Moviecal

/// Placing a movie right after adding it, against the server of `ListOrderViewModelTests`,
/// which keeps an order. The last of its movies is the one being added.
extension ListOrderViewModelTests {
    private var list: WatchlistSummary {
        WatchlistSummary(id: "s1", kind: .shared, name: "Movie Night", ownerUserId: "u2", role: .editor, canEdit: true)
    }

    private var addRequest: String { #"POST /items {"tmdbId":603}"# }

    /// Adds the last movie and waits until it's known whether it can be placed.
    private func added(to movies: [Movie]) async -> SearchViewModel {
        self.movies = movies
        let viewModel = SearchViewModel(
            apiClient: FakeImportServer.makeClient(), siriDonations: RecordingSiriAddDonations()
        )
        let message = await viewModel.setOnList(603, list, onList: true)
        XCTAssertEqual(message, "Added to Movie Night.")
        await viewModel.placingTask?.value
        return viewModel
    }

    private func answer(_ viewModel: SearchViewModel, _ answers: PlacingQuestions.Answer...) async {
        await viewModel.placing?.task?.value
        for answer in answers {
            viewModel.placing?.answer(answer)
            await viewModel.placing?.task?.value
        }
    }

    private func places(_ position: KeyPath<Movie, Int?>) -> String {
        movies.filter { $0[keyPath: position] != nil }
            .sorted { $0[keyPath: position]! < $1[keyPath: position]! }.map(\.id).joined()
    }

    // MARK: - The offer

    func testAMovieIsSavedBeforeItIsOfferedAPlace() async {
        let viewModel = await added(to: arranged)

        XCTAssertEqual(requests, [addRequest])
        XCTAssertEqual(viewModel.offer?.item.id, "d")
        XCTAssertEqual(viewModel.offer?.order, .list)
        XCTAssertEqual(viewModel.offer?.title, "Added “d”")
        XCTAssertNil(viewModel.placing, "Nothing is asked before Place It")

        viewModel.leaveLast()
        XCTAssertNil(viewModel.offer)
        XCTAssertEqual(requests, [addRequest], "Leaving it last changes nothing")
    }

    func testNoOfferWithoutAnOrderToPlaceItIn() async {
        let unordered = await added(to: [Movie(id: "a"), Movie(id: "b"), Movie(id: "c")])
        XCTAssertNil(unordered.offer, "Nobody ordered the list")

        let onePlaced = await added(to: [Movie(id: "a", position: 1), Movie(id: "b"), Movie(id: "c")])
        XCTAssertNil(onePlaced.offer, "Only one movie is placed")

        let oneLeft = await added(
            to: [Movie(id: "a", position: 1), Movie(id: "b", position: 2, watched: true), Movie(id: "c")]
        )
        XCTAssertNil(oneLeft.offer, "A watched movie isn't used in a question")

        let alreadyPlaced = await added(to: [Movie(id: "a", position: 1), Movie(id: "b", position: 2), Movie(id: "c", position: 3)])
        XCTAssertNil(alreadyPlaced.offer)

        canChange = false
        canChangeOwn = true
        let readOnly = await added(to: arranged)
        XCTAssertNil(readOnly.offer, "They can't change this order and have none of their own")
    }

    func testTheOfferGoesToTheOrderTheListOpensOnElseToTheirOwn() async {
        canChangeOwn = true
        let both = [
            Movie(id: "a", position: 1, ownPosition: 2), Movie(id: "b", position: 2, ownPosition: 1), Movie(id: "c")
        ]
        let listOrder = await added(to: both)
        XCTAssertEqual(listOrder.offer?.order, .list)
        XCTAssertEqual(
            listOrder.offer?.explanation,
            "It’s last for now. You can place it in the list order, the same for everyone."
        )

        canChange = false
        let own = await added(to: both)
        XCTAssertEqual(own.offer?.order, .own)
        XCTAssertEqual(
            own.offer?.explanation, "It’s last for now. You can place it in My order, which only you see."
        )

        canChange = true
        let onlyOwn = await added(
            to: [Movie(id: "a", ownPosition: 1), Movie(id: "b", ownPosition: 2), Movie(id: "c")]
        )
        XCTAssertEqual(onlyOwn.offer?.order, .own)
    }

    func testAddingToSeveralListsOrTakingItOffAgainBringsNoOffer() async {
        let viewModel = await added(to: arranged)
        XCTAssertNotNil(viewModel.offer)

        let other = WatchlistSummary(id: "s2", kind: .shared, name: "B", ownerUserId: "u2", role: .editor, canEdit: true)
        // This server puts every list's movies in one place, so only the path differs.
        let answer = MockURLProtocol.requestHandler!
        MockURLProtocol.requestHandler = { request in
            var request = request
            request.url = URL(string: request.url!.absoluteString.replacingOccurrences(of: "/s2", with: "/s1"))
            return try answer(request)
        }
        await viewModel.setOnList(603, other, onList: true)
        await viewModel.placingTask?.value
        XCTAssertNil(viewModel.offer)

        let removed = await added(to: arranged)
        await removed.setOnList(603, list, onList: false)
        XCTAssertNil(removed.offer)

        await removed.setOnList(603, list, onList: true)
        await removed.placingTask?.value
        XCTAssertNotNil(removed.offer, "Added again")
    }

    // MARK: - The questions

    func testPlacingChangesOnlyTheOrderInTheOffer() async {
        canChangeOwn = true
        let both = [
            Movie(id: "a", position: 1, ownPosition: 3), Movie(id: "b", position: 2, ownPosition: 2),
            Movie(id: "c", position: 3, ownPosition: 1), Movie(id: "d")
        ]
        let viewModel = await added(to: both)
        viewModel.startPlacing()
        await answer(viewModel, .movie, .other)

        XCTAssertEqual(viewModel.placing?.step, .finished)
        XCTAssertEqual(places(\.position), "adbc")
        XCTAssertEqual(places(\.ownPosition), "cba")
        XCTAssertEqual(requests, [addRequest, #"PUT /items/d/place {"afterItemId":"a"}"#])

        viewModel.finishPlacing()
        await viewModel.placingTask?.value
        XCTAssertNil(viewModel.offer)
        XCTAssertEqual(viewModel.placedText, "“d” is now after “a”.")

        canChange = false
        let own = await added(to: both)
        own.startPlacing()
        await answer(own, .movie, .movie)
        XCTAssertEqual(places(\.position), "abc")
        XCTAssertEqual(places(\.ownPosition), "dcba")
    }

    func testAPlaceRefusedBecauseOnlyTheOwnerCanOrderSaysSo() async {
        let viewModel = await added(to: arranged)
        viewModel.startPlacing()
        await answer(viewModel, .movie)
        canChange = false
        onlyOwnerCanChange = true
        failures = [2: 403]
        refusalCode = "only_owner_can_change"
        await answer(viewModel, .movie)

        XCTAssertEqual(viewModel.placing?.step, .readOnly)
        XCTAssertEqual(
            viewModel.placing?.readOnlyExplanation,
            "\(ListOrderText.keptByOwner) The movie is on the list, and last for now."
        )
        viewModel.finishPlacing()
        await viewModel.placingTask?.value
        XCTAssertNil(viewModel.offer)
        XCTAssertNil(viewModel.placedText)
        XCTAssertEqual(places(\.position), "abc")
    }

    func testAtMostThreeQuestionsThenARoughPlace() async {
        let placed = (0..<30).map { Movie(id: "m\($0)", position: $0) }
        let viewModel = await added(to: placed + [Movie(id: "new")])
        viewModel.startPlacing()
        await answer(viewModel, .other, .other, .other)

        XCTAssertEqual(viewModel.placing?.step, .finished)
        XCTAssertEqual(requests.count, 2)
        XCTAssertTrue(requests[1].contains(#""roughly":true"#), requests[1])
    }

    func testCloseEnoughStopsEarlyAndCancelLeavesItLast() async {
        let close = await added(to: arranged)
        close.startPlacing()
        await answer(close, .other, .closeEnough)
        XCTAssertEqual(places(\.position), "abdc")

        requests = []
        let cancelled = await added(to: arranged)
        cancelled.startPlacing()
        await answer(cancelled, .movie)
        cancelled.finishPlacing()
        await cancelled.placingTask?.value
        XCTAssertNil(cancelled.offer)
        XCTAssertNil(cancelled.placedText)
        XCTAssertEqual(requests, [addRequest])
        XCTAssertEqual(places(\.position), "abc")
    }

    func testAFailedQuickPlaceCanBeTriedAgain() async {
        failures = [2: 0]
        let viewModel = await added(to: arranged)
        viewModel.startPlacing()
        await answer(viewModel, .cantChoose)
        guard case .notSaved = viewModel.placing?.step else { return XCTFail("It should say it isn't saved") }
        XCTAssertEqual(places(\.position), "abc")

        viewModel.placing?.tryAgain()
        await viewModel.placing?.task?.value
        XCTAssertEqual(places(\.position), "abdc")
    }

    func testTheNumberOfQuestionsItCanTake() {
        func item(_ id: Int) -> WatchlistItem {
            WatchlistItem(
                id: "\(id)", addedAt: "",
                movie: .init(id: id, tmdbId: id, title: "", releaseDate: nil, posterPath: nil, overview: nil)
            )
        }
        for (placed, most) in [2: 2, 3: 2, 4: 3, 7: 3, 8: 3, 30: 3] {
            let questions = PlacingQuestions(movie: item(-1), placed: (0..<placed).map(item))
            XCTAssertEqual(questions.mostQuestions, most, "\(placed) placed")
        }
    }
}
