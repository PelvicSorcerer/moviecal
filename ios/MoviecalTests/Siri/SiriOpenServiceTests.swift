import XCTest
@testable import Moviecal

/// Opening a movie's page through Siri, with the API stubbed.
@MainActor
final class SiriOpenServiceTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var watchlist: SiriWatchlistService!
    private var navigator: AppNavigator!
    private var lists: SiriListService!
    private var opener: SiriOpenService!
    private var storeURL: URL!
    private var requests: [String] = []
    /// Replies by path after `/api/v1/`.
    private var replies: [String: (Int, String)] = [:]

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
        navigator = AppNavigator()
        opener = SiriOpenService(
            watchlist: watchlist,
            lists: lists,
            navigator: navigator
        )
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path.replacingOccurrences(of: "/api/v1/", with: "")
            self.requests.append(path)
            let (status, body) = self.replies[path] ?? (500, #"{"error":"No reply for \#(path)"}"#)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: storeURL)
    }

    private typealias Film = (id: Int, title: String, date: String)

    private func facts(_ film: Film) -> String {
        #""tmdbId":\#(film.id),"title":"\#(film.title)","releaseDate":"\#(film.date)","posterPath":null,"overview":null"#
    }

    private func stub(listed: [Film], found: [Film]) {
        let list = #"{"id":"p","kind":"personal","name":"Personal","ownerUserId":"u","role":"owner","canEdit":true}"#
        let page = #""page":{"limit":100,"nextCursor":null}"#
        let items = listed.map {
            #"{"id":"i\#($0.id)","addedAt":"2026-12-01T00:00:00Z","watchedAt":null,"movie":{"id":\#($0.id),\#(facts($0))}}"#
        }
        replies["watchlists"] = (200, #"{"watchlists":[\#(list)],\#(page)}"#)
        replies["watchlists/p"] = (200, #"{"watchlist":\#(list),"items":[\#(items.joined(separator: ","))],\#(page)}"#)
        let results = found.map { "{\(facts($0))}" }
        replies["movies/search"] = (200, #"{"results":[\#(results.joined(separator: ","))]}"#)
    }

    private func assertMatch(
        _ title: String, year: Int? = nil, clear: Bool, _ ids: [Int],
        file: StaticString = #filePath, line: UInt = #line
    ) async throws {
        let match: (Bool, [Int]) = switch try await opener.movies(titled: title, year: year) {
        case .clear(let movie): (true, [movie.tmdbId])
        case .unclear(let movies): (false, movies.map(\.tmdbId))
        }
        XCTAssertEqual(match.0, clear, "clear", file: file, line: line)
        XCTAssertEqual(match.1, ids, file: file, line: line)
    }

    private func assertThrows(
        _ expected: SiriError, _ title: String, file: StaticString = #filePath, line: UInt = #line
    ) async {
        do {
            _ = try await opener.movies(titled: title)
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? SiriError, expected, file: file, line: line)
        }
    }

    // MARK: - Choosing the movie

    func testAMovieOnTheListsWinsWithoutASearch() async throws {
        stub(listed: [(1, "Dune", "2021-09-15")], found: [(2, "Dune", "1984-12-14")])

        try await assertMatch("dune", clear: true, [1])
        XCTAssertEqual(requests, ["watchlists", "watchlists/p"])
    }

    func testTwoListedMoviesWithTheTitleLeadToAChoiceAndTheYearPicksOne() async throws {
        stub(listed: [(1, "Dune", "2021-09-15"), (2, "Dune", "1984-12-14"), (3, "Dune: Part Two", "2024-02-27")], found: [])

        try await assertMatch("Dune", clear: false, [1, 2])
        try await assertMatch("Dune", year: 1984, clear: true, [2])
    }

    func testAMovieOnNoListIsFoundInSearch() async throws {
        stub(listed: [(1, "Heat", "1995-12-15")], found: [(4, "Alien", "1979-05-25"), (5, "Aliens", "1986-07-18")])

        try await assertMatch("Alien", clear: true, [4])
    }

    func testAYearTheListedMovieLacksIsFoundInSearch() async throws {
        stub(listed: [(1, "Dune", "2021-09-15")], found: [(1, "Dune", "2021-09-15"), (2, "Dune", "1984-12-14")])

        try await assertMatch("Dune", year: 1984, clear: true, [2])
    }

    func testSeveralMatchesPutTheTitleFirstThenTheLists() async throws {
        stub(
            listed: [(3, "Dune: Part Three", "2026-12-18")],
            found: [(3, "Dune: Part Three", "2026-12-18"), (6, "Dune Drifter", "2020-12-01"),
                    (1, "Dune", "2021-09-15"), (2, "Dune", "1984-12-14")]
        )

        // Only those with exactly this title could be meant, but the listed one is worth offering.
        try await assertMatch("Dune", clear: false, [1, 2, 3, 6])
        let choices = await opener.choices(from: watchlist.movies(ids: [1, 2, 3, 6]), limit: 3)
        XCTAssertEqual(choices.map(\.id), [1, 2, 3])
    }

    func testASimilarListedMovieIsOfferedWhenSearchFindsNothing() async throws {
        stub(listed: [(3, "Dune: Part Three", "2026-12-18")], found: [])

        try await assertMatch("Dune", clear: false, [3])
    }

    func testAnUnknownTitleSaysSo() async {
        stub(listed: [(1, "Heat", "1995-12-15")], found: [])
        await assertThrows(.noMatch, "Zzyzx Quarterly")
        await assertThrows(.noMatch, "  ")
    }

    func testServerAndConnectionTrouble() async {
        await assertThrows(.serverTrouble, "Dune")
        stub(listed: [], found: [])
        replies["movies/search"] = (500, #"{"error":"No."}"#)
        await assertThrows(.serverTrouble, "Dune")
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await assertThrows(.offline, "Dune")
    }

    func testSuggestsListedMoviesAndCanOpenThem() async throws {
        stub(listed: [(1, "Dune", "2021-09-15"), (2, "Heat", "1995-12-15"), (3, "Alien", "1979-05-25")], found: [])

        let suggested = try await lists.suggestedMovies(limit: 2)
        XCTAssertEqual(suggested.map(\.tmdbId), [1, 2])
        opener.open(tmdbId: 2)
        XCTAssertEqual(navigator.searchPath.map(\.movie.title), ["Heat"])
    }

    // MARK: - Opening the page

    func testOpensAFoundMoviesPage() async throws {
        stub(listed: [], found: [(4, "Alien", "1979-05-25")])
        try await assertMatch("Alien", clear: true, [4])
        navigator.tab = .watchlist
        navigator.isShowingSettings = true

        opener.open(tmdbId: 4)

        XCTAssertEqual(navigator.tab, .search)
        XCTAssertEqual(navigator.searchPath.map(\.movie.title), ["Alien"])
        XCTAssertNil(navigator.searchPath.first?.placements, "The page loads its lists itself")
        XCTAssertFalse(navigator.isShowingSettings, "Settings would cover the page")
    }

    func testSettingsStaysOpenWhileTheAccountIsBeingDeleted() {
        var isDeleting = true
        navigator.keepsSettingsOpen = { isDeleting }
        navigator.isShowingSettings = true

        navigator.search(for: "Dune")
        XCTAssertTrue(navigator.isShowingSettings)
        XCTAssertEqual(navigator.searchTerm, "Dune")

        isDeleting = false
        navigator.search(for: "Heat")
        XCTAssertFalse(navigator.isShowingSettings)
    }

    func testSigningOutClosesSettingsEvenAfterADeletion() {
        navigator.keepsSettingsOpen = { true }
        navigator.isShowingSettings = true
        navigator.reset()
        XCTAssertFalse(navigator.isShowingSettings)
    }

    func testSignedOutFindsAndOpensNothing() async {
        stub(listed: [], found: [(4, "Alien", "1979-05-25")])
        _ = try? await opener.movies(titled: "Alien")
        requests = []
        authClient.emit(.signedOut, session: nil)

        XCTAssertFalse(opener.isSignedIn)
        await assertThrows(.signedOut, "Alien")
        opener.open(tmdbId: 4)

        XCTAssertTrue(requests.isEmpty)
        XCTAssertTrue(navigator.searchPath.isEmpty)
    }

    func testWithoutAKnownMovieItStaysPut() {
        navigator.tab = .watchlist
        opener.open(tmdbId: nil)
        opener.open(tmdbId: 99)

        XCTAssertEqual(navigator.tab, .watchlist)
        XCTAssertEqual(navigator.arrivals, 0)
    }

    // MARK: - Lists and searching

    func testOpensAListOnTheWatchlistTab() async throws {
        stub(listed: [], found: [])
        try await opener.open(listID: "p")
        XCTAssertEqual(navigator.tab, .watchlist)
        XCTAssertEqual(navigator.watchlistPath.count, 1)

        opener.openLists()
        XCTAssertTrue(navigator.watchlistPath.isEmpty)
        XCTAssertEqual(navigator.arrivals, 2)
        do {
            try await opener.open(listID: "gone")
            XCTFail("Expected an error")
        } catch { XCTAssertEqual(error as? SiriError, .listUnavailable) }
    }

    func testHelpMeOrderOpensOverTheNamedListOrThePersonsOwn() async throws {
        stub(listed: [], found: [])
        try await opener.helpOrder(listID: nil)
        XCTAssertEqual(navigator.tab, .watchlist)
        XCTAssertEqual(navigator.watchlistPath.count, 1)
        XCTAssertEqual(navigator.listToOrder, "p")

        opener.openLists()
        XCTAssertNil(navigator.listToOrder, "Something else was opened since")
        try await opener.helpOrder(listID: "p")
        XCTAssertEqual(navigator.listToOrder, "p")
        navigator.reset()
        XCTAssertNil(navigator.listToOrder)
        do {
            try await opener.helpOrder(listID: "gone")
            XCTFail("Expected an error")
        } catch { XCTAssertEqual(error as? SiriError, .listUnavailable) }

        authClient.emit(.signedOut, session: nil)
        try await opener.helpOrder(listID: "p")
        XCTAssertNil(navigator.listToOrder)
    }

    func testNothingOpensForSiriOnALockedPhone() {
        XCTAssertEqual(HelpMeOrderIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
    }

    func testSearchingFillsTheSearchTabInPlaceOfAPage() {
        navigator.open(MovieSearchResult(tmdbId: 1, title: "Heat", releaseDate: nil, posterPath: nil, overview: nil))
        opener.search(for: "Dune")

        XCTAssertEqual(navigator.tab, .search)
        XCTAssertEqual(navigator.searchTerm, "Dune")
        XCTAssertTrue(navigator.searchPath.isEmpty)
    }

    func testSignedOutListsAndSearchesStayOnTheSignInScreen() async throws {
        authClient.emit(.signedOut, session: nil)
        try await opener.open(listID: "p")
        opener.openLists()
        opener.search(for: "Dune")

        XCTAssertEqual(navigator.arrivals, 0)
        XCTAssertNil(navigator.searchTerm)
    }

    // MARK: - The navigation object

    func testAnotherMovieReplacesThePageAndSigningOutClearsIt() {
        func movie(_ id: Int) -> MovieSearchResult {
            MovieSearchResult(tmdbId: id, title: "M\(id)", releaseDate: nil, posterPath: nil, overview: nil)
        }
        navigator.open(movie(1))
        navigator.tab = .watchlist
        navigator.open(movie(2))

        XCTAssertEqual(navigator.searchPath.map(\.movie.tmdbId), [2])
        XCTAssertEqual(navigator.tab, .search)
        XCTAssertEqual(navigator.arrivals, 2)

        navigator.search(for: "Dune")
        navigator.open(WatchlistSummary(id: "p", kind: .personal, name: "P", ownerUserId: "u", role: .owner, canEdit: true))
        navigator.reset()
        XCTAssertTrue(navigator.searchPath.isEmpty)
        XCTAssertNil(navigator.searchTerm)
        XCTAssertTrue(navigator.watchlistPath.isEmpty)
        XCTAssertEqual(navigator.tab, .watchlist)
    }
}
