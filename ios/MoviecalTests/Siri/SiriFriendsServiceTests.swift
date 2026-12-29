import AppIntents
import SwiftUI
import XCTest
@testable import Moviecal

/// Siri's questions about the friends circle, with the API stubbed. The person
/// is Ana.
@MainActor
final class SiriFriendsServiceTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var friends: SiriFriendsService!
    private var opener: SiriOpenService!
    private var navigator: AppNavigator!
    private var storeURL: URL!
    private var requests: [String] = []
    /// Replies by path after `/api/v1/`.
    private var replies: [String: (Int, String)] = [:]
    /// Runs when a path is asked for, before its reply.
    private var onRequest: (String) -> Void = { _ in }

    private typealias Film = (id: Int, title: String, date: String?, watched: Bool)

    private let dune: Film = (1, "Dune: Part Three", "2026-12-18", false)
    private let heat: Film = (2, "Heat", "1995-12-15", false)

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        requests = []
        replies = [:]
        onRequest = { _ in }
        storeURL = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
        let apiClient = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient),
            session: MockURLProtocol.makeSession()
        )
        let watchlist = SiriWatchlistService(
            apiClient: apiClient, authClient: authClient, recentMovies: RecentMovieStore(fileURL: storeURL)
        )
        navigator = AppNavigator()
        opener = SiriOpenService(
            watchlist: watchlist, lists: SiriListService(apiClient: apiClient, watchlist: watchlist), navigator: navigator
        )
        friends = SiriFriendsService(apiClient: apiClient, watchlist: watchlist, today: { "2026-12-27" })
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path.replacingOccurrences(of: "/api/v1/", with: "")
            self.requests.append(path)
            self.onRequest(path)
            let (status, body) = self.replies[path] ?? (500, #"{"error":"No reply for \#(path)"}"#)
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: storeURL)
    }

    private func movie(_ film: Film) -> String {
        let date = film.date.map { "\"\($0)\"" } ?? "null"
        return #"{"id":\#(film.id),"tmdbId":\#(film.id),"title":"\#(film.title)","releaseDate":\#(date),"#
            + #""posterPath":null,"overview":null}"#
    }

    /// The person's second circle, in which they are Mum.
    private struct Family {
        var friends = ["Jo", "Lee"]
        var shared: [(Film, [String])] = []
        var known: Set<Int> = []
        var countsHorror = false
        var name = "Family"
    }

    /// `circle` holds the friends' names, or nil for no circle.
    private func stub(
        circle: [String]?, shared: [(Film, [String])] = [], known: Set<Int> = [], own: [Film] = [], horror: [Film] = [],
        countsHorror: Bool = false, family: Family? = nil
    ) {
        var circles: [(id: String, crew: Family)] = []
        if let circle {
            circles.append(("c1", Family(friends: circle, shared: shared, known: known, countsHorror: countsHorror, name: "Friday Crew")))
        }
        if let family { circles.append(("c2", family)) }
        let bodies = circles.map { id, crew in
            let you = id == "c1" ? "Ana" : "Mum"
            let members = ([you] + crew.friends).map { #"{"id":"\#(id)-\#($0)","name":"\#($0)","isYou":\#($0 == you)}"# }
            replies["friends/circles/\(id)/lists"] = (200, #"{"lists":[{"id":"h","name":"My Watchlist","counts":\#(crew.countsHorror)}]}"#)
            return #"{"id":"\#(id)","name":"\#(crew.name)","isInCharge":true,"members":[\#(members.joined(separator: ","))]}"#
        }
        replies["friends/circles"] = (200, #"{"circles":[\#(bodies.joined(separator: ","))]}"#)
        var films: [Film] = []
        for (film, _) in circles.flatMap(\.crew.shared) where !films.contains(where: { $0.id == film.id }) { films.append(film) }
        let movies = films.map { film in
            let entries = circles.flatMap { id, crew in
                crew.shared.filter { $0.0.id == film.id }.map { _, names in
                    let ids = names.map { "\"\(id)-\($0)\"" }.joined(separator: ",")
                    return #"{"circleId":"\#(id)","alreadyKnown":\#(crew.known.contains(film.id)),"memberIds":[\#(ids)]}"#
                }
            }
            return #"{"movie":\#(movie(film)),"circles":[\#(entries.joined(separator: ","))]}"#
        }
        replies["friends/movies-by-circle"] = (200, #"{"movies":[\#(movies.joined(separator: ","))]}"#)

        let page = #""page":{"limit":100,"nextCursor":null}"#
        func list(_ id: String, _ kind: String, _ name: String) -> String {
            #"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","ownerUserId":"u","role":"owner","canEdit":true}"#
        }
        let lists = [("h", list("h", "shared", "My Watchlist"), horror), ("p", list("p", "personal", "Personal"), own)]
        replies["watchlists"] = (200, #"{"watchlists":[\#(lists.map(\.1).joined(separator: ","))],\#(page)}"#)
        for (id, list, films) in lists {
            let items = films.map { film in
                #"{"id":"i\#(film.id)","addedAt":"2026-12-01T00:00:00Z","#
                    + #""watchedAt":\#(film.watched ? #""2026-12-02T00:00:00Z""# : "null"),"movie":\#(movie(film))}"#
            }
            replies["watchlists/\(id)"] = (200, #"{"watchlist":\#(list),"items":[\#(items.joined(separator: ","))],\#(page)}"#)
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

    // MARK: - What friends want to see

    func testOneMovieIsSaidInOneSentence() async throws {
        stub(circle: ["Sam", "Priya", "Leo"], shared: [(dune, ["Sam", "Priya"])])

        let answer = try await friends.whatFriendsWant()

        XCTAssertEqual(answer.spoken, "Sam and Priya want to see Dune: Part Three too.")
        XCTAssertEqual(answer.lines, [.init(title: "Dune: Part Three", detail: "Sam, Priya")])
    }

    func testThreeMoviesAreSaidInTheAppsOrderAndMoreAreShown() async throws {
        let old = (3...7).map { (($0, "Old \($0)", "200\($0)-01-01", false) as Film, ["Leo"]) }
        stub(circle: ["Sam", "Leo"], shared: [(heat, ["Sam"])] + old + [(dune, ["Sam", "Leo"])])

        let answer = try await friends.whatFriendsWant()

        XCTAssertEqual(
            answer.spoken,
            "Your friends want to see 7 of the movies on your MovieCal lists. Sam and Leo want to see Dune: Part Three. "
                + "Leo wants to see Old 7. Leo wants to see Old 6. There are 4 more."
        )
        XCTAssertEqual(answer.lines.map(\.title), ["Dune: Part Three", "Old 7", "Old 6", "Old 5", "Old 4"])
        XCTAssertEqual(answer.hidden, 2)
    }

    func testManyNamesAreCutShortOutLoudButNotOnTheCard() async throws {
        let all = ["Sam", "Priya", "Leo", "Nina", "Max"]
        stub(circle: all, shared: [(dune, all), (heat, Array(all.prefix(4)))])

        let answer = try await friends.whatFriendsWant()

        XCTAssertEqual(
            answer.spoken,
            "Your friends want to see 2 of the movies on your MovieCal lists. "
                + "Everyone in your circle wants to see Dune: Part Three. Sam, Priya, and 2 others want to see Heat."
        )
        XCTAssertEqual(answer.lines.map(\.detail), ["Sam, Priya, Leo, Nina, Max", "Sam, Priya, Leo, Nina"])
    }

    func testSomeoneWhoJustLeftIsNotNamed() async throws {
        stub(circle: ["Sam"], shared: [(dune, ["Sam", "Gone"]), (heat, ["Gone"])])

        let answer = try await friends.whatFriendsWant()

        XCTAssertEqual(answer.spoken, "Sam wants to see Dune: Part Three too.")
        XCTAssertEqual(requests, ["friends/movies-by-circle", "friends/circles"], "The circle comes last, so it knows who left")
    }

    func testNoCircleAloneAndNothingSharedEachSaySo() async throws {
        stub(circle: nil)
        let none = "You’re not in a friends circle yet. You can start or join one on the Friends tab in MovieCal."
        var answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, none)
        answer = try await friends.whoWants(movieTitled: "Dune")
        XCTAssertEqual(answer.spoken, none)

        stub(circle: [])
        let alone = "It’s only you in your circle so far. You can invite friends on the Friends tab in MovieCal."
        answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, alone)
        answer = try await friends.whoWants(movieTitled: "Dune")
        XCTAssertEqual(answer.spoken, alone)

        stub(circle: ["Sam"])
        answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, "You and your friends don’t have a movie in common in MovieCal yet.")
        XCTAssertTrue(answer.lines.isEmpty)
    }

    // MARK: - Who wants to see a movie

    func testNamesEveryFriendWhoWantsTheMovie() async throws {
        let all = ["Sam", "Priya", "Leo", "Nina"]
        stub(circle: all, shared: [(dune, all), (heat, ["Sam"])], own: [dune, heat])

        var answer = try await friends.whoWants(movieTitled: "dune part three")
        XCTAssertEqual(answer.spoken, "Sam, Priya, Leo, and Nina want to see Dune: Part Three.")
        answer = try await friends.whoWants(movieTitled: "Heat")
        XCTAssertEqual(answer.spoken, "Sam wants to see Heat.")
    }

    func testNobodyElseAndWatchedSaySo() async throws {
        stub(circle: ["Sam"], own: [dune, (2, "Heat", "1995-12-15", true)])

        var answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
        XCTAssertEqual(answer.spoken, "Nobody else in your circle wants to see Dune: Part Three yet.")
        answer = try await friends.whoWants(movieTitled: "Heat")
        XCTAssertEqual(answer.spoken, "You’ve watched Heat, and MovieCal only compares movies you still want to see.")
    }

    func testSeveralMoviesWithOneTitleEachGetAnAnswerAndAYearPicksOne() async throws {
        let new: Film = (3, "Dune", "2021-09-15", false), old: Film = (4, "Dune", "1984-12-14", false)
        stub(circle: ["Sam", "Leo"], shared: [(new, ["Sam"])], own: [dune, new, old])

        var answer = try await friends.whoWants(movieTitled: "Dune")
        XCTAssertEqual(
            answer.spoken, "Sam wants to see Dune (2021). Nobody else in your circle wants to see Dune (1984) yet."
        )
        XCTAssertEqual(answer.lines.map(\.detail), ["Sam", "Nobody else yet"])
        answer = try await friends.whoWants(movieTitled: "Dune", year: 1984)
        XCTAssertEqual(answer.spoken, "Nobody else in your circle wants to see Dune yet.")
    }

    func testMoreMatchesThanAreSaidAreCounted() async throws {
        stub(circle: ["Sam"], own: (1...6).map { ($0, "Saw \($0)", nil, false) })

        let answer = try await friends.whoWants(movieTitled: "Saw")

        XCTAssertEqual(answer.lines.count, SiriWatchlistService.choiceLimit)
        XCTAssertEqual(answer.hidden, 2)
        XCTAssertTrue(answer.spoken.hasSuffix(" 2 more on your lists could fit that title."), answer.spoken)
    }

    /// The same answer whether or not a friend has it, even if a server mistake
    /// sent the name. A shared list that is off doesn't count, whatever it's called.
    func testAMovieOnNoListThatCountsRevealsNothing() async {
        for shared in [[], [(dune, ["Sam"])]] {
            stub(circle: ["Sam"], shared: shared, own: [heat], horror: [dune])
            await assertThrows(.notOnCountedLists) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
        }
        XCTAssertFalse(requests.contains("movies/search"))
        XCTAssertFalse(requests.contains("watchlists/h"))
    }

    // MARK: - Shared lists that count

    func testAMovieOnlyOnACountedListIsFound() async throws {
        let seen: Film = (3, "Alien", "1979-05-25", true)
        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], own: [heat], horror: [dune, heat, seen], countsHorror: true)

        var answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
        XCTAssertEqual(answer.spoken, "Sam wants to see Dune: Part Three.")
        answer = try await friends.whoWants(movieTitled: "Heat")
        XCTAssertEqual(answer.spoken, "Nobody else in your circle wants to see Heat yet.", "On both lists, said once")
        answer = try await friends.whoWants(movieTitled: "Alien")
        XCTAssertEqual(answer.spoken, "You’ve watched Alien, and MovieCal only compares movies you still want to see.")

        replies["watchlists/h"] = (404, #"{"error":"No."}"#)
        await assertThrows(.notOnCountedLists) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
    }

    func testMoviesAlreadyKnownAreLeftOutOfTheListButNamedWhenAsked() async throws {
        let both = [(dune, ["Sam"]), (heat, ["Sam"])]
        stub(circle: ["Sam"], shared: both, known: [1], own: [heat], horror: [dune], countsHorror: true)
        var answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, "Sam wants to see Heat too.")
        answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
        XCTAssertEqual(answer.spoken, "Sam wants to see Dune: Part Three.")

        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], known: [1])
        answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, "The movies you and your friends have in common are all on MovieCal lists you share.")
    }

    // MARK: - Several circles

    func testEachCircleIsNamedWithItsFriends() async throws {
        stub(
            circle: ["Sam", "Ben", "Leo"], shared: [(dune, ["Sam", "Ben"])], own: [dune],
            family: Family(shared: [(dune, ["Jo"])])
        )
        let said = "In Friday Crew, Sam and Ben want to see Dune: Part Three. In Family, Jo does."

        var answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, said)
        XCTAssertEqual(answer.lines, [.init(title: "Dune: Part Three", details: ["Friday Crew: Sam and Ben", "Family: Jo"])])
        answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
        XCTAssertEqual(answer.spoken, said)
        XCTAssertEqual(answer.lines, [.init(title: "Dune: Part Three", details: ["Friday Crew: Sam, Ben", "Family: Jo"])])
    }

    func testTheListOfMoviesMatchesTheFriendsTab() async throws {
        let crew = ["Sam", "Ben", "Leo", "Nina"]
        stub(
            circle: crew, shared: [(dune, crew), (heat, ["Sam"])], known: [2],
            family: Family(shared: [(dune, ["Jo", "Lee"]), (heat, ["Lee"])])
        )
        let answer = try await friends.whatFriendsWant()
        XCTAssertEqual(
            answer.spoken,
            "Your friends want to see 2 of the movies on your MovieCal lists. In Friday Crew, everyone wants to see "
                + "Dune: Part Three. In Family, Jo and Lee do. In Family, Lee wants to see Heat."
        )
        XCTAssertEqual(answer.lines.map(\.details), [["Friday Crew: Everyone", "Family: Everyone"], ["Family: Lee"]])

        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], known: [1], family: Family(shared: [(dune, ["Jo"])], known: [1]))
        let known = try await friends.whatFriendsWant().spoken
        XCTAssertEqual(known, "The movies you and your friends have in common are all on MovieCal lists you share.")
    }

    /// The same answer whether or not a friend in the other circle has it, even if a
    /// server mistake sent the name.
    func testAMovieThatCountsInOneCircleRevealsNothingAboutTheOther() async throws {
        for shared in [[], [(dune, ["Jo"])]] {
            stub(
                circle: ["Sam"], shared: [(dune, ["Sam"])], own: [heat], horror: [dune], countsHorror: true,
                family: Family(shared: shared)
            )
            var answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
            XCTAssertEqual(
                answer.spoken,
                "In Friday Crew, Sam wants to see Dune: Part Three. It isn’t on a list you compare with Family."
            )
            XCTAssertEqual(answer.lines.map(\.details), [["Friday Crew: Sam"]])

            stub(circle: ["Sam"], own: [heat], horror: [dune], countsHorror: true, family: Family(shared: shared))
            answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
            XCTAssertEqual(
                answer.spoken,
                "Nobody else in Friday Crew wants to see Dune: Part Three yet. It isn’t on a list you compare with Family."
            )
            XCTAssertEqual(answer.lines.map(\.detail), ["Friday Crew: Nobody else yet"])

            stub(circle: ["Sam"], own: [heat], horror: [dune], family: Family(shared: shared))
            await assertThrows(.notOnCountedLists) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
        }
    }

    func testAListThatCountsInBothIsReadOnceAndNobodyMeansBoth() async throws {
        stub(
            circle: ["Sam"], own: [heat], horror: [dune], countsHorror: true,
            family: Family(shared: [(dune, ["Jo"])], countsHorror: true)
        )
        var spoken = try await friends.whoWants(movieTitled: "Dune: Part Three").spoken
        XCTAssertEqual(spoken, "In Family, Jo wants to see Dune: Part Three.")
        XCTAssertEqual(requests.filter { $0 == "watchlists/h" }.count, 1)
        spoken = try await friends.whoWants(movieTitled: "Heat").spoken
        XCTAssertEqual(spoken, "Nobody else in your circles wants to see Heat yet.")
    }

    func testAloneMeansAloneInAllOfThem() async throws {
        stub(circle: [], family: Family(friends: []))
        let alone = "It’s only you in your circles so far. You can invite friends on the Friends tab in MovieCal."
        var spoken = try await friends.whatFriendsWant().spoken
        XCTAssertEqual(spoken, alone)
        spoken = try await friends.whoWants(movieTitled: "Dune").spoken
        XCTAssertEqual(spoken, alone)

        stub(circle: [], horror: [dune], family: Family(shared: [(dune, ["Jo"])], countsHorror: true))
        spoken = try await friends.whoWants(movieTitled: "Dune: Part Three").spoken
        XCTAssertEqual(spoken, "In Family, Jo wants to see Dune: Part Three.", "Nobody to compare with in the other")
    }

    func testSomeoneElseSigningInWhileTheSecondCircleIsReadGetsNoAnswer() async {
        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], own: [dune], family: Family(shared: [(dune, ["Jo"])]))
        onRequest = { [authClient] in
            if $0 == "friends/circles/c2/lists" { authClient!.emit(.signedIn, session: MockSupabaseAuthClient.makeSession()) }
        }
        await assertThrows(.serverTrouble) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
    }

    /// Rows with a line for each circle take more room, so fewer are shown.
    func testManyCirclesStillFitTheCard() async throws {
        let films = (1...5).map { ($0, "The Lord of the Rings: The Fellowship of the Ring", nil, false) as Film }
        stub(circle: ["Sam"], shared: films.map { ($0, ["Sam"]) }, family: Family(shared: films.map { ($0, ["Jo"]) }))
        let two = try await friends.whatFriendsWant()
        XCTAssertEqual(two.lines.count, 5)

        let circles = (1...10).map {
            #"{"id":"\#($0)","name":"Circle \#($0)","isInCharge":false,"members":["#
                + #"{"id":"me","name":"Ana","isYou":true},{"id":"s","name":"Sam","isYou":false}]}"#
        }
        let shares = (1...10).map { #"{"circleId":"\#($0)","memberIds":["s"],"alreadyKnown":false}"# }.joined(separator: ",")
        replies["friends/circles"] = (200, #"{"circles":[\#(circles.joined(separator: ","))]}"#)
        replies["friends/movies-by-circle"] = (200, #"{"movies":["#
            + films.map { #"{"movie":\#(movie($0)),"circles":[\#(shares)]}"# }.joined(separator: ",") + "]}")
        let many = try await friends.whatFriendsWant()
        XCTAssertEqual(many.lines.map(\.details.count), [10])
        XCTAssertEqual(many.hidden, 4)
        XCTAssertTrue(many.spoken.contains("In Circle 3, Sam does. So do friends in 7 more circles."), many.spoken)

        for answer in [two, many] {
            let card = AnswerCard(answer: answer).frame(width: 340)
            XCTAssertLessThanOrEqual(try XCTUnwrap(ImageRenderer(content: card).uiImage).size.height, 400)
        }
    }

    // MARK: - Accounts and trouble

    func testSomeoneElseSigningInMeanwhileGetsNoAnswer() async {
        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], own: [dune])
        let first = authClient.currentSession
        for path in ["friends/movies-by-circle", "friends/circles"] {
            authClient.emit(.signedIn, session: first)
            onRequest = { [authClient] in
                if $0 == path { authClient!.emit(.signedIn, session: MockSupabaseAuthClient.makeSession()) }
            }
            await assertThrows(.serverTrouble) { _ = try await self.friends.whatFriendsWant() }
            authClient.emit(.signedIn, session: first)
            await assertThrows(.serverTrouble) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
        }
        authClient.emit(.signedIn, session: first)
        onRequest = { [authClient] _ in authClient!.emit(.signedOut, session: nil) }
        await assertThrows(.signedOut) { _ = try await self.friends.whatFriendsWant() }
    }

    func testFailuresSaySo() async {
        for path in ["friends/movies-by-circle", "friends/circles", "friends/circles/c1/lists", "watchlists", "watchlists/p"] {
            stub(circle: ["Sam"], shared: [(dune, ["Sam"])], own: [dune])
            replies[path] = (500, #"{"error":"No."}"#)
            await assertThrows(.serverTrouble) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
        }
        replies["friends/circles"] = (500, #"{"error":"No."}"#)
        await assertThrows(.serverTrouble) { _ = try await self.friends.whatFriendsWant() }
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await assertThrows(.offline) { _ = try await self.friends.whatFriendsWant() }
    }

    func testSignedOutAsksForNothing() async {
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut) { _ = try await self.friends.whatFriendsWant() }
        await assertThrows(.signedOut) { _ = try await self.friends.whoWants(movieTitled: "Dune") }
        opener.openFriends()

        XCTAssertTrue(requests.isEmpty)
        XCTAssertEqual(navigator.arrivals, 0)
    }

    // MARK: - The actions

    func testOpensTheFriendsTab() {
        navigator.isShowingSettings = true
        opener.openFriends()

        XCTAssertEqual(navigator.tab, .friends)
        XCTAssertEqual(navigator.arrivals, 1)
        XCTAssertFalse(navigator.isShowingSettings)
        XCTAssertEqual(navigator.friendsOpenings, 1)
        navigator.makeWayForInvite()
        XCTAssertEqual(navigator.friendsOpenings, 1, "An invite leaves the tab's page alone")
    }

    func testEveryActionNeedsAnUnlockedPhone() {
        XCTAssertEqual(WhatFriendsWantToSeeIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        XCTAssertEqual(WhoWantsToSeeMovieIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        XCTAssertEqual(OpenFriendsIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
    }

    /// Apple allows ten.
    func testThereAreNoMoreSetPhrasesThanAppleAllows() {
        XCTAssertLessThanOrEqual(MoviecalShortcuts.appShortcuts.count, 10)
    }

    /// Apple's limit for a view in Siri is 400 points, at the normal text size.
    func testTheCardIsShortEnoughForSiri() throws {
        let names = Array(repeating: "Bartholomew", count: 19).joined(separator: ", ")
        let line = SiriAnswer.Line(title: "The Lord of the Rings: The Fellowship of the Ring", detail: names)
        let card = AnswerCard(answer: SiriAnswer(
            spoken: "", heading: "Friends want to see these too",
            lines: Array(repeating: line, count: SiriFriendsService.cardLimit), hidden: 12, putsDetailsBelow: true
        )).frame(width: 340)

        XCTAssertLessThanOrEqual(try XCTUnwrap(ImageRenderer(content: card).uiImage).size.height, 400)
    }
}
