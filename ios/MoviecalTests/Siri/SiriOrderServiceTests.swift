import XCTest
@testable import Moviecal

/// Moving a movie with Siri, in a list's own order or the person's, with the API stubbed.
@MainActor
final class SiriOrderServiceTests: XCTestCase {
    private struct SaidNo: Error {}
    private typealias Film = (id: Int, title: String, place: Int?, own: Int?, watched: Bool)

    private var authClient: MockSupabaseAuthClient!
    private var watchlist: SiriWatchlistService!
    private var service: SiriOrderService!
    private var storeURL: URL!
    /// "METHOD path" after `/api/v1/watchlists`, with the body of a change.
    private var requests: [String] = []
    private var listReplies: [String: (Int, String)] = [:]
    private var changeReply = (204, "")

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        requests = []
        changeReply = (204, "")
        let folder = FileManager.default.temporaryDirectory
        storeURL = folder.appending(path: "\(UUID().uuidString).json")
        let apiClient = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient),
            session: MockURLProtocol.makeSession()
        )
        watchlist = SiriWatchlistService(
            apiClient: apiClient,
            authClient: authClient,
            recentMovies: RecentMovieStore(fileURL: storeURL),
            posters: MoviePosterStore(
                directory: folder.appending(path: UUID().uuidString),
                fetch: { _ in throw URLError(.notConnectedToInternet) }
            )
        )
        service = SiriOrderService(apiClient: apiClient, watchlist: watchlist)
        listReplies = [
            "": (200, #"{"watchlists":[\#(Self.list("f")),\#(Self.list("p"))],"page":{"limit":100,"nextCursor":null}}"#),
        ]
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path.replacingOccurrences(of: "/api/v1/watchlists", with: "")
            let isRead = request.httpMethod == "GET"
            let sent = isRead ? nil : request.httpBodyStreamData() ?? request.httpBody
            self.requests.append(
                "\(request.httpMethod!) \(path)" + (sent.map { " " + String(decoding: $0, as: UTF8.self) } ?? "")
            )
            let (status, body) = isRead ? self.listReplies[path] ?? (500, "{}") : self.changeReply
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: storeURL)
    }

    private var changes: [String] { requests.filter { !$0.hasPrefix("GET") } }

    /// "p" is the person's own list, and "f" the shared list Family.
    private static func list(_ id: String) -> String {
        let (kind, name) = id == "p" ? ("personal", "Personal") : ("shared", "Family")
        return #"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","ownerUserId":"u","role":"owner","canEdit":true}"#
    }

    private func film(_ id: Int, _ title: String, at place: Int? = nil, own: Int? = nil, watched: Bool = false) -> Film {
        (id, title, place, own, watched)
    }

    private func stub(_ films: Film..., on id: String = "p", canChange: Bool = true, onlyOwner: Bool = false) {
        let items = films.map { film in
            let place = film.place.map { #"{"position":\#($0)}"# } ?? "null"
            let own = film.own.map { #"{"position":\#($0)}"# } ?? "null"
            let watched = film.watched ? #""2026-12-02T00:00:00Z""# : "null"
            return #"{"id":"i\#(film.id)","addedAt":"2026-12-01T00:00:00Z","watchedAt":\#(watched),"listPlace":\#(place),"ownPlace":\#(own),"#
                + #""movie":{"id":\#(film.id),"tmdbId":\#(film.id),"title":"\#(film.title)","releaseDate":"1995-12-15","#
                + #""posterPath":null,"overview":null}}"#
        }
        let order = #"{"arranged":\#(films.contains { $0.place != nil }),"canChange":\#(canChange),"onlyOwnerCanChange":\#(onlyOwner)}"#
        let ownOrder = #"{"arranged":\#(films.contains { $0.own != nil }),"canChange":\#(id != "p")}"#
        listReplies["/\(id)"] = (
            200, #"{"watchlist":\#(Self.list(id)),"listOrder":\#(order),"ownOrder":\#(ownOrder),"#
                + #""items":[\#(items.joined(separator: ","))],"#
                + #""page":{"limit":100,"nextCursor":null}}"#
        )
    }

    private func assertThrows(
        _ expected: SiriError, file: StaticString = #filePath, line: UInt = #line, _ operation: () async throws -> Void
    ) async {
        do {
            try await operation()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? SiriError, expected, file: file, line: line)
        }
    }

    private func moveWithoutAsking(_ id: Int, to end: ListEnd, listID: String? = nil) async throws -> String {
        try await service.move(tmdbId: id, to: end, listID: listID) { XCTFail("Asked \($0)") }
    }

    // MARK: - Choosing the movie

    func testOnlyAnExactTitleOnTheListIsClear() async throws {
        stub(film(1, "Dune: Part Three"), film(2, "Heat"), film(3, "Halloween"), film(4, "Halloween"))

        let exact = try await service.listedMovies(titled: "dune part three")
        guard case .clear(let movie) = exact.match else { return XCTFail("Expected one clear movie") }
        XCTAssertEqual(movie.tmdbId, 1)
        XCTAssertEqual(exact.list.watchlist.id, "p")
        XCTAssertEqual(watchlist.movies(ids: [1]).map(\.title), ["Dune: Part Three"])

        for (title, ids) in [("Dune", [1]), ("Halloween", [3, 4])] {
            let match = try await service.listedMovies(titled: title).match
            guard case .unclear(let movies) = match else { return XCTFail("\(title) is asked about") }
            XCTAssertEqual(movies.map(\.tmdbId), ids)
        }
    }

    func testAMovieThatIsNotThereOrWatchedMovesNothing() async {
        stub(film(1, "Heat", at: 1), film(2, "Seen", at: 2, watched: true))
        stub(film(1, "Heat", at: 1), on: "f")

        await assertThrows(.notOnWatchlist) { _ = try await self.service.listedMovies(titled: "Alien") }
        await assertThrows(.notOnThatList) { _ = try await self.service.listedMovies(titled: "Alien", listID: "f") }
        await assertThrows(.notOnWatchlist) { _ = try await self.moveWithoutAsking(9, to: .top) }
        await assertThrows(.watchedNotMoved) { _ = try await self.service.listedMovies(titled: "Seen") }
        await assertThrows(.watchedNotMoved) { _ = try await self.moveWithoutAsking(2, to: .top) }
        XCTAssertEqual(changes, [])
    }

    func testSuggestionsLeaveOutWatchedMovies() async throws {
        stub(film(1, "Heat"), film(2, "Seen", watched: true))
        let movies = try await service.suggestedMovies()
        XCTAssertEqual(movies.map(\.tmdbId), [1])
    }

    // MARK: - Moving on the person's own list

    func testAnArrangedListOfTheirOwnChangesWithoutAsking() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), film(3, "Jaws"))

        let top = try await moveWithoutAsking(3, to: .top)
        let bottom = try await moveWithoutAsking(1, to: .bottom)

        XCTAssertEqual(top, "Jaws is now first on your MovieCal watchlist.")
        XCTAssertEqual(bottom, "Heat is now last in the order on your MovieCal watchlist.")
        XCTAssertEqual(changes, [
            #"PUT /p/items/i3/place {"afterItemId":null}"#, #"PUT /p/items/i1/place {"afterItemId":"i2"}"#,
        ])
    }

    func testAMovieAlreadyThereIsNotMovedOrAskedAbout() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), film(3, "Jaws"), on: "f")

        let top = try await moveWithoutAsking(1, to: .top, listID: "f")
        let bottom = try await moveWithoutAsking(2, to: .bottom, listID: "f")

        XCTAssertEqual(top, "Heat is already first on the list Family.")
        XCTAssertEqual(bottom, "Alien is already last in the order on the list Family.")
        XCTAssertEqual(changes, [])
    }

    /// A watched movie isn't on screen, so it never counts as the last one.
    func testTheBottomIsBelowTheLastPlacedMovieLeftToWatch() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), film(3, "Seen", at: 3, watched: true))
        _ = try await moveWithoutAsking(1, to: .bottom)
        XCTAssertEqual(changes, [#"PUT /p/items/i1/place {"afterItemId":"i2"}"#])
    }

    // MARK: - Asking first

    func testASharedListAsksAndANoChangesNothing() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f")
        do {
            _ = try await service.move(tmdbId: 2, to: .top, listID: "f") { question in
                XCTAssertEqual(question, "Family is shared. Move Alien (1995) to the top for everyone?")
                throw SaidNo()
            }
            XCTFail("Expected the no to end it")
        } catch {
            XCTAssertTrue(error is SaidNo)
        }
        XCTAssertEqual(changes, [])

        let answer = try await service.move(tmdbId: 2, to: .top, listID: "f") { _ in
            XCTAssertEqual(self.changes, [], "Nothing moves before the yes")
        }
        XCTAssertEqual(answer, "Alien is now first on the list Family.")
        XCTAssertEqual(changes, [#"PUT /f/items/i2/place {"afterItemId":null}"#])
    }

    func testAListNobodyArrangedAsksAndPlacesOnlyThatMovie() async throws {
        for (id, question) in [
            ("p", "You haven’t put your MovieCal watchlist in order yet. Start a custom order with Alien (1995)? "
                + "The other movies wait below it until they’re placed."),
            ("f", "Family is shared, and nobody has put it in order yet. Start an order for everyone with "
                + "Alien (1995)? The other movies wait below it until they’re placed."),
        ] {
            stub(film(1, "Heat"), film(2, "Alien"), on: id)
            requests = []
            var asked: [String] = []
            // With nothing above it, the bottom is also the top.
            let answer = try await service.move(tmdbId: 2, to: .bottom, listID: id) { asked.append($0) }

            XCTAssertEqual(asked, [question])
            XCTAssertTrue(answer.hasPrefix("Alien is now first on "), answer)
            XCTAssertEqual(changes, [#"PUT /\#(id)/items/i2/place {"afterItemId":null}"#])
        }
    }

    func testAMoveGoesByTheListAsItIsAfterTheYes() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), film(3, "Jaws"), on: "f")
        _ = try await service.move(tmdbId: 1, to: .bottom, listID: "f") { _ in
            self.stub(self.film(1, "Heat", at: 1), self.film(2, "Alien", at: 2), self.film(3, "Jaws", at: 3), on: "f")
        }
        XCTAssertEqual(changes, [#"PUT /f/items/i1/place {"afterItemId":"i3"}"#])

        requests = []
        await assertThrows(.orderChanged) {
            _ = try await self.service.move(tmdbId: 1, to: .bottom, listID: "f") { _ in
                self.stub(self.film(1, "Heat"), self.film(2, "Alien"), on: "f")
            }
        }
        XCTAssertEqual(changes, [], "Nobody said yes to starting a new order")
    }

    // MARK: - The person's own order of a shared list

    func testTheirOwnOrderChangesWithoutAskingAndLeavesTheListOrder() async throws {
        // The two orders disagree, so a mix-up would show.
        stub(film(1, "Heat", at: 1, own: 7), film(2, "Alien", at: 2, own: 4), film(3, "Jaws", at: 3), on: "f")
        func move(_ id: Int, to end: ListEnd) async throws -> String {
            try await service.move(tmdbId: id, to: end, in: .mine, listID: "f") { XCTFail("Asked \($0)") }
        }

        let top = try await move(3, to: .top)
        let bottom = try await move(2, to: .bottom)
        let already = try await move(1, to: .bottom)

        XCTAssertEqual(top, "Jaws is now first in your order on the list Family.")
        XCTAssertEqual(bottom, "Alien is now last in your order on the list Family.")
        XCTAssertEqual(already, "Heat is already last in your order on the list Family.")
        XCTAssertEqual(changes, [
            #"PUT /f/items/i3/own-place {"afterItemId":null}"#, #"PUT /f/items/i2/own-place {"afterItemId":"i1"}"#,
        ])
    }

    func testTheirFirstMoveStartsTheirOwnOrderWithoutAsking() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f")
        let answer = try await service.move(tmdbId: 2, to: .bottom, in: .mine, listID: "f") { XCTFail("Asked \($0)") }
        XCTAssertEqual(answer, "Alien is now first in your order on the list Family.")
        XCTAssertEqual(changes, [#"PUT /f/items/i2/own-place {"afterItemId":null}"#])
    }

    func testTheirOwnOrderDoesNotNeedARightToTheListOrder() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f", canChange: false)
        _ = try await service.listedMovies(titled: "Alien", in: .mine, listID: "f")
        _ = try await service.move(tmdbId: 2, to: .top, in: .mine, listID: "f") { XCTFail("Asked \($0)") }
        XCTAssertEqual(changes, [#"PUT /f/items/i2/own-place {"afterItemId":null}"#])
    }

    /// A move for everyone still asks when the person has an order of their own.
    func testWithoutMyOrderTheListOrderIsMeant() async throws {
        stub(film(1, "Heat", own: 1), film(2, "Alien", own: 2), on: "f")
        var asked: [String] = []
        _ = try await service.move(tmdbId: 2, to: .top, listID: "f") { asked.append($0) }
        XCTAssertEqual(asked.count, 1)
        XCTAssertTrue(asked[0].contains("nobody has put it in order yet"), asked[0])
        XCTAssertEqual(changes, [#"PUT /f/items/i2/place {"afterItemId":null}"#])
    }

    /// A list that isn't shared has one order, whatever it is called.
    func testMyOrderOnAListThatIsNotSharedIsItsOnlyOrder() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2))
        let answer = try await service.move(tmdbId: 2, to: .top, in: .mine) { XCTFail("Asked \($0)") }
        XCTAssertEqual(answer, "Alien is now first on your MovieCal watchlist.")

        stub(film(1, "Heat"), film(2, "Alien"))
        var asked = 0
        _ = try await service.move(tmdbId: 2, to: .top, in: .mine) { _ in asked += 1 }
        XCTAssertEqual(asked, 1, "Starting its order asks, as without my order")
        XCTAssertEqual(changes, Array(repeating: #"PUT /p/items/i2/place {"afterItemId":null}"#, count: 2))
    }

    func testARefusedMoveInTheirOwnOrderSaysWhoseOrderChanged() async {
        stub(film(1, "Heat", own: 1), film(2, "Alien", own: 2), on: "f")
        changeReply = (409, #"{"error":"secret detail"}"#)
        await assertThrows(.ownOrderChanged) {
            _ = try await self.service.move(tmdbId: 1, to: .bottom, in: .mine, listID: "f") { _ in }
        }
    }

    func testTheCardForTheirOwnOrderMovesOnlyThere() async throws {
        stub(film(1, "Halloween"), film(2, "Halloween"), on: "f")
        let found = try await service.listedMovies(titled: "Halloween", in: .mine, listID: "f")
        guard case .unclear(let matches) = found.match else { return XCTFail("Expected a question") }
        let (_, target) = await service.choices(from: matches, to: .top, in: .mine, on: found.list)
        XCTAssertEqual(target, .init(listID: "f", end: .top, whose: .mine, startsOrder: false))
        XCTAssertEqual(
            SiriOrderService.tapAction(to: .top, in: .mine, on: found.list),
            "move it to the top of your order on the list Family"
        )

        service.choose(tmdbId: 1, for: target)
        await service.moveChosen(tmdbId: 1, for: .init(listID: "f", end: .top, startsOrder: false))
        XCTAssertEqual(changes, [], "A card about the list order is another card")
        await service.moveChosen(tmdbId: 1, for: target)
        XCTAssertEqual(changes, [#"PUT /f/items/i1/own-place {"afterItemId":null}"#])
        XCTAssertEqual(service.choiceState(for: target).outcomes, [1: .done])
    }

    // MARK: - Refusals

    func testAnOrderTheyCannotChangeAsksNothing() async {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f", canChange: false)
        await assertThrows(.orderReadOnly) { _ = try await self.service.listedMovies(titled: "Heat", listID: "f") }
        await assertThrows(.orderReadOnly) { _ = try await self.moveWithoutAsking(2, to: .top, listID: "f") }
        XCTAssertEqual(changes, [])
    }

    func testOnceOnlyTheOwnerCanMoveMoviesSiriSaysSoAndTheirOwnOrderStillWorks() async throws {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f", canChange: false, onlyOwner: true)
        await assertThrows(.orderOwnerOnly) { _ = try await self.service.listedMovies(titled: "Heat", listID: "f") }
        await assertThrows(.orderOwnerOnly) { _ = try await self.moveWithoutAsking(2, to: .top, listID: "f") }
        XCTAssertEqual(changes, [])
        _ = try await service.move(tmdbId: 2, to: .top, in: .mine, listID: "f") { XCTFail("Asked \($0)") }
        XCTAssertEqual(changes.count, 1)

        // The owner chose it right after the yes.
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f")
        changeReply = (403, #"{"error":"No.","code":"only_owner_can_change"}"#)
        await assertThrows(.orderOwnerOnly) { _ = try await self.service.move(tmdbId: 2, to: .top, listID: "f") { _ in } }
    }

    func testServerRefusalsGetPlainAnswers() async {
        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2))
        for (status, expected) in [
            (403, SiriError.orderReadOnly), (404, .orderChanged), (409, .orderChanged), (500, .serverTrouble),
        ] {
            changeReply = (status, #"{"error":"secret detail"}"#)
            await assertThrows(expected) { _ = try await self.moveWithoutAsking(2, to: .top) }
        }

        stub(film(1, "Heat", at: 1), film(2, "Alien", at: 2), on: "f")
        changeReply = (404, "{}")
        await assertThrows(.listUnavailable) {
            _ = try await self.service.move(tmdbId: 2, to: .top, listID: "f") { _ in self.listReplies["/f"] = (404, "{}") }
        }
    }

    func testSignedOutAsksForNothing() async {
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut) { _ = try await self.service.listedMovies(titled: "Heat") }
        await assertThrows(.signedOut) { _ = try await self.moveWithoutAsking(1, to: .top) }
        XCTAssertEqual(requests, [])
    }

    // MARK: - The card of choices

    func testAMovieOnTheCardTakesTwoTaps() async throws {
        stub(film(1, "Halloween", at: 5), film(2, "Halloween", at: 6), film(3, "Heat", at: 1), on: "f")
        let found = try await service.listedMovies(titled: "Halloween", listID: "f")
        guard case .unclear(let matches) = found.match else { return XCTFail("Expected a question") }
        let (movies, target) = await service.choices(from: matches, to: .top, on: found.list)
        XCTAssertEqual(movies.map(\.id), [1, 2])
        XCTAssertEqual(target, .init(listID: "f", end: .top, startsOrder: false))
        XCTAssertEqual(
            SiriOrderService.tapAction(to: .top, on: found.list), "move it to the top of the list Family for everyone"
        )

        await service.moveChosen(tmdbId: 1, for: target)
        service.choose(tmdbId: 1, for: target)
        await service.moveChosen(tmdbId: 2, for: target)
        await service.moveChosen(tmdbId: 1, for: .init(listID: "p", end: .top, startsOrder: false))
        XCTAssertEqual(changes, [], "Only a second tap on the movie picked counts")
        XCTAssertEqual(service.choiceState(for: target).chosen, 1)

        await service.moveChosen(tmdbId: 1, for: target)
        XCTAssertEqual(changes, [#"PUT /f/items/i1/place {"afterItemId":null}"#])
        XCTAssertEqual(service.choiceState(for: target).outcomes, [1: .done])

        service.choose(tmdbId: 2, for: target)
        await service.moveChosen(tmdbId: 2, for: target)
        XCTAssertEqual(service.choiceState(for: target).outcomes, [2: .done], "The first one isn't at the top any more")
    }

    func testATapStartsAnOrderOnlyWhenTheCardSaidSo() async {
        stub(film(1, "Heat"))
        let moves = SiriOrderService.Target(listID: "p", end: .top, startsOrder: false)
        service.choose(tmdbId: 1, for: moves)
        await service.moveChosen(tmdbId: 1, for: moves)
        XCTAssertEqual(service.choiceState(for: moves).outcomes, [1: .failed(.orderChanged)])
        XCTAssertEqual(changes, [])

        let starts = SiriOrderService.Target(listID: "p", end: .top, startsOrder: true)
        service.choose(tmdbId: 1, for: starts)
        await service.moveChosen(tmdbId: 1, for: starts)
        XCTAssertEqual(service.choiceState(for: starts).outcomes, [1: .done])
        XCTAssertEqual(changes.count, 1)
    }

    // MARK: - A locked phone

    func testEveryActionNeedsAnUnlockedPhone() {
        XCTAssertEqual(MoveMovieInListIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        XCTAssertEqual(ChooseMovieToMoveIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        XCTAssertEqual(MoveChosenMovieIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        if #available(iOS 27.3, *) {
            XCTAssertEqual(MoveMovieByTitleIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        }
    }
}
