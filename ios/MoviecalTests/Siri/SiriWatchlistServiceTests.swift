import Auth
import XCTest
@testable import Moviecal

@MainActor
final class SiriWatchlistServiceTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var store: RecentMovieStore!
    private var service: SiriWatchlistService!
    private var requests: [URLRequest] = []

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        requests = []
        store = RecentMovieStore(
            fileURL: FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
        )
        service = SiriWatchlistService(
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: SupabaseAuthTokenProvider(authClient: authClient),
                session: MockURLProtocol.makeSession()
            ),
            authClient: authClient,
            recentMovies: store,
            posters: MoviePosterStore(
                directory: FileManager.default.temporaryDirectory.appending(path: UUID().uuidString),
                fetch: { _ in throw URLError(.notConnectedToInternet) }
            )
        )
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: store.fileURL)
    }

    private func respond(status: Int = 200, _ body: String) {
        MockURLProtocol.requestHandler = { request in
            self.requests.append(request)
            let response = HTTPURLResponse(
                url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil
            )!
            return (response, Data(body.utf8))
        }
    }

    private func results(_ titles: [String]) -> String {
        let items = titles.enumerated().map { index, title in
            #"{"tmdbId":\#(index + 1),"title":"\#(title)","releaseDate":"2021-09-15","posterPath":null,"overview":null}"#
        }
        return #"{"results":[\#(items.joined(separator: ","))]}"#
    }

    private func assertThrows(
        _ expected: SiriError,
        file: StaticString = #filePath,
        line: UInt = #line,
        _ operation: () async throws -> Void
    ) async {
        do {
            try await operation()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? SiriError, expected, file: file, line: line)
        }
    }

    func testAddReturnsTheTitle() async throws {
        respond(status: 201, """
        {"item":{"id":"i1","addedAt":"2026-12-24T00:00:00Z","movie":
        {"id":1,"tmdbId":438631,"title":"Dune","releaseDate":"2021-09-15","posterPath":null,"overview":null}}}
        """)

        let title = try await service.addToWatchlist(tmdbId: 438631)

        XCTAssertEqual(title, "Dune")
        XCTAssertEqual(requests.map(\.httpMethod), ["POST"])
        XCTAssertEqual(requests.first?.url?.path, "/api/v1/watchlist")
    }

    func testSeveralMatchesAreAllReturnedAndRemembered() async throws {
        respond(results(["Dune", "Dune: Part Two"]))

        let matches = try await service.movies(matching: "  Dune ")

        XCTAssertEqual(matches.map(\.title), ["Dune", "Dune: Part Two"])
        XCTAssertEqual(requests.first?.url?.query, "q=Dune")
        XCTAssertEqual(service.movies(ids: [2, 1, 99]).map(\.tmdbId), [2, 1])
    }

    func testMatchesAreLimited() async throws {
        respond(results((1...15).map { "Movie \($0)" }))

        let matches = try await service.movies(matching: "Movie")

        XCTAssertEqual(matches.count, SiriWatchlistService.matchLimit)
    }

    private func movie(_ id: Int, _ title: String, _ date: String?) -> MovieSearchResult {
        MovieSearchResult(tmdbId: id, title: title, releaseDate: date, posterPath: nil, overview: nil)
    }

    private func match(_ title: String, _ year: Int? = nil, in movies: [MovieSearchResult]) -> SpokenTitleMatch {
        SiriWatchlistService.match(for: title, year: year, in: movies)
    }

    func testTheOnlyExactTitleIsClear() {
        let movies = [
            movie(1, "Dune", "2021-09-15"),
            movie(2, "Dune: Part Two", "2024-02-27"),
            movie(3, "Dune: Part Three", nil),
        ]

        XCTAssertEqual(match("dune part three", in: movies), .clear(movies[2]))
        XCTAssertEqual(match("Dune", in: movies), .clear(movies[0]))
    }

    func testSpokenTitlesIgnoreAccentsAndAmpersands() {
        let movies = [movie(1, "Amélie & Zoé", nil), movie(2, "Amélie", nil)]

        XCTAssertEqual(match("amelie and zoe", in: movies), .clear(movies[0]))
    }

    func testSameOrPartialTitlesAreAllOffered() {
        let movies = [
            movie(1, "Dune", "2021-09-15"),
            movie(2, "Dune", "1984-12-14"),
            movie(3, "Dune: Part Two", "2024-02-27"),
        ]

        XCTAssertEqual(match("Dune", in: movies), .unclear(movies))
        XCTAssertEqual(match("Dun", in: movies), .unclear(movies))
        XCTAssertEqual(match("!!", in: movies), .unclear(movies))
    }

    func testASingleInexactResultIsNotAddedWithoutAsking() {
        let movies = [movie(1, "Dune: Part Two", "2024-02-27")]

        XCTAssertEqual(match("Dune", in: movies), .unclear(movies))
    }

    func testTheYearPicksBetweenSameTitles() {
        let movies = [movie(1, "Dune", "2021-09-15"), movie(2, "Dune", "1984-12-14"), movie(3, "Dune", nil)]

        XCTAssertEqual(match("Dune", 1984, in: movies), .clear(movies[1]))
    }

    func testTheYearNeverMakesAnotherMovieClear() {
        let movies = [movie(1, "Dune", "2021-09-15"), movie(2, "Dune: Part Two", "2024-02-27")]

        XCTAssertEqual(match("Dune", 2024, in: movies), .unclear([movies[1]]))
        XCTAssertEqual(match("Dune", 1999, in: movies), .unclear(movies))
    }

    func testAtMostFourMoviesAreOffered() async {
        let choices = await service.choices(from: (1...10).map { movie($0, "Dune \($0)", nil) }, listed: [])

        XCTAssertEqual(choices.map(\.id), [1, 2, 3, 4])
    }

    func testChoicesAlreadyOnTheWatchlistStartOutDone() async {
        respond("""
        {"items":[{"id":"i1","addedAt":"2026-12-24T00:00:00Z","movie":
        {"id":1,"tmdbId":2,"title":"Dune: Part Three","releaseDate":"2026-12-15","posterPath":null,"overview":null}},
        {"id":"i2","addedAt":"2026-12-24T00:00:00Z","movie":
        {"id":2,"tmdbId":9,"title":"Heat","releaseDate":"1995-12-15","posterPath":null,"overview":null}}]}
        """)

        let listed = await service.listedMovieIDs()
        _ = await service.choices(
            from: [movie(1, "Dune", "2021-09-15"), movie(2, "Dune: Part Three", "2026-12-15")], listed: listed
        )

        XCTAssertEqual(listed, [2, 9])
        XCTAssertEqual(service.choiceOutcomes, [2: .done])
        XCTAssertEqual(requests.map(\.httpMethod), ["GET"])
        XCTAssertEqual(requests.first?.url?.path, "/api/v1/watchlist")
    }

    func testAnUnreadableWatchlistCountsAsEmpty() async {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }

        let listed = await service.listedMovieIDs()

        XCTAssertEqual(listed, [])
    }

    func testTheAnswerAsksOnlyAboutMoviesNotListedYet() throws {
        guard #available(iOS 27.3, macCatalyst 27.3, *) else { throw XCTSkip("Needs iOS 27.3") }
        let movies = [movie(1, "Dune", "2021-09-15"), movie(2, "Dune", "1984-12-14")].map(MovieEntity.init)

        XCTAssertTrue(AddMovieByTitleIntent.answer(for: movies, listed: []).hasPrefix("Which movie:"))
        XCTAssertEqual(
            AddMovieByTitleIntent.answer(for: movies, listed: [2]),
            "Do you mean Dune (2021)? Tap it to add it. Already on your MovieCal watchlist: Dune (1984)."
        )
        XCTAssertTrue(AddMovieByTitleIntent.answer(for: movies, listed: [1, 2]).hasPrefix("Already on your"))
    }

    func testTappingAChoiceAddsItAndANewListStartsOver() async {
        respond(status: 201, """
        {"item":{"id":"i1","addedAt":"2026-12-24T00:00:00Z","movie":
        {"id":1,"tmdbId":2,"title":"Dune","releaseDate":"2021-09-15","posterPath":null,"overview":null}}}
        """)
        await service.addChoice(tmdbId: 2)
        XCTAssertEqual(service.choiceOutcomes, [2: .done])
        XCTAssertEqual(requests.map(\.httpMethod), ["POST"])

        _ = await service.choices(from: [movie(3, "Halloween", nil)], listed: [])
        XCTAssertEqual(service.choiceOutcomes, [:])
    }

    func testAFailedTapCanBeShownAndTriedAgain() async {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await service.addChoice(tmdbId: 2)
        XCTAssertEqual(service.choiceOutcomes, [2: .failed(.offline)])

        respond(status: 201, """
        {"item":{"id":"i1","addedAt":"2026-12-24T00:00:00Z","movie":
        {"id":1,"tmdbId":2,"title":"Dune","releaseDate":"2021-09-15","posterPath":null,"overview":null}}}
        """)
        await service.addChoice(tmdbId: 2)
        XCTAssertEqual(service.choiceOutcomes, [2: .done])
    }

    func testAnsweringWithTheYearIsClear() {
        let movies = [movie(1, "The Debut", "2000-05-18"), movie(2, "The Debut", "1977-05-18")]

        XCTAssertEqual(match("The Debut", in: movies), .unclear(movies))
        XCTAssertEqual(match("the debut", 2000, in: movies), .clear(movies[0]))
    }

    func testAMovieByTitleComesFromSearch() async throws {
        respond(results(["Dune", "Dune: Part Two"]))

        let match = try await service.movies(titled: "Dune: Part Two", year: nil)

        XCTAssertEqual(match, .clear(movie(2, "Dune: Part Two", "2021-09-15")))
        XCTAssertEqual(requests.count, 1)
    }

    func testAClearTitleIsNotAskedAbout() async throws {
        respond(results(["Dune", "Dune: Part Two"]))

        let found = try await service.movie(titled: "dune part two") { _ in
            XCTFail("Asked about a clear title")
            throw SiriError.noMatch
        }

        XCTAssertEqual(found.id, 2)
        XCTAssertEqual(requests.map(\.httpMethod), ["GET"], "Finding a movie adds nothing")
    }

    func testAnUnclearTitleIsAskedAbout() async throws {
        for (titles, choice) in [(["Dune", "Dune"], 2), (["Dune: Part Two"], 1)] {
            respond(results(titles))
            var offered: [Int] = []

            let found = try await service.movie(titled: "Dune") { movies in
                offered = movies.map(\.id)
                return movies[choice - 1]
            }

            XCTAssertEqual(offered, Array(1...titles.count))
            XCTAssertEqual(found.id, choice)
        }
    }

    func testATitleThatCantBeLookedUpAsksNothing() async {
        func find() async throws {
            _ = try await service.movie(titled: "zzzz") { _ in
                XCTFail("Asked with nothing to offer")
                throw SiriError.serverTrouble
            }
        }
        respond(results([]))
        await assertThrows(.noMatch, find)
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await assertThrows(.offline, find)
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut, find)
    }

    func testNoMatch() async {
        respond(results([]))

        await assertThrows(.noMatch) { _ = try await service.movies(matching: "zzzz") }
    }

    func testSignedOutSendsNothing() async {
        authClient.emit(.signedOut, session: nil)
        respond(results(["Dune"]))

        await assertThrows(.signedOut) { _ = try await service.movies(matching: "Dune") }
        await assertThrows(.signedOut) { _ = try await service.addToWatchlist(tmdbId: 1) }
        XCTAssertTrue(requests.isEmpty)
    }

    func testExpiredSessionSaysToSignIn() async {
        respond(status: 401, #"{"error":"Unauthorized."}"#)

        await assertThrows(.signedOut) { _ = try await service.addToWatchlist(tmdbId: 1) }
    }

    func testRefusedRefreshSaysToSignIn() async {
        authClient.sessionResult = .failure(AuthError.sessionMissing)
        respond("{}")

        await assertThrows(.signedOut) { _ = try await service.addToWatchlist(tmdbId: 1) }
        XCTAssertTrue(requests.isEmpty)
    }

    func testOffline() async {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }

        await assertThrows(.offline) { _ = try await service.addToWatchlist(tmdbId: 1) }
        await assertThrows(.offline) { _ = try await service.movies(matching: "Dune") }
    }

    func testOfflineWhileRefreshingTheSession() async {
        authClient.sessionResult = .failure(URLError(.notConnectedToInternet))

        await assertThrows(.offline) { _ = try await service.addToWatchlist(tmdbId: 1) }
    }

    func testServerError() async {
        respond(status: 500, #"{"error":"Boom."}"#)

        await assertThrows(.serverTrouble) { _ = try await service.addToWatchlist(tmdbId: 1) }
        await assertThrows(.serverTrouble) { _ = try await service.movies(matching: "Dune") }
    }

    func testTooManyLookupsSaysToWait() async {
        respond(status: 503, #"{"error":"TMDb is temporarily unavailable.","code":"rate_limited"}"#)

        await assertThrows(.tooManyLookups) { _ = try await service.addToWatchlist(tmdbId: 1) }
        await assertThrows(.tooManyLookups) { _ = try await service.movies(matching: "Dune") }
        XCTAssertEqual(
            String(localized: SiriError.tooManyLookups.localizedStringResource), APIClientError.rateLimited.tooManyLookupsText
        )
    }

    func testEntityCarriesTheMovieDetails() {
        let entity = MovieEntity(MovieSearchResult(
            tmdbId: 603,
            title: "The Matrix",
            releaseDate: "1999-03-31",
            posterPath: "/matrix.jpg",
            overview: "A hacker."
        ))

        XCTAssertEqual(entity.id, 603)
        XCTAssertEqual(entity.title, "The Matrix")
        XCTAssertEqual(entity.year, "1999")
        XCTAssertEqual(entity.titleAndYear, "The Matrix (1999)")
        XCTAssertEqual(entity.posterURL?.absoluteString, "https://image.tmdb.org/t/p/w200/matrix.jpg")
        XCTAssertEqual(entity.overview, "A hacker.")
    }

    func testEntityWithoutADateOrPoster() {
        for missing in [nil, ""] as [String?] {
            let entity = MovieEntity(MovieSearchResult(
                tmdbId: 1, title: "Untitled", releaseDate: missing, posterPath: missing, overview: nil
            ))

            XCTAssertNil(entity.releaseDate)
            XCTAssertNil(entity.year)
            XCTAssertEqual(entity.titleAndYear, "Untitled")
            XCTAssertNil(entity.posterURL)
        }
    }
}
