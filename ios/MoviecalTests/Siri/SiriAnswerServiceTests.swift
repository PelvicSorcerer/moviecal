import SwiftUI
import XCTest
@testable import Moviecal

/// Siri's questions about lists and release dates, with the API stubbed.
@MainActor
final class SiriAnswerServiceTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var answers: SiriAnswerService!
    private var storeURL: URL!
    private var today = "2026-12-26"
    private var requests: [String] = []
    /// Replies by path after `/api/v1/`.
    private var replies: [String: (Int, String)] = [:]

    private typealias Film = (id: Int, title: String, date: String?, watched: Bool, place: Int?, own: Int?, everyones: Int?)

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        today = "2026-12-26"
        requests = []
        replies = [:]
        let folder = FileManager.default.temporaryDirectory
        storeURL = folder.appending(path: "\(UUID().uuidString).json")
        let apiClient = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient),
            session: MockURLProtocol.makeSession()
        )
        let watchlist = SiriWatchlistService(
            apiClient: apiClient, authClient: authClient, recentMovies: RecentMovieStore(fileURL: storeURL)
        )
        let lists = SiriListService(apiClient: apiClient, watchlist: watchlist)
        answers = SiriAnswerService(
            apiClient: apiClient,
            watchlist: watchlist,
            opener: SiriOpenService(watchlist: watchlist, lists: lists, navigator: AppNavigator()),
            today: { self.today }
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

    private func film(
        _ id: Int, _ title: String, _ date: String?, watched: Bool = false, at place: Int? = nil,
        own: Int? = nil, everyones: Int? = nil
    ) -> Film {
        (id, title, date, watched, place, own, everyones)
    }

    private func facts(_ film: Film) -> String {
        let date = film.date.map { "\"\($0)\"" } ?? "null"
        return #""tmdbId":\#(film.id),"title":"\#(film.title)","releaseDate":\#(date),"posterPath":null,"overview":null"#
    }

    /// A higher id was added later.
    private func stub(personal: [Film] = [], horror: [Film] = [], found: [Film] = []) {
        let page = #""page":{"limit":100,"nextCursor":null}"#
        func list(_ id: String, _ kind: String, _ name: String) -> String {
            #"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","ownerUserId":"u","role":"owner","canEdit":true}"#
        }
        let own = list("p", "personal", "Personal"), shared = list("h", "shared", "Horror")
        replies["watchlists"] = (200, #"{"watchlists":[\#(shared),\#(own)],\#(page)}"#)
        for (id, list, films) in [("p", own, personal), ("h", shared, horror)] {
            let items = films.map { film in
                let watched = film.watched ? #""2026-12-02T00:00:00Z""# : "null"
                return #"{"id":"i\#(film.id)","addedAt":"2026-12-0\#(film.id)T00:00:00Z","watchedAt":\#(watched),"#
                    + #""listPlace":\#(film.place.map { #"{"position":\#($0)}"# } ?? "null"),"#
                    + #""ownPlace":\#(film.own.map { #"{"position":\#($0)}"# } ?? "null"),"#
                    + #""everyonesPlace":\#(film.everyones.map(String.init) ?? "null"),"#
                    + #""movie":{"id":\#(film.id),\#(facts(film))}}"#
            }
            let made = films.contains { $0.everyones != nil } ? #"{"orderCount":2,"peopleCount":3}"# : "null"
            replies["watchlists/\(id)"] = (
                200, #"{"watchlist":\#(list),"everyonesOrder":\#(made),"items":[\#(items.joined(separator: ","))],\#(page)}"#
            )
        }
        replies["movies/search"] = (200, #"{"results":[\#(found.map { "{\(facts($0))}" }.joined(separator: ","))]}"#)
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

    // MARK: - What comes out next

    func testNextIsInDateOrderWithoutPastUndatedOrWatchedMovies() async throws {
        stub(personal: [
            film(1, "Later", "2027-03-01"), film(2, "Yesterday", "2026-12-25"), film(3, "Undated", nil),
            film(4, "Today", "2026-12-26"), film(5, "Seen", "2026-12-27", watched: true), film(6, "Blank", ""),
            film(7, "Left Theaters", "1999-03-31"),
        ])

        let answer = try await answers.whatsNext()

        XCTAssertEqual(
            answer.spoken,
            "Next on your MovieCal watchlist is Today, today. After that: Later, on Mar 1, 2027."
        )
        XCTAssertEqual(answer.lines.map(\.title), ["Today", "Later"])
        XCTAssertEqual(requests, ["watchlists", "watchlists/p"])
    }

    func testNextIsCutShortOutLoudAndOnTheCard() async throws {
        stub(horror: (1...9).map { film($0, "M\($0)", "2027-01-0\($0)") })

        let answer = try await answers.whatsNext(listID: "h")

        XCTAssertEqual(
            answer.spoken,
            "Next on the list Horror is M1, on Jan 1, 2027. After that: M2, on Jan 2, 2027; M3, on Jan 3, 2027. "
                + "There are 6 more after that."
        )
        XCTAssertEqual(answer.lines.count, SiriAnswerService.cardLimit)
        XCTAssertEqual(answer.hidden, 1)
    }

    func testNothingUpcomingSaysSo() async throws {
        stub(personal: [film(1, "Old", "1999-03-31"), film(2, "Undated", nil)])

        let answer = try await answers.whatsNext()

        XCTAssertEqual(answer.spoken, "Nothing left to watch on your MovieCal watchlist has an upcoming release date.")
        XCTAssertTrue(answer.lines.isEmpty)
    }

    /// The same moment is already the release day in one place and not in another.
    func testTodayIsThePhonesOwnDayAndTheDateNeverShifts() async throws {
        stub(personal: [film(1, "Dune", "2026-12-26")])
        let moment = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-26T23:30:00Z"))

        for (zone, spoken) in [
            ("America/Los_Angeles", "Dune comes out today."),
            ("Pacific/Auckland", "Dune came out on Dec 26, 2026."),
        ] {
            today = WatchlistArrangement.day(moment, timeZone: try XCTUnwrap(TimeZone(identifier: zone)))
            let answer = try await answers.releaseDate(ofMovieTitled: "Dune")
            XCTAssertEqual(answer.spoken, spoken, zone)
            XCTAssertEqual(answer.lines.map(\.detail), ["Dec 26, 2026"], zone)
        }
    }

    // MARK: - What's on a list

    func testAShortListIsReadInFullLatestAddedFirst() async throws {
        stub(personal: [film(1, "Heat", "1995-12-15"), film(2, "Alien", nil), film(3, "Seen", nil, watched: true)])

        let answer = try await answers.whatsOn()

        XCTAssertEqual(answer.spoken, "There are 2 movies to watch on your MovieCal watchlist: Alien and Heat.")
        XCTAssertEqual(answer.lines.map(\.detail), ["Release date TBA", "Dec 15, 1995"])
    }

    func testALongListIsCutShortOutLoud() async throws {
        stub(horror: (1...9).map { film($0, "M\($0)", nil) })

        let answer = try await answers.whatsOn(listID: "h")

        XCTAssertEqual(
            answer.spoken, "There are 9 movies to watch on the list Horror. The latest added are M9, M8, and M7."
        )
        XCTAssertEqual(answer.lines.count, SiriAnswerService.cardLimit)
        XCTAssertEqual(answer.hidden, 1)
    }

    /// The app's own list puts what has left theaters at the bottom. Siri's answer
    /// goes by when movies were added.
    func testWhatsOnCountsMoviesThatHaveLeftTheaters() async throws {
        stub(personal: [film(1, "Next Year", "2027-03-01"), film(2, "Alien", "1979-05-25")])

        let answer = try await answers.whatsOn()

        XCTAssertEqual(answer.spoken, "There are 2 movies to watch on your MovieCal watchlist: Alien and Next Year.")
    }

    func testAnArrangedListIsReadInItsOwnOrder() async throws {
        stub(horror: [
            film(1, "Third", nil, at: 9), film(2, "Waiting", nil), film(3, "First", nil, at: 2),
            film(4, "Seen", nil, watched: true, at: 1), film(5, "Second", nil, at: 5), film(6, "Fourth", nil, at: 11),
        ])

        let answer = try await answers.whatsOn(listID: "h")

        XCTAssertEqual(
            answer.spoken, "There are 5 movies to watch on the list Horror. The first in the list order are First, Second, and Third."
        )
        XCTAssertEqual(answer.heading, "To watch: Horror · List order")
        XCTAssertEqual(answer.lines.map(\.title), ["First", "Second", "Third", "Fourth", "Waiting"])
    }

    func testAMovieNobodyPlacedIsNeverCalledFirst() async throws {
        stub(personal: [film(1, "Heat", nil, at: 1), film(2, "Alien", nil), film(3, "Jaws", nil)])
        let short = try await answers.whatsOn()
        XCTAssertEqual(
            short.spoken,
            "There are 3 movies to watch on your MovieCal watchlist. The first is Heat. Not placed yet: Alien and Jaws."
        )

        // Every movie with a place has been watched, so nothing on the list comes first.
        stub(personal: [film(1, "Heat", nil, watched: true, at: 1), film(2, "Alien", nil), film(3, "Jaws", nil)])
        let unplaced = try await answers.whatsOn()
        XCTAssertEqual(unplaced.spoken, "There are 2 movies to watch on your MovieCal watchlist: Jaws and Alien.")
    }

    /// Each order puts another movie first, so a mix-up would show.
    func testASharedListSaysWhichOrderItReads() async throws {
        let films = [
            film(1, "Heat", nil, at: 1, own: 9, everyones: 3), film(2, "Alien", nil, own: 2, everyones: 2),
            film(3, "Jaws", nil, watched: true, at: 2, own: 1, everyones: 1), film(4, "Dune", nil),
        ]
        stub(horror: films)
        let count = "There are 3 movies to watch on the list Horror."
        for (order, spoken, label) in [
            (nil, "The first in the list order is Heat. Not placed yet: Alien and Dune.", "List order"),
            (.list, "The first in the list order is Heat. Not placed yet: Alien and Dune.", "List order"),
            (.mine, "The first in your order are Alien and Heat. Not placed yet: Dune.", "My order"),
            (.everyones, "The first in everyone’s order are Alien and Heat. Not placed yet: Dune.", "Everyone’s order"),
        ] as [(OrderToRead?, String, String)] {
            let answer = try await answers.whatsOn(listID: "h", in: order)
            XCTAssertEqual(answer.spoken, "\(count) \(spoken)")
            XCTAssertEqual(answer.heading, "To watch: Horror · \(label)")
        }
    }

    /// As in the app, which never opens a list on everyone's order.
    func testASharedListWithoutAListOrderReadsTheirOwnButNeverEveryones() async throws {
        stub(horror: [film(1, "Heat", nil, own: 2, everyones: 1), film(2, "Alien", nil, own: 1, everyones: 2)])
        let own = try await answers.whatsOn(listID: "h")
        XCTAssertEqual(own.spoken, "There are 2 movies to watch on the list Horror. The first in your order are Alien and Heat.")

        stub(horror: [film(1, "Heat", nil, everyones: 1), film(2, "Alien", nil, everyones: 2)])
        let latest = try await answers.whatsOn(listID: "h")
        XCTAssertEqual(latest.spoken, "There are 2 movies to watch on the list Horror: Alien and Heat.")
        XCTAssertEqual(latest.heading, "To watch: Horror")
    }

    func testAnOrderThatIsNotThereGetsAPlainAnswer() async throws {
        let films = [film(1, "Heat", nil), film(2, "Alien", nil)]
        stub(personal: films, horror: films)
        for (list, order, spoken) in [
            ("h", .list, "Nobody has made a list order on the list Horror yet."),
            ("h", .mine, "You haven’t made your own order on the list Horror yet."),
            ("h", .everyones, "There isn’t an order from everyone on the list Horror yet. It takes at least two people’s own orders."),
            ("p", .list, "You haven’t put your MovieCal watchlist in order yet."),
            ("p", .mine, "You haven’t put your MovieCal watchlist in order yet."),
            ("p", .everyones, "Only a shared list can have an everyone’s order, and your MovieCal watchlist isn’t shared."),
        ] as [(String, OrderToRead, String)] {
            let answer = try await answers.whatsOn(listID: list, in: order)
            XCTAssertEqual(answer.spoken, spoken)
            XCTAssertEqual(answer.lines, [])
        }

        stub(horror: [film(1, "Heat", nil, watched: true, own: 1), film(2, "Alien", nil)])
        let watched = try await answers.whatsOn(listID: "h", in: .mine)
        XCTAssertEqual(watched.spoken, "You’ve watched every movie that has a place in your order on the list Horror.")
    }

    func testMyOrderOnTheirOwnWatchlistIsItsOnlyOrder() async throws {
        stub(personal: [film(1, "Heat", nil, at: 1), film(2, "Alien", nil, at: 2)])
        let answer = try await answers.whatsOn(in: .mine)
        XCTAssertEqual(answer.spoken, "There are 2 movies to watch on your MovieCal watchlist. The first are Heat and Alien.")
        XCTAssertEqual(answer.heading, "To watch: My Watchlist")
    }

    func testAnEmptyListAndAllWatchedEachSaySo() async throws {
        stub(personal: [], horror: [film(1, "Seen", nil, watched: true)])

        let empty = try await answers.whatsOn()
        XCTAssertEqual(empty.spoken, "There are no movies on your MovieCal watchlist yet.")
        let watched = try await answers.whatsOn(listID: "h")
        XCTAssertEqual(watched.spoken, "You’ve watched everything on the list Horror.")
    }

    // MARK: - When a movie comes out

    func testAListedMovieIsAnsweredWithoutASearch() async throws {
        stub(horror: [film(1, "Dune: Part Three", "2027-12-17")])

        let answer = try await answers.releaseDate(ofMovieTitled: "dune part three")

        XCTAssertEqual(answer.spoken, "Dune: Part Three comes out on Dec 17, 2027.")
        XCTAssertFalse(requests.contains("movies/search"))
    }

    func testAnUnlistedMovieIsSearchedForAndMayHaveNoDate() async throws {
        stub(found: [film(1, "Alien", "1979-05-25"), film(2, "Aliens Again", nil)])

        let known = try await answers.releaseDate(ofMovieTitled: "Alien")
        XCTAssertEqual(known.spoken, "Alien came out on May 25, 1979.")
        let unknown = try await answers.releaseDate(ofMovieTitled: "Aliens Again")
        XCTAssertEqual(unknown.spoken, "Aliens Again doesn’t have a release date yet.")
    }

    func testSeveralMatchesEachGetTheirDateAndAYearPicksOne() async throws {
        stub(found: [film(1, "Dune", "2021-09-15"), film(2, "Dune", "1984-12-14")])

        let both = try await answers.releaseDate(ofMovieTitled: "Dune")
        XCTAssertEqual(both.spoken, "Dune came out on Sep 15, 2021. Dune came out on Dec 14, 1984.")
        let one = try await answers.releaseDate(ofMovieTitled: "Dune", year: 1984)
        XCTAssertEqual(one.spoken, "Dune came out on Dec 14, 1984.")
    }

    // MARK: - Lists and access

    func testTheOwnListComesFirstUnderTheAppsName() async throws {
        stub()
        let entities = try await answers.lists().map(WatchlistEntity.init)

        XCTAssertEqual(entities.map(\.name), ["My Watchlist", "Horror"])
        XCTAssertEqual(entities.map(\.isShared), [false, true])
    }

    func testAListTheyLostAccessToIsNeverReadOut() async {
        for status in [403, 404] {
            stub(horror: [film(1, "Secret", "2027-01-01")])
            replies["watchlists/h"] = (status, #"{"error":"Watchlist not found."}"#)
            await assertThrows(.listUnavailable) { _ = try await self.answers.whatsOn(listID: "h") }
            await assertThrows(.listUnavailable) { _ = try await self.answers.whatsNext(listID: "h") }
        }
    }

    func testTroubleAndSigningOut() async {
        await assertThrows(.serverTrouble) { _ = try await self.answers.whatsNext() }
        stub()
        await assertThrows(.noMatch) { _ = try await self.answers.releaseDate(ofMovieTitled: "Zzyzx") }

        requests = []
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut) { _ = try await self.answers.whatsNext() }
        await assertThrows(.signedOut) { _ = try await self.answers.whatsOn(listID: "h") }
        await assertThrows(.signedOut) { _ = try await self.answers.releaseDate(ofMovieTitled: "Dune") }
        await assertThrows(.signedOut) { _ = try await self.answers.lists() }
        XCTAssertTrue(requests.isEmpty)
    }

    // MARK: - The card

    /// Apple's limit for a view in Siri is 400 points, at the normal text size.
    func testTheCardIsShortEnoughForSiri() throws {
        let line = SiriAnswer.Line(title: "The Lord of the Rings: The Fellowship of the Ring", detail: "Release date TBA")
        let card = AnswerCard(answer: SiriAnswer(
            spoken: "", heading: "To watch: My Watchlist",
            lines: Array(repeating: line, count: SiriAnswerService.cardLimit), hidden: 12
        )).frame(width: 340)

        XCTAssertLessThanOrEqual(try XCTUnwrap(ImageRenderer(content: card).uiImage).size.height, 400)
    }
}
