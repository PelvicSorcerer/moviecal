import SwiftUI
import XCTest
@testable import Moviecal

/// Siri's two actions for tonight's vote, against pretend shared lists. The person
/// is Ana.
@MainActor
final class SiriVoteServiceTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var apiClient: APIClient!
    private var navigator: AppNavigator!
    private var votes: TonightsVotes!
    private var service: SiriVoteService!
    /// Each shared list's vote, by the list's ID.
    private var servers: [(id: String, name: String, vote: FakeVoteServer)] = []
    /// Everything asked for, as in "GET s1/vote".
    private var requests: [String] = []
    private var isOffline = false
    private var now = FakeVoteServer.evening
    /// Runs before a request is answered.
    private var onRequest: (String) -> Void = { _ in }

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        apiClient = FakeImportServer.makeClient()
        navigator = AppNavigator()
        votes = TonightsVotes(apiClient: apiClient, now: { [unowned self] in now })
        service = SiriVoteService(
            apiClient: apiClient, watchlist: SiriWatchlistService(apiClient: apiClient, authClient: authClient),
            navigator: navigator, votes: votes, now: { [unowned self] in now }
        )
        servers = []
        requests = []
        isOffline = false
        now = FakeVoteServer.evening
        onRequest = { _ in }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
    }

    private func summary(_ id: String, _ name: String, _ kind: WatchlistSummary.Kind = .shared) -> WatchlistSummary {
        WatchlistSummary(id: id, kind: kind, name: name, ownerUserId: "u", role: .owner, canEdit: true)
    }

    /// Shared lists called s1, s2 and so on, beside the person's own, p.
    @discardableResult
    private func share(_ names: String...) -> [FakeVoteServer] {
        servers = names.enumerated().map { ("s\($0.offset + 1)", $0.element, FakeVoteServer()) }
        var handlers: [String: (URLRequest) throws -> (HTTPURLResponse, Data)] = [:]
        for server in servers {
            server.vote.start()
            handlers[server.id] = MockURLProtocol.requestHandler
        }
        let lists = ([("p", "personal", "Personal")] + servers.map { ($0.id, "shared", $0.name) }).map {
            #"{"id":"\#($0.0)","kind":"\#($0.1)","name":"\#($0.2)","ownerUserId":"u","role":"owner","canEdit":true}"#
        }
        MockURLProtocol.requestHandler = { [unowned self] request in
            let path = request.url!.path.replacingOccurrences(of: "/api/v1/watchlists", with: "")
            requests.append("\(request.httpMethod!) \(path.dropFirst())")
            onRequest(path)
            if isOffline { throw URLError(.notConnectedToInternet) }
            guard let id = path.split(separator: "/").first.map(String.init) else {
                let body = #"{"watchlists":[\#(lists.joined(separator: ","))],"page":{"limit":50,"nextCursor":null}}"#
                return (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
            }
            // Every pretend vote is about a list called s1.
            var request = request
            request.url = URL(string: request.url!.absoluteString.replacingOccurrences(of: "/\(id)/", with: "/s1/"))
            return try handlers[id]!(request)
        }
        return servers.map(\.vote)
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

    // MARK: - Opening the vote

    func testTheOnlyListThatCanVoteOpensWithoutAQuestion() async throws {
        let lists = share("Movie Night", "Just Me")
        lists[1].people = [("me", "Ana")]

        let opening = try await service.openVote()

        XCTAssertEqual(opening, .opened(summary("s1", "Movie Night")))
        XCTAssertEqual(navigator.tab, .watchlist)
        var path = NavigationPath([summary("s1", "Movie Night")])
        path.append(VoteOpening(list: summary("s1", "Movie Night")))
        XCTAssertEqual(navigator.watchlistPath, path)
    }

    func testSeveralListsAreAskedAboutAndTheAnswerOpens() async throws {
        share("Movie Night", "Horror")

        let opening = try await service.openVote()
        XCTAssertEqual(opening, .ask(among: [summary("s1", "Movie Night"), summary("s2", "Horror")]))
        XCTAssertTrue(navigator.watchlistPath.isEmpty, "Nothing opens before the answer")

        let answered = try await service.openVote(listID: "s2")
        XCTAssertEqual(answered, .opened(summary("s2", "Horror")))
        XCTAssertEqual(navigator.watchlistPath.count, 2)
    }

    func testOpeningNeverStartsAVoteOrChangesOne() async throws {
        let lists = share("Movie Night")
        _ = try await service.openVote()
        XCTAssertNil(lists[0].voteId)
        lists[0].open()
        _ = try await service.openVote()
        XCTAssertEqual(requests.filter { !$0.hasPrefix("GET ") }, [])
    }

    func testListsThatCannotVoteSaySo() async {
        share()
        await assertThrows(.noListToVoteOn) { _ = try await service.openVote() }
        await assertThrows(.noListToVoteOn) { _ = try await service.whatWasPicked() }

        let lists = share("Just Me")
        lists[0].people = [("me", "Ana")]
        await assertThrows(.noListToVoteOn) { _ = try await service.openVote() }
        await assertThrows(.nobodyToVoteWith) { _ = try await service.openVote(listID: "s1") }
        await assertThrows(.voteNeedsSharedList) { _ = try await service.openVote(listID: "p") }
        await assertThrows(.voteNeedsSharedList) { _ = try await service.whatWasPicked(listID: "p") }
        await assertThrows(.listUnavailable) { _ = try await service.openVote(listID: "gone") }
        XCTAssertTrue(navigator.watchlistPath.isEmpty)
    }

    func testMyWatchlistHasNoVoteToOpen() {
        navigator.tab = .search
        navigator.openVote(on: summary("p", "Personal", .personal))
        XCTAssertTrue(navigator.watchlistPath.isEmpty)
        XCTAssertEqual(navigator.tab, .search)
    }

    // MARK: - What was picked

    private func assertAnswer(
        _ spoken: String, _ lines: [SiriAnswer.Line] = [], listID: String? = nil,
        file: StaticString = #filePath, line: UInt = #line
    ) async throws {
        let answer = try await service.whatWasPicked(listID: listID)
        XCTAssertEqual(answer.spoken, spoken, file: file, line: line)
        XCTAssertEqual(answer.lines, lines, file: file, line: line)
    }

    func testEachStepOfAVote() async throws {
        let vote = share("Movie Night")[0]
        vote.people = [("me", "Ana"), ("sam", "Sam"), ("jo", nil)]
        let open = "The vote on the list Movie Night is open, and "
        try await assertAnswer("Nothing is picked for tonight on the list Movie Night yet.")

        vote.open(["me", "sam", "jo"])
        try await assertAnswer(open + "3 people still have to answer, including you.")
        vote.finish("sam", ["no", "yes"])
        vote.finish("jo", ["yes", "yes"])
        try await assertAnswer(open + "only you still have to answer.")

        vote.open(["me", "sam", "jo"])
        vote.finish("me", ["no", "yes"])
        try await assertAnswer(open + "2 people still have to answer.")
        vote.finish("sam", ["yes", "yes"])
        try await assertAnswer(open + "1 person still has to answer.")

        vote.finish("jo", ["yes", "fine"])
        try await assertAnswer(
            "Everyone has voted on the list Movie Night. The best match is Alien, but nobody has picked it yet.",
            [.init(title: "Alien", detail: "Best match · Movie Night")]
        )

        _ = try await apiClient.setPick(0, on: "s1")
        let picked = "Tonight’s pick on the list Movie Night is Heat."
        let line = SiriAnswer.Line(title: "Heat", detail: "Tonight’s pick · Movie Night")
        try await assertAnswer(picked, [line])
        vote.more()
        try await assertAnswer(
            picked + " The vote is open again, and 3 people still have to answer, including you.", [line]
        )
        vote.end()
        try await assertAnswer(picked, [line])
    }

    func testNothingSuitsEveryone() async throws {
        let vote = share("Movie Night")[0]
        vote.open()
        vote.finish("me", ["yes", "no"])
        vote.finish("sam", ["no", "yes"])
        try await assertAnswer(
            "Everyone has voted on the list Movie Night, but nothing suits everyone. You can try more movies in the app."
        )
    }

    func testSomeoneWhoWasNotAskedHearsNoResult() async throws {
        let vote = share("Movie Night")[0]
        vote.people.append(("jo", "Jo"))
        vote.open(["sam", "jo"])
        let open = "The vote on the list Movie Night is open, and "
        try await assertAnswer(open + "2 people still have to answer. You weren’t asked this time.")
        vote.finish("sam", ["yes", "yes"])
        vote.finish("jo", ["yes", "yes"])
        try await assertAnswer(open + "everyone has answered. You weren’t asked this time.")
    }

    /// No name, answer or count of answers, whatever the vote has come to.
    func testNoAnswerTellsWhoOrHowPeopleVoted() async throws {
        let vote = share("Movie Night")[0]
        for given in [["yes", "yes"], ["fine", "no"], ["no", "no"]] {
            vote.open()
            for person in [nil, "me", "sam"] {
                if let person { vote.finish(person, given) }
                let answer = try await service.whatWasPicked()
                let said = ([answer.spoken, answer.heading] + answer.lines.flatMap { [$0.title, $0.detail] }).joined(separator: " ")
                for secret in ["Sam", "Ana", "said", "fine", "Not Tonight", "turned"] {
                    XCTAssertFalse(said.contains(secret), "\(secret) in: \(said)")
                }
                if person != "sam" { XCTAssertFalse(said.contains("Heat") || said.contains("Alien"), said) }
            }
        }
    }

    func testWithoutAListEveryOneWithSomethingForTonightIsTold() async throws {
        let lists = share("Movie Night", "Quiet", "Horror")
        try await assertAnswer("Nothing is picked for tonight on your shared MovieCal lists yet.")
        lists[0].open()
        _ = try await apiClient.setPick(2, on: "s3")
        let horror = "Tonight’s pick on the list Horror is Dune."
        let line = SiriAnswer.Line(title: "Dune", detail: "Tonight’s pick · Horror")
        try await assertAnswer(
            "The vote on the list Movie Night is open, and 2 people still have to answer, including you. \(horror)", [line]
        )
        try await assertAnswer(horror, [line], listID: "s3")
        try await assertAnswer("Nothing is picked for tonight on the list Quiet yet.", listID: "s2")

        lists[0].isGone = true
        try await assertAnswer(horror, [line])
        await assertThrows(.listUnavailable) { _ = try await service.whatWasPicked(listID: "s1") }
    }

    func testOnlyThreeListsAreToldInFull() async throws {
        share("A", "B", "C", "D").forEach { $0.open() }
        let answer = try await service.whatWasPicked()
        XCTAssertFalse(answer.spoken.contains("the list D"))
        XCTAssertTrue(answer.spoken.hasSuffix(" There’s something for tonight on 1 more list."), answer.spoken)
    }

    func testAVoteOnThisPhone() async throws {
        share("Movie Night")
        let tonight = votes.vote(on: summary("s1", "Movie Night"))!
        await tonight.load()
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: true)
        try await assertAnswer("You’re still voting on this phone for the list Movie Night.")
        for _ in 0..<2 {
            tonight.takePhone()
            tonight.answer(.fine)
            tonight.answer(.yes)
        }
        try await assertAnswer(
            "Everyone has voted on the list Movie Night. The best match is Alien, but nobody has picked it yet.",
            [.init(title: "Alien", detail: "Best match · Movie Night")]
        )
    }

    // MARK: - At a theater

    private static let ranOut = "The last showing of every movie in the vote on the list Movie Night has started. "
        + "You can start another vote in the app."

    func testAMovieWhoseLastShowingStartedIsNotTheBestMatch() async throws {
        let vote = share("Movie Night")[0]
        vote.theaterZip = "72712"
        vote.open()
        vote.finish("me", ["fine", "yes"])
        vote.finish("sam", ["yes", "yes"])
        func best(_ title: String) async throws {
            try await assertAnswer(
                "Everyone has voted on the list Movie Night. The best match is \(title), but nobody has picked it yet.",
                [.init(title: title, detail: "Best match · Movie Night")]
            )
        }
        try await best("Alien")
        now += 120 * 60
        try await best("Heat")
        now += 45 * 60
        try await assertAnswer(Self.ranOut)
    }

    func testAnOpenVoteWithNothingLeftIsNotWaitingForAnyone() async throws {
        let vote = share("Movie Night")[0]
        vote.people.append(("jo", "Jo"))
        vote.theaterZip = "72712"
        vote.open()
        now += 165 * 60
        try await assertAnswer(Self.ranOut)

        // Someone who wasn't asked gets no movies, which says nothing about showings.
        vote.open(["sam", "jo"])
        try await assertAnswer(
            "The vote on the list Movie Night is open, and 2 people still have to answer. You weren’t asked this time."
        )
    }

    func testAVoteForATheaterOnThisPhone() async throws {
        share("Movie Night")
        let tonight = votes.vote(on: summary("s1", "Movie Night"))!
        await tonight.load()
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: true, near: "72712")
        for _ in 0..<2 {
            tonight.takePhone()
            tonight.answer(.fine)
            tonight.answer(.yes)
        }
        // No screen of the vote is open, so nothing there has left the movie out.
        now += 120 * 60
        try await assertAnswer(
            "Everyone has voted on the list Movie Night. The best match is Heat, but nobody has picked it yet.",
            [.init(title: "Heat", detail: "Best match · Movie Night")]
        )
        now += 45 * 60
        try await assertAnswer(Self.ranOut)
    }

    // MARK: - When it can't answer

    func testSignedOutOfflineAndALockedPhone() async {
        share("Movie Night")
        isOffline = true
        await assertThrows(.offline) { _ = try await service.openVote() }
        await assertThrows(.offline) { _ = try await service.whatWasPicked() }
        // Lost only after the lists were read.
        onRequest = { [unowned self] in if $0.contains("/s1/") { isOffline = true } }
        isOffline = false
        await assertThrows(.offline) { _ = try await service.openVote() }
        isOffline = false
        await assertThrows(.offline) { _ = try await service.whatWasPicked() }

        authClient.emit(.signedOut, session: nil)
        requests = []
        XCTAssertFalse(service.isSignedIn)
        await assertThrows(.signedOut) { _ = try await service.openVote() }
        await assertThrows(.signedOut) { _ = try await service.whatWasPicked() }
        XCTAssertEqual(requests, [])
        XCTAssertTrue(navigator.watchlistPath.isEmpty)

        XCTAssertEqual(PickForTonightIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        XCTAssertEqual(WhatDidWePickIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
    }

    func testAnAnswerReadForAnotherAccountIsDropped() async {
        share("Movie Night")[0].open()
        onRequest = { [unowned self] path in
            if path.hasSuffix("/vote") || path.hasSuffix("/people") { authClient.emit(.signedOut, session: nil) }
        }
        await assertThrows(.serverTrouble) { _ = try await service.whatWasPicked() }
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        await assertThrows(.serverTrouble) { _ = try await service.openVote() }
        XCTAssertTrue(navigator.watchlistPath.isEmpty)
    }
}
