import XCTest
@testable import Moviecal

/// Taking a movie off the watchlist with Siri, with the API stubbed.
@MainActor
final class SiriRemovalServiceTests: XCTestCase {
    private struct SaidNo: Error {}

    private var authClient: MockSupabaseAuthClient!
    private var watchlist: SiriWatchlistService!
    private var service: SiriRemovalService!
    private var storeURL: URL!
    private var listReply = (200, #"{"items":[]}"#)
    private var deleteReply = (204, "")
    private var requests: [String] = []
    private var deletedBody: Data?

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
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
        service = SiriRemovalService(apiClient: apiClient, watchlist: watchlist)
        MockURLProtocol.requestHandler = { request in
            self.requests.append("\(request.httpMethod!) \(request.url!.path)")
            let isDelete = request.httpMethod == "DELETE"
            if isDelete { self.deletedBody = request.httpBodyStreamData() ?? request.httpBody }
            let (status, body) = isDelete ? self.deleteReply : self.listReply
            let response = HTTPURLResponse(
                url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil
            )!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: storeURL)
    }

    private var deletes: Int { requests.filter { $0.hasPrefix("DELETE") }.count }

    private func stubList(_ movies: [(id: Int, title: String, date: String)]) {
        let items = movies.map {
            """
            {"id":"i\($0.id)","addedAt":"2026-12-01T00:00:00Z","movie":{"id":\($0.id),"tmdbId":\($0.id),
            "title":"\($0.title)","releaseDate":"\($0.date)","posterPath":null,"overview":null}}
            """
        }
        listReply = (200, #"{"items":[\#(items.joined(separator: ","))]}"#)
    }

    private func ids(_ match: SpokenTitleMatch) -> (clear: Bool, ids: [Int]) {
        switch match {
        case .clear(let movie): (true, [movie.tmdbId])
        case .unclear(let movies): (false, movies.map(\.tmdbId))
        }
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

    // MARK: - Finding the movie

    func testOnlyAnExactTitleOnTheWatchlistIsClear() async throws {
        stubList([(1, "Dune: Part Three", "2026-12-18"), (2, "Heat", "1995-12-15")])

        let exact = ids(try await service.listedMovies(titled: "dune part three"))
        XCTAssertTrue(exact.clear)
        XCTAssertEqual(exact.ids, [1])

        let loose = ids(try await service.listedMovies(titled: "Dune"))
        XCTAssertFalse(loose.clear, "A loose match is asked about")
        XCTAssertEqual(loose.ids, [1])
        XCTAssertEqual(watchlist.movies(ids: [1]).map(\.title), ["Dune: Part Three"])
        XCTAssertEqual(Set(requests), ["GET /api/v1/watchlist"], "Only the person's own list is read")
    }

    func testSameTitlesAreAskedAboutAndTheYearPicksOne() async throws {
        stubList([(1, "Halloween", "1978-10-25"), (2, "Halloween", "2018-10-19")])

        let both = ids(try await service.listedMovies(titled: "Halloween"))
        XCTAssertFalse(both.clear)
        XCTAssertEqual(both.ids, [1, 2])

        let one = ids(try await service.listedMovies(titled: "Halloween", year: 2018))
        XCTAssertTrue(one.clear)
        XCTAssertEqual(one.ids, [2])

        let wrongYear = ids(try await service.listedMovies(titled: "Halloween", year: 1999))
        XCTAssertFalse(wrongYear.clear)
    }

    func testAMovieThatIsNotListedSaysSo() async {
        stubList([(2, "Heat", "1995-12-15")])
        await assertThrows(.notOnWatchlist) { _ = try await self.service.listedMovies(titled: "Alien") }
        await assertThrows(.notOnWatchlist) {
            _ = try await self.service.remove(tmdbId: 1) { XCTFail("There is nothing to confirm") }
        }
        XCTAssertEqual(deletes, 0)
    }

    func testSignedOutAsksForNothing() async {
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut) { _ = try await self.service.listedMovies(titled: "Heat") }
        await assertThrows(.signedOut) { _ = try await self.service.remove(tmdbId: 2) {} }
        XCTAssertEqual(requests, [])
    }

    // MARK: - Removing it

    func testAYesRemovesTheMovie() async throws {
        stubList([(1, "Halloween", "1978-10-25"), (2, "Halloween", "2018-10-19")])

        let removed = try await service.remove(tmdbId: 2) {
            XCTAssertEqual(self.deletes, 0, "Nothing is removed before the yes")
        }

        XCTAssertTrue(removed)
        XCTAssertEqual(deletes, 1)
        XCTAssertEqual(
            try JSONDecoder().decode([String: String].self, from: XCTUnwrap(deletedBody)),
            ["watchlistItemId": "i2"]
        )
    }

    func testSayingNoRemovesNothing() async {
        stubList([(2, "Heat", "1995-12-15")])
        do {
            _ = try await service.remove(tmdbId: 2) { throw SaidNo() }
            XCTFail("Expected the no to end it")
        } catch {
            XCTAssertTrue(error is SaidNo)
        }
        XCTAssertEqual(requests, ["GET /api/v1/watchlist"])
    }

    func testAMovieAlreadyGoneIsNotAnError() async throws {
        stubList([(2, "Heat", "1995-12-15")])
        deleteReply = (404, #"{"error":"Watchlist item not found."}"#)

        let removed = try await service.remove(tmdbId: 2) {}

        XCTAssertFalse(removed)
        let heat = MovieEntity(try XCTUnwrap(watchlistMovie()))
        XCTAssertEqual(SiriRemovalService.answer(for: heat, removed: false), "Heat isn’t on your MovieCal watchlist.")
        XCTAssertEqual(SiriRemovalService.question(for: heat), "Remove Heat (1995) from your MovieCal watchlist?")
    }

    private func watchlistMovie() -> MovieSearchResult? {
        MovieSearchResult(tmdbId: 2, title: "Heat", releaseDate: "1995-12-15", posterPath: nil, overview: nil)
    }

    func testServerTroubleIsReported() async {
        stubList([(2, "Heat", "1995-12-15")])
        deleteReply = (500, #"{"error":"secret detail"}"#)
        await assertThrows(.serverTrouble) { _ = try await self.service.remove(tmdbId: 2) {} }

        listReply = (500, #"{"error":"secret detail"}"#)
        await assertThrows(.serverTrouble) { _ = try await self.service.listedMovies(titled: "Heat") }
    }

    // MARK: - The list of choices

    func testAMovieInTheListTakesTwoTaps() async throws {
        stubList([(1, "Halloween", "1978-10-25"), (2, "Halloween", "2018-10-19")])
        _ = await service.choices(from: try await service.listedMovies(matching: "Halloween"))

        await service.removeChosen(tmdbId: 1)
        XCTAssertEqual(deletes, 0, "Nothing was picked yet")

        service.choose(tmdbId: 1)
        await service.removeChosen(tmdbId: 2)
        XCTAssertEqual(deletes, 0, "Another movie was picked")
        XCTAssertEqual(service.chosen, 1)

        await service.removeChosen(tmdbId: 1)
        XCTAssertEqual(deletes, 1)
        XCTAssertNil(service.chosen)
        XCTAssertEqual(service.choiceOutcomes, [1: .done])
    }

    func testANewListForgetsWhatWasPicked() async throws {
        stubList([(2, "Heat", "1995-12-15")])
        service.choose(tmdbId: 2)
        _ = await service.choices(from: try await service.listedMovies(matching: "Heat"))
        await service.removeChosen(tmdbId: 2)
        XCTAssertEqual(deletes, 0)
    }

    func testAFailedTapIsShownAndCanBeTriedAgain() async {
        stubList([(2, "Heat", "1995-12-15")])
        deleteReply = (500, "{}")
        service.choose(tmdbId: 2)
        await service.removeChosen(tmdbId: 2)
        XCTAssertEqual(service.choiceOutcomes, [2: .failed(.serverTrouble)])

        deleteReply = (404, "{}")
        service.choose(tmdbId: 2)
        XCTAssertEqual(service.choiceOutcomes, [:])
        await service.removeChosen(tmdbId: 2)
        XCTAssertEqual(service.choiceOutcomes, [2: .done], "Already gone counts as removed")
    }
}
