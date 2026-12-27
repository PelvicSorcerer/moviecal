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

    /// `circle` holds the friends' names, or nil for no circle.
    private func stub(
        circle: [String]?, shared: [(Film, [String])] = [], known: Set<Int> = [], own: [Film] = [], horror: [Film] = [],
        countsHorror: Bool = false
    ) {
        let members = (["Ana"] + (circle ?? [])).map { #"{"id":"id-\#($0)","name":"\#($0)","isYou":\#($0 == "Ana")}"# }
        let body = #"{"name":"Friday Crew","isInCharge":true,"members":[\#(members.joined(separator: ","))]}"#
        replies["friends"] = (200, #"{"circle":\#(circle == nil ? "null" : body)}"#)
        let movies = shared.map { film, names in
            #"{"movie":\#(movie(film)),"alreadyKnown":\#(known.contains(film.id)),"memberIds":[\#(names.map { "\"id-\($0)\"" }.joined(separator: ","))]}"#
        }
        replies["friends/movies"] = (200, #"{"movies":[\#(movies.joined(separator: ","))]}"#)

        replies["friends/lists"] = (200, #"{"lists":[{"id":"h","name":"My Watchlist","counts":\#(countsHorror)}]}"#)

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
        XCTAssertEqual(requests, ["friends/movies", "friends"], "The circle comes last, so it knows who left")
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
        stub(
            circle: ["Sam"], shared: [(dune, ["Sam"]), (heat, ["Sam"])], known: [1], own: [heat], horror: [dune],
            countsHorror: true
        )
        var answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, "Sam wants to see Heat too.")
        answer = try await friends.whoWants(movieTitled: "Dune: Part Three")
        XCTAssertEqual(answer.spoken, "Sam wants to see Dune: Part Three.")

        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], known: [1])
        answer = try await friends.whatFriendsWant()
        XCTAssertEqual(answer.spoken, "The movies you and your friends have in common are all on MovieCal lists you share.")
    }

    // MARK: - Accounts and trouble

    func testSomeoneElseSigningInMeanwhileGetsNoAnswer() async {
        stub(circle: ["Sam"], shared: [(dune, ["Sam"])], own: [dune])
        let first = authClient.currentSession
        for path in ["friends/movies", "friends"] {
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
        for path in ["friends/movies", "friends", "friends/lists", "watchlists", "watchlists/p"] {
            stub(circle: ["Sam"], shared: [(dune, ["Sam"])], own: [dune])
            replies[path] = (500, #"{"error":"No."}"#)
            await assertThrows(.serverTrouble) { _ = try await self.friends.whoWants(movieTitled: "Dune: Part Three") }
        }
        replies["friends"] = (500, #"{"error":"No."}"#)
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
