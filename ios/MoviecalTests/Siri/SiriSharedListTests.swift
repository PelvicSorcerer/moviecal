import XCTest
@testable import Moviecal

/// Adding and removing movies on shared lists with Siri, with the API stubbed.
@MainActor
final class SiriSharedListTests: XCTestCase {
    private struct SaidNo: Error {}

    private var authClient: MockSupabaseAuthClient!
    private var watchlist: SiriWatchlistService!
    private var lists: SiriListService!
    private var removal: SiriRemovalService!
    private var storeURL: URL!
    private var requests: [String] = []
    /// Replies by "METHOD /path" after `/api/v1/`.
    private var replies: [String: (Int, String)] = [:]

    private let mine = SiriSharedListTests.list("p", "Personal", kind: .personal)
    private let family = SiriSharedListTests.list("f", "Family")
    private let heat = MovieEntity(MovieSearchResult(
        tmdbId: 2, title: "Heat", releaseDate: "1995-12-15", posterPath: nil, overview: nil
    ))

    private static func list(
        _ id: String, _ name: String, kind: WatchlistSummary.Kind = .shared, canEdit: Bool = true
    ) -> WatchlistSummary {
        WatchlistSummary(id: id, kind: kind, name: name, ownerUserId: "u", role: .editor, canEdit: canEdit)
    }

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        requests = []
        replies = [:]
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
        lists = SiriListService(apiClient: apiClient, watchlist: watchlist)
        removal = SiriRemovalService(apiClient: apiClient, watchlist: watchlist)
        MockURLProtocol.requestHandler = { request in
            let key = "\(request.httpMethod!) \(request.url!.path.replacingOccurrences(of: "/api/v1/", with: ""))"
            self.requests.append(key)
            let (status, body) = self.replies[key] ?? (500, #"{"error":"No reply for \#(key)"}"#)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: storeURL)
    }

    private var changes: [String] { requests.filter { !$0.hasPrefix("GET") } }

    private func stub(_ all: [WatchlistSummary]) throws {
        let json = String(decoding: try JSONEncoder().encode(all), as: UTF8.self)
        replies["GET watchlists"] = (200, #"{"watchlists":\#(json),"page":{"limit":100,"nextCursor":null}}"#)
    }

    /// What is on the shared list "Family".
    private func stubFamily(_ movies: [(id: Int, title: String)]) throws {
        let list = String(decoding: try JSONEncoder().encode(family), as: UTF8.self)
        let items = movies.map {
            """
            {"id":"i\($0.id)","addedAt":"2026-12-01T00:00:00Z","movie":{"id":\($0.id),"tmdbId":\($0.id),
            "title":"\($0.title)","releaseDate":"1995-12-15","posterPath":null,"overview":null}}
            """
        }.joined(separator: ",")
        replies["GET watchlists/f"] = (
            200, #"{"watchlist":\#(list),"items":[\#(items)],"page":{"limit":100,"nextCursor":null}}"#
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

    // MARK: - Choosing the list

    func testNoListNamedIsThePersonalOne() async throws {
        for name in [nil, "", "  "] {
            let target = try await lists.target(named: name)
            XCTAssertEqual(target, .personal)
        }
        let chosen = try await lists.target(id: nil)
        XCTAssertNil(chosen)
        XCTAssertEqual(requests, [], "Nothing needs looking up")
    }

    func testAListIsFoundByWhatPeopleSay() async throws {
        try stub([family, mine, Self.list("m", "MovieCal Nights")])
        for name in ["Family", "our family list", "the family MovieCal list", "FAMILY watchlist"] {
            let target = try await lists.target(named: name)
            XCTAssertEqual(target, .shared(family), name)
        }
        for name in ["my watchlist", "my MovieCal watchlist", "MovieCal", "Personal", "my own list"] {
            let target = try await lists.target(named: name)
            XCTAssertEqual(target, .personal, name)
        }
    }

    func testAnUnknownNameNeverMeansThePersonalList() async throws {
        try stub([mine, family, Self.list("e", "🎄")])
        for name in ["Horror", "our list", "🎃", "my 🎃 list", "!!", "family horror"] {
            await assertThrows(.noSuchList) { _ = try await self.lists.target(named: name) }
        }
        let emoji = try await lists.target(named: "🎄")
        XCTAssertEqual(emoji, .shared(Self.list("e", "🎄")))
    }

    func testANameThatFitsTwoListsIsAskedAboutAndEitherAnswerIsClear() async throws {
        let nights = Self.list("a", "Family Nights"), trips = Self.list("b", "Family Trips")
        try stub([mine, nights, trips])

        let both = try await lists.target(named: "family")
        XCTAssertEqual(both, .unclear(["Family Nights", "Family Trips"]))
        let answer = try await lists.target(named: "Family Trips")
        XCTAssertEqual(answer, .shared(trips))

        // The same letters once emoji are dropped, so only the full name decides.
        let pumpkin = Self.list("c", "Horror 🎃"), ghost = Self.list("d", "Horror 👻")
        try stub([pumpkin, ghost])
        let horror = try await lists.target(named: "horror")
        XCTAssertEqual(horror, .unclear(["Horror 🎃", "Horror 👻"]))
        let picked = try await lists.target(named: "Horror 👻")
        XCTAssertEqual(picked, .shared(ghost))
    }

    func testListsWithTheSameNameChangeNothing() async throws {
        try stub([mine, family, Self.list("g", "Family")])
        await assertThrows(.listsShareName) { _ = try await self.lists.target(named: "Family") }
    }

    func testAListThePersonCannotChange() async throws {
        let locked = Self.list("r", "Family Archive", canEdit: false)
        try stub([locked, family, mine])

        let editable = try await lists.editableLists()
        XCTAssertEqual(editable.map(\.id), ["p", "f"], "Only lists they can change are offered")
        await assertThrows(.listReadOnly) { _ = try await self.lists.target(named: "Family Archive") }
        await assertThrows(.listReadOnly) { _ = try await self.lists.target(id: "r") }
    }

    func testAChosenListThatIsGone() async throws {
        try stub([mine, family])
        let chosen = try await lists.target(id: "f")
        XCTAssertEqual(chosen, family)
        let own = try await lists.target(id: "p")
        XCTAssertNil(own)
        await assertThrows(.listUnavailable) { _ = try await self.lists.target(id: "gone") }
    }

    func testSignedOutAsksForNothing() async {
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut) { _ = try await self.lists.target(named: "Family") }
        await assertThrows(.signedOut) { _ = try await self.lists.target(id: nil) }
        await assertThrows(.signedOut) { _ = try await self.watchlist.add(self.heat, toSharedList: self.family) {} }
        XCTAssertEqual(requests, [])
    }

    // MARK: - Adding

    func testAYesAddsTheMovieAndNamesTheList() async throws {
        try stubFamily([])
        replies["POST watchlists/f/items"] = (201, #"{"created":true}"#)

        let added = try await watchlist.add(heat, toSharedList: family) {
            XCTAssertEqual(self.changes, [], "Nothing is added before the yes")
        }

        XCTAssertTrue(added)
        XCTAssertEqual(changes, ["POST watchlists/f/items"])
        XCTAssertEqual(
            SiriWatchlistService.addQuestion(for: heat, to: family), "Add Heat (1995) to the shared list Family?"
        )
        XCTAssertEqual(
            SiriWatchlistService.addAnswer(for: "Heat", to: family, added: true), "Heat is on the list Family."
        )
        XCTAssertEqual(
            SiriWatchlistService.addAnswer(for: "Heat", to: nil, added: true), "Heat is on your MovieCal watchlist."
        )
    }

    func testAMovieAlreadyThereIsNotAskedAboutOrAddedAgain() async throws {
        try stubFamily([(2, "Heat")])
        let added = try await watchlist.add(heat, toSharedList: family) { XCTFail("There is nothing to confirm") }
        XCTAssertFalse(added)
        XCTAssertEqual(changes, [])

        // Someone else adds it while the question is up.
        try stubFamily([])
        replies["POST watchlists/f/items"] = (200, #"{"created":false}"#)
        let late = try await watchlist.add(heat, toSharedList: family) {}
        XCTAssertFalse(late)
        XCTAssertEqual(
            SiriWatchlistService.addAnswer(for: "Heat", to: family, added: false), "Heat is already on the list Family."
        )
    }

    func testANoOrLostAccessAddsNothing() async throws {
        try stubFamily([])
        do {
            _ = try await watchlist.add(heat, toSharedList: family) { throw SaidNo() }
            XCTFail("Expected the no to end it")
        } catch {
            XCTAssertTrue(error is SaidNo)
        }
        XCTAssertEqual(changes, [])

        replies["POST watchlists/f/items"] = (404, #"{"error":"Watchlist not found."}"#)
        await assertThrows(.listUnavailable) {
            _ = try await self.watchlist.add(self.heat, toSharedList: self.family) {}
        }
        XCTAssertEqual(changes, ["POST watchlists/f/items"], "It never falls back to the personal list")
    }

    func testATapAddsToTheListItsCardIsAbout() async {
        replies["POST watchlists/f/items"] = (201, #"{"created":true}"#)
        _ = await watchlist.choices(from: [], listed: [], listID: nil)

        await watchlist.addChoice(tmdbId: 2, listID: "f")

        XCTAssertEqual(changes, ["POST watchlists/f/items"])
        XCTAssertEqual(watchlist.outcomes(forListID: "f"), [2: .done])
        XCTAssertEqual(watchlist.outcomes(forListID: nil), [:], "Another list's card doesn't show it as added")
    }

    // MARK: - Removing

    func testRemovesFromTheSharedListOnly() async throws {
        try stubFamily([(2, "Heat"), (3, "Alien")])
        replies["DELETE watchlists/f/items/i2"] = (204, "")

        let match = try await removal.listedMovies(titled: "heat", listID: "f")
        guard case .clear(let movie) = match else { return XCTFail("Expected one clear movie") }
        XCTAssertEqual(movie.tmdbId, 2)
        let removed = try await removal.remove(tmdbId: 2, listID: "f") { XCTAssertEqual(self.changes, []) }

        XCTAssertTrue(removed)
        XCTAssertEqual(changes, ["DELETE watchlists/f/items/i2"])
        XCTAssertFalse(requests.contains("GET watchlist"), "The personal list isn't touched")
        XCTAssertEqual(
            SiriRemovalService.question(for: heat, on: family),
            "Remove Heat (1995) from the shared list Family? It goes away for everyone on it."
        )
        XCTAssertEqual(SiriRemovalService.answer(for: heat, on: family, removed: true), "Heat is off the list Family.")
    }

    func testANoRemovesNothing() async throws {
        try stubFamily([(2, "Heat")])
        do {
            _ = try await removal.remove(tmdbId: 2, listID: "f") { throw SaidNo() }
            XCTFail("Expected the no to end it")
        } catch {
            XCTAssertTrue(error is SaidNo)
        }
        XCTAssertEqual(changes, [])
        await assertThrows(.notOnThatList) { _ = try await self.removal.listedMovies(titled: "Jaws", listID: "f") }
    }

    func testAMissingMovieAndALostListAreToldApart() async throws {
        try stubFamily([(2, "Heat")])
        replies["DELETE watchlists/f/items/i2"] = (404, "{}")
        let removed = try await removal.remove(tmdbId: 2, listID: "f") {}
        XCTAssertFalse(removed, "Someone else took it off first")

        await assertThrows(.listUnavailable) {
            _ = try await self.removal.remove(tmdbId: 2, listID: "f") {
                self.replies["GET watchlists/f"] = (404, "{}")
            }
        }
        await assertThrows(.listUnavailable) { _ = try await self.removal.listedMovies(titled: "Heat", listID: "f") }
    }

    func testTwoTapsRemoveOnlyFromTheListTheCardIsAbout() async throws {
        try stubFamily([(2, "Heat")])
        replies["DELETE watchlists/f/items/i2"] = (204, "")
        removal.choose(tmdbId: 2, listID: "f")

        await removal.removeChosen(tmdbId: 2)
        XCTAssertEqual(changes, [], "The first tap was on another list's card")
        XCTAssertNil(removal.choiceState(listID: nil).chosen)
        XCTAssertEqual(removal.choiceState(listID: "f").chosen, 2)

        await removal.removeChosen(tmdbId: 2, listID: "f")
        XCTAssertEqual(changes, ["DELETE watchlists/f/items/i2"])
        XCTAssertEqual(removal.choiceState(listID: "f").outcomes, [2: .done])
    }
}
