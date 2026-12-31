import SwiftUI
import XCTest
@testable import Moviecal

/// Marking watched, showtimes and making a list, with the API stubbed.
@MainActor
final class SiriMoreActionsTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var watchlist: SiriWatchlistService!
    private var lists: SiriListService!
    private var showtimes: SiriShowtimesService!
    private var savedZip: SavedZipCode!
    private var apiClient: APIClient!
    private var storeURL: URL!
    private var requests: [String] = []
    /// Replies by "METHOD /path" after `/api/v1/`.
    private var replies: [String: (Int, String)] = [:]

    private static let personal = #"{"id":"p","kind":"personal","name":"Personal","ownerUserId":"u","role":"owner","canEdit":true}"#
    private static let horror = #"{"id":"h","kind":"shared","name":"Horror","ownerUserId":"u","role":"editor","canEdit":true}"#

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        requests = []
        replies = [:]
        let folder = FileManager.default.temporaryDirectory
        storeURL = folder.appending(path: "\(UUID().uuidString).json")
        savedZip = SavedZipCode(defaults: UserDefaults(suiteName: "siri-more-actions")!)
        savedZip.save("38017")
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
        self.apiClient = apiClient
        makeShowtimes()
        MockURLProtocol.requestHandler = { request in
            let key = "\(request.httpMethod!) \(request.url!.path.replacingOccurrences(of: "/api/v1/", with: ""))"
            self.requests.append(key)
            let (status, body) = self.replies[key] ?? (500, #"{"error":"No reply for \#(key)"}"#)
            let response = HTTPURLResponse(
                url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil
            )!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        savedZip.clear()
        try? FileManager.default.removeItem(at: storeURL)
    }

    /// A new one has no details in memory.
    private func makeShowtimes() {
        showtimes = SiriShowtimesService(
            apiClient: apiClient, watchlist: watchlist, savedZip: savedZip, today: { "2026-12-26" }
        )
    }

    private func item(_ id: Int, _ title: String, _ date: String, watched: Bool = false) -> String {
        """
        {"id":"i\(id)","addedAt":"2026-12-01T00:00:00Z","watchedAt":\(watched ? #""2026-12-02T00:00:00Z""# : "null"),
        "movie":{"id":\(id),"tmdbId":\(id),"title":"\(title)","releaseDate":"\(date)","posterPath":null,"overview":null}}
        """
    }

    private func stubLists(personal: [String], horror: [String] = []) {
        let page = #""page":{"limit":100,"nextCursor":null}"#
        replies["GET watchlists"] = (200, #"{"watchlists":[\#(Self.personal),\#(Self.horror)],\#(page)}"#)
        for (id, list, items) in [("p", Self.personal, personal), ("h", Self.horror, horror)] {
            replies["GET watchlists/\(id)"] = (
                200, #"{"watchlist":\#(list),"items":[\#(items.joined(separator: ","))],\#(page)}"#
            )
        }
    }

    private func stubSearch(_ movies: [(id: Int, title: String, date: String)]) {
        let results = movies.map {
            #"{"tmdbId":\#($0.id),"title":"\#($0.title)","releaseDate":"\#($0.date)","posterPath":null,"overview":null}"#
        }
        replies["GET movies/search"] = (200, #"{"results":[\#(results.joined(separator: ","))]}"#)
        stubDetails(movies.map { ($0.id, $0.date) })
    }

    /// Every movie has a wide run, unless it is only streaming.
    private func stubDetails(
        _ movies: [(id: Int, date: String)], streaming: Set<Int> = [], status: TheaterStatus = .unknown,
        nearHome: String = "unknown"
    ) {
        for (id, date) in movies {
            let dates = streaming.contains(id) ? nil : ShowtimesFixtures.dates(date)
            let field = dates.map { #"{"from":"\#($0.from)","until":"\#($0.until)"}"# } ?? "null"
            replies["GET movies/\(id)"] = (200, """
            {"movie":{"title":"M","releaseDate":"\(date)","showtimesDates":\(field),
            "theaterStatus":"\(status.rawValue)","nearHome":{"status":"\(nearHome)","checkedOn":null},"genres":[],"directors":[],"cast":[]},
            "lists":[],"watchedAt":null}
            """)
        }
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

    // MARK: - Marking watched

    func testMarksAMovieThroughAListThatHasIt() async throws {
        stubLists(personal: [item(1, "Heat", "1995-12-15")], horror: [item(2, "Halloween", "2018-10-19")])
        replies["GET movies/saved"] = (200, #"{"savedMovies":{"2":{"h":"i2"}}}"#)
        replies["PUT watchlists/h/items/i2/watched"] = (200, #"{"id":"i2","watchedAt":"2026-12-26T00:00:00Z"}"#)

        let match = ids(try await lists.listedMovies(titled: "halloween"))
        XCTAssertTrue(match.clear)
        XCTAssertEqual(match.ids, [2])
        XCTAssertEqual(watchlist.movies(ids: [2]).map(\.title), ["Halloween"])

        try await lists.markWatched(tmdbId: 2)
        XCTAssertEqual(requests.last, "PUT watchlists/h/items/i2/watched")
    }

    func testSameTitlesAreOfferedAndTheYearPicksOne() async throws {
        let old = item(1, "Halloween", "1978-10-25", watched: true)
        let new = item(2, "Halloween", "2018-10-19")
        stubLists(personal: [old, new], horror: [new])

        let both = ids(try await lists.listedMovies(titled: "Halloween"))
        XCTAssertFalse(both.clear)
        XCTAssertEqual(both.ids, [2, 1], "Each movie once, and not watched yet first")

        let one = ids(try await lists.listedMovies(titled: "Halloween", year: 1978))
        XCTAssertTrue(one.clear)
        XCTAssertEqual(one.ids, [1])
    }

    func testALooseMatchIsOfferedAndOthersAreNot() async throws {
        stubLists(personal: [item(1, "Dune: Part Two", "2024-02-27"), item(2, "Heat", "1995-12-15")])

        let match = ids(try await lists.listedMovies(titled: "Dune"))
        XCTAssertFalse(match.clear)
        XCTAssertEqual(match.ids, [1])
        await assertThrows(.notOnLists) { _ = try await self.lists.listedMovies(titled: "Alien") }
    }

    func testTheTileAsksUnlessATitleOnTheListsIsClear() async throws {
        stubLists(personal: [
            item(1, "Dune: Part Two", "2024-02-27"), item(2, "Halloween", "1978-10-25"),
            item(3, "Halloween", "2018-10-19"),
        ])

        for (title, choices, expected) in [("dune part two", [], 1), ("Dune", [1], 1), ("Halloween", [2, 3], 3)] {
            var offered: [Int] = []
            let found = try await lists.movie(titled: title) { movies in
                offered = movies.map(\.id)
                return try XCTUnwrap(movies.last)
            }
            XCTAssertEqual(offered, choices, title)
            XCTAssertEqual(found.id, expected, title)
        }
        XCTAssertFalse(requests.contains { $0.hasPrefix("PUT") }, "Finding a movie marks nothing")
    }

    func testAListNameNarrowsTheSearch() async throws {
        stubLists(personal: [item(1, "Halloween", "1978-10-25")], horror: [item(2, "Halloween", "2018-10-19")])

        for (name, id) in [("my horror list", 2), ("Horror", 2), ("my watchlist", 1)] {
            let match = ids(try await lists.listedMovies(titled: "Halloween", onListNamed: name))
            XCTAssertTrue(match.clear, name)
            XCTAssertEqual(match.ids, [id], name)
        }
        await assertThrows(.noSuchList) {
            _ = try await self.lists.listedMovies(titled: "Halloween", onListNamed: "Comedies")
        }
        await assertThrows(.notOnThatList) {
            _ = try await self.lists.listedMovies(titled: "Heat", onListNamed: "Horror")
        }
    }

    func testAListLostMeanwhileIsSkipped() async throws {
        stubLists(personal: [item(1, "Heat", "1995-12-15")])
        replies["GET watchlists/h"] = (404, #"{"error":"Watchlist not found."}"#)

        let match = ids(try await lists.listedMovies(titled: "Heat"))
        XCTAssertEqual(match.ids, [1])
    }

    func testMarkingAMovieOnNoListSaysSo() async {
        replies["GET movies/saved"] = (200, #"{"savedMovies":{}}"#)
        await assertThrows(.notOnLists) { try await self.lists.markWatched(tmdbId: 2) }

        replies["GET movies/saved"] = (200, #"{"savedMovies":{"2":{"h":"i2"}}}"#)
        replies["PUT watchlists/h/items/i2/watched"] = (404, #"{"error":"Watchlist item not found."}"#)
        await assertThrows(.notOnLists) { try await self.lists.markWatched(tmdbId: 2) }
    }

    func testTappingAMovieMarksItAndAFailureIsKept() async {
        await lists.markChoice(tmdbId: 2)
        XCTAssertEqual(lists.choiceOutcomes, [2: .failed(.serverTrouble)])

        replies["GET movies/saved"] = (200, #"{"savedMovies":{"2":{"h":"i2"}}}"#)
        replies["PUT watchlists/h/items/i2/watched"] = (200, #"{"id":"i2","watchedAt":"2026-12-26T00:00:00Z"}"#)
        await lists.markChoice(tmdbId: 2)
        XCTAssertEqual(lists.choiceOutcomes, [2: .done])
    }

    // MARK: - Showtimes

    private func stubShowtimes() {
        replies["GET showtimes"] = (200, String(decoding: ShowtimesFixtures.answerJSON, as: UTF8.self))
    }

    func testShowtimesAreSaidAndKeptForRedrawing() async throws {
        stubSearch([(603, "Avatar", "2026-12-18"), (19995, "Avatar", "2009-12-18")])
        stubShowtimes()

        let match = try await showtimes.movies(titled: "Avatar", year: nil)
        guard case .clear(let movie) = match else { return XCTFail("The old movie can't be meant") }
        let answer = try await showtimes.showtimes(for: MovieEntity(movie), on: nil)

        XCTAssertEqual(
            answer.spoken.replacingOccurrences(of: "\u{202F}", with: " "),
            "Avatar is playing today at Malco Cinema Grill, 4.1 miles away, at 7:00 PM and 12:15 AM, Dec 27. "
                + "AMC times aren’t available right now."
        )
        XCTAssertEqual(showtimes.answers[603], answer)
        XCTAssertEqual(
            requests.sorted(), ["GET home-zip", "GET movies/19995", "GET movies/603", "GET movies/search", "GET showtimes"],
            "Details are read once"
        )
    }

    func testTwoMoviesInTheatersAreOfferedAndATapShowsOne() async throws {
        stubSearch([(1, "The Debut", "2026-12-18"), (2, "The Debut", "2026-12-25")])
        stubShowtimes()

        let match = ids(try await showtimes.movies(titled: "The Debut", year: nil))
        XCTAssertFalse(match.clear)
        XCTAssertNil(showtimes.chosenAnswer(among: match.ids))
        XCTAssertFalse(requests.contains("GET showtimes"), "Nothing is looked up before the person chooses")

        await showtimes.choose(tmdbId: 2, on: nil)
        XCTAssertEqual(showtimes.chosenAnswer(among: match.ids)?.title, "The Debut")
        XCTAssertEqual(showtimes.choiceOutcomes, [2: .done])
    }

    func testAMovieInTheatersIsFoundBehindManyOlderOnes() async throws {
        let older = (1...15).map { (id: $0, title: "Halloween \($0)", date: "1998-08-05") }
        stubSearch(older + [(16, "Halloween", "2026-12-18")])

        let match = ids(try await showtimes.movies(titled: "Halloween", year: nil))

        XCTAssertTrue(match.clear)
        XCTAssertEqual(match.ids, [16])
        XCTAssertEqual(watchlist.movies(ids: [16]).map(\.title), ["Halloween"])
    }

    func testTheTileAsksUnlessATitleInTheatersIsClear() async throws {
        stubSearch([(1, "Avatar", "2009-12-18"), (2, "Avatar: Fire and Ash", "2026-12-18")])

        for (title, choices) in [("avatar fire and ash", []), ("Avatar", [2])] {
            var offered: [Int] = []
            let found = try await showtimes.movie(titled: title) { movies in
                offered = movies.map(\.id)
                return movies[0]
            }
            XCTAssertEqual(offered, choices, title)
            XCTAssertEqual(found.id, 2, title)
        }
        XCTAssertFalse(requests.contains("GET showtimes"), "Finding a movie looks up no showtimes")
    }

    func testMoviesOutOfTheatersAndPastDaysAreNotLookedUp() async throws {
        stubSearch([(1, "The Matrix", "1999-03-31")])
        await assertThrows(.notInTheaters) { _ = try await self.showtimes.movies(titled: "The Matrix", year: nil) }

        func movie(_ date: String) -> MovieEntity {
            MovieEntity(MovieSearchResult(tmdbId: 1, title: "M", releaseDate: date, posterPath: nil, overview: nil))
        }
        await assertThrows(.notInTheaters) { _ = try await self.showtimes.showtimes(for: movie("1999-03-31"), on: nil) }
        await assertThrows(.pastDay) {
            _ = try await self.showtimes.showtimes(for: movie("2026-12-18"), on: movie("2026-12-20").releaseDate)
        }
        XCTAssertEqual(requests, ["GET movies/search", "GET movies/1"])

        stubDetails([(1, "2027-01-08")])
        makeShowtimes()
        stubShowtimes()
        let coming = try await showtimes.showtimes(for: movie("2027-01-08"), on: nil)
        XCTAssertEqual(coming.day, "2027-01-08")
    }

    func testAStreamingMovieIsNotLookedUpAndDoesNotCount() async throws {
        stubSearch([(1, "Ray Gunn", "2026-12-18"), (2, "Ray Gunn", "2026-12-11")])
        stubDetails([(1, "2026-12-18")], streaming: [1])
        let match = ids(try await showtimes.movies(titled: "Ray Gunn", year: nil))
        XCTAssertTrue(match.clear)
        XCTAssertEqual(match.ids, [2])

        stubDetails([(2, "2026-12-11")], streaming: [2])
        makeShowtimes()
        await assertThrows(.notInTheaters) { _ = try await self.showtimes.movies(titled: "Ray Gunn", year: nil) }
        let saved = MovieEntity(watchlist.movies(ids: [1])[0])
        await assertThrows(.notInTheaters) { _ = try await self.showtimes.showtimes(for: saved, on: nil) }
        XCTAssertFalse(requests.contains("GET showtimes"))
    }

    func testWhatTheServerFoundDecidesWhateverTheDates() async throws {
        stubSearch([(1, "The Matrix", "1999-03-31"), (2, "The Matrix", "2026-12-18")])
        stubDetails([(1, "1999-03-31")], status: .playing)
        stubDetails([(2, "2026-12-18")], status: .left)
        stubShowtimes()

        let match = try await showtimes.movies(titled: "The Matrix", year: nil)
        guard case .clear(let movie) = match else { return XCTFail("Only one is playing") }
        XCTAssertEqual(movie.tmdbId, 1)
        _ = try await showtimes.showtimes(for: MovieEntity(movie), on: nil)
        XCTAssertEqual(requests.last, "GET showtimes")
    }

    func testAMovieThatCannotBeCheckedIsNotGuessedAt() async {
        stubSearch([(1, "The Debut", "2026-12-18"), (2, "The Debut", "2026-12-25")])
        replies["GET movies/2"] = (503, #"{"error":"No.","code":"rate_limited"}"#)
        await assertThrows(.tooManyLookups) { _ = try await self.showtimes.movies(titled: "The Debut", year: nil) }
    }

    /// Every result is read, but a few at a time, so a limit stops the rest.
    func testATMDbLimitStopsTheChecksAndIsNotTakenForNoShowtimes() async {
        stubSearch((1...16).map { (id: $0, title: "Halloween", date: "1998-08-05") })
        for id in 1...16 { replies["GET movies/\(id)"] = (503, #"{"error":"No.","code":"rate_limited"}"#) }
        await assertThrows(.tooManyLookups) { _ = try await self.showtimes.movies(titled: "Halloween", year: nil) }
        XCTAssertLessThanOrEqual(requests.count, 1 + SiriShowtimesService.checksAtOnce)
    }

    func testWithoutAZipCodeItSaysToSetOne() async {
        savedZip.clear()
        await assertThrows(.serverTrouble) { try await self.showtimes.requireReady(near: nil) }
        replies["GET home-zip"] = (200, #"{"zip":null}"#)
        await assertThrows(.noZipCode) { try await self.showtimes.requireReady(near: nil) }
        XCTAssertEqual(Set(requests), ["GET home-zip"])
    }

    func testShowtimesStartFromTheHomeZipCodeOrTheOneSaid() async throws {
        replies["GET home-zip"] = (200, #"{"zip":"72712"}"#)
        stubDetails([(1, "2026-12-18")])
        stubShowtimes()
        let movie = MovieEntity(
            MovieSearchResult(tmdbId: 1, title: "M", releaseDate: "2026-12-18", posterPath: nil, overview: nil)
        )
        let home = try await showtimes.showtimes(for: movie, on: nil)
        XCTAssertEqual(home.zip, "72712")
        requests = []
        for said in ["38103", "38 103", "38,103"] {
            try await showtimes.requireReady(near: said)
            let elsewhere = try await showtimes.showtimes(for: movie, on: nil, near: said)
            XCTAssertEqual(elsewhere.zip, "38103")
        }
        XCTAssertFalse(requests.contains("GET home-zip"))
        XCTAssertEqual(savedZip.home, "72712")
        XCTAssertEqual(savedZip.value, "38017")
        for said in ["Memphis", "381", ""] {
            await assertThrows(.badZipCode) { try await self.showtimes.requireReady(near: said) }
        }
    }

    /// The person asked for it by name, so it is looked up even so.
    func testAMovieNotFoundNearHomeIsStillLookedUp() async throws {
        replies["GET home-zip"] = (200, #"{"zip":"72712"}"#)
        stubSearch([(1, "Dune", "2026-12-18")])
        stubDetails([(1, "2026-12-18")], status: .playing, nearHome: "no")
        stubShowtimes()

        guard case .clear(let movie) = try await showtimes.movies(titled: "Dune", year: nil) else {
            return XCTFail("It is playing in the US")
        }
        let answer = try await showtimes.showtimes(for: MovieEntity(movie), on: nil)
        XCTAssertEqual(answer.zip, "72712")
        XCTAssertEqual(requests.last, "GET showtimes")
    }

    private func answer(_ sources: [ShowtimesSource]) -> SiriShowtimes {
        SiriShowtimes(
            title: "Dune", day: "2026-12-27", today: "2026-12-26", zip: "38017",
            response: ShowtimesResponse(radiusMiles: 30, sources: sources)
        )
    }

    func testWhatIsSaidForOtherAnswers() {
        typealias Fixtures = ShowtimesFixtures
        let open = Fixtures.showing("1", "2026-12-27T19:00")
        let soldOut = Fixtures.showing("2", "2026-12-27T21:00", soldOut: true)

        XCTAssertEqual(
            answer([Fixtures.source(theaters: [
                Fixtures.theater("Far", miles: 9, showings: [open]),
                Fixtures.theater("Near", miles: 2, showings: [soldOut]),
            ])]).spoken,
            "Dune is playing on Dec 27, 2026 at 2 theaters near 38017. "
                + "The nearest is Near, 2.0 miles away, but it’s sold out."
        )
        let farther = answer([Fixtures.source(farther: Fixtures.theater("Away", miles: 60, showings: [open, soldOut]))])
        XCTAssertTrue(farther.spoken.hasPrefix("No showtimes found within 30 miles of 38017"), farther.spoken)
        XCTAssertTrue(farther.spoken.hasSuffix("It’s Away, 60.0 miles away, at 7:00 PM."), farther.spoken)
        XCTAssertEqual(answer([Fixtures.source()]).spoken, "No showtimes found near 38017 on this day.")
    }

    func testSaysSoWhenTheSearchCantTell() {
        typealias Fixtures = ShowtimesFixtures
        let uncertain = "We couldn’t check every theater near 38017, so this movie may still be playing nearby. "
            + "Check the theater’s own website."
        XCTAssertEqual(answer([Fixtures.source(isUncertain: true)]).spoken, uncertain)
        let away = Fixtures.theater("Away", miles: 60, showings: [Fixtures.showing("1", "2026-12-27T19:00")])
        XCTAssertEqual(
            answer([Fixtures.source(farther: away, isUncertain: true)]).spoken,
            uncertain + " This is the nearest theater we found with this movie. It’s Away, 60.0 miles away, at 7:00 PM."
        )
    }

    func testLimitsAreSaidInTheAppsWords() async {
        typealias Fixtures = ShowtimesFixtures
        XCTAssertEqual(answer([Fixtures.source("AMC", .busy)]).spoken, ShowtimesResponse.busyText)
        XCTAssertEqual(
            answer([Fixtures.source(), Fixtures.source("AMC", .busy)]).spoken,
            "The theaters we could check near 38017 have no showtimes on this day. "
                + "AMC times aren’t available right now. \(ShowtimesResponse.busyText)"
        )
        await Fixtures.inCentralTime {
            XCTAssertEqual(
                answer([Fixtures.source("Other theater", .limitReached, resetsAt: Fixtures.resetsAt)]).spoken,
                "All of this week’s showtimes searches are used up. They start again on Sunday, January 3, at 6:00 PM. "
                    + "Until then, check the theater’s own website."
            )
        }
    }

    /// Apple's limit for a view in Siri is 400 points, at the normal text size.
    func testTheCardIsShortEnoughForSiri() throws {
        let showings = (10...21).map { ShowtimesFixtures.showing("\($0)", "2026-12-27T\($0):15") }
        let theaters = (1...5).map {
            ShowtimesFixtures.theater("Malco Collierville Cinema Grill \($0)", miles: Double($0), showings: showings)
        }
        let card = ShowtimesCard(showtimes: SiriShowtimes(
            title: "The Lord of the Rings: The Fellowship of the Ring, Extended Edition",
            day: "2026-12-27", today: "2026-12-26", zip: "38017",
            response: ShowtimesFixtures.response(
                ShowtimesFixtures.source(theaters: theaters, credit: ShowtimesFixtures.credit),
                ShowtimesFixtures.source("AMC", .unavailable)
            )
        )).frame(width: 340)

        XCTAssertLessThanOrEqual(try XCTUnwrap(ImageRenderer(content: card).uiImage).size.height, 400)
    }

    // MARK: - Making a list

    func testMakesAListWithATrimmedName() async throws {
        replies["POST watchlists"] = (201, #"{"watchlist":\#(Self.horror)}"#)

        let name = try await lists.createList(named: " Horror ")

        XCTAssertEqual(name, "Horror")
        XCTAssertEqual(requests, ["POST watchlists"])
    }

    func testABadNameSendsNothing() async {
        await assertThrows(.listNameBlank) { _ = try await self.lists.createList(named: "  ") }
        await assertThrows(.listNameTooLong) {
            _ = try await self.lists.createList(named: String(repeating: "a", count: 81))
        }
        XCTAssertTrue(requests.isEmpty)
    }

    func testAnUnknownOutcomeSaysToCheckFirst() async {
        await assertThrows(.listUnconfirmed) { _ = try await self.lists.createList(named: "Horror") }
        MockURLProtocol.requestHandler = { _ in throw URLError(.timedOut) }
        await assertThrows(.listUnconfirmed) { _ = try await self.lists.createList(named: "Horror") }

        authClient.sessionResult = .failure(URLError(.notConnectedToInternet))
        await assertThrows(.offline) { _ = try await self.lists.createList(named: "Horror") }
    }

    // MARK: - Signed out

    private func assertEveryActionSaysToSignIn(line: UInt = #line) async {
        await assertThrows(.signedOut, line: line) { _ = try await self.lists.listedMovies(titled: "Heat") }
        await assertThrows(.signedOut, line: line) { try await self.lists.markWatched(tmdbId: 1) }
        await assertThrows(.signedOut, line: line) { _ = try await self.lists.createList(named: "Horror") }
        await assertThrows(.signedOut, line: line) { _ = try await self.showtimes.movies(titled: "Dune", year: nil) }
    }

    func testSignedOutOrExpiredSaysToSignIn() async {
        for key in ["GET watchlists", "GET movies/saved", "POST watchlists", "GET movies/search"] {
            replies[key] = (401, #"{"error":"Unauthorized."}"#)
        }
        await assertEveryActionSaysToSignIn()
        XCTAssertEqual(requests.count, 4)

        authClient.emit(.signedOut, session: nil)
        await assertEveryActionSaysToSignIn()
        XCTAssertEqual(requests.count, 4, "Signed out, nothing is sent")
    }
}
