import XCTest
@testable import Moviecal

@MainActor
final class FriendsViewModelTests: XCTestCase {
    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
    }

    private func loaded(_ server: FakeCircleServer) async -> FriendsViewModel {
        let viewModel = server.makeViewModel()
        await viewModel.load()
        return viewModel
    }

    private func names(_ viewModel: FriendsViewModel) -> [String]? {
        viewModel.circle?.members.map(\.name)
    }

    func testLoadsTheCircleOrNone() async {
        let none = await loaded(FakeCircleServer())
        XCTAssertEqual(none.state, .noCircle)
        XCTAssertNil(none.notice)

        let some = await loaded(FakeCircleServer(members: ["Ana", "Sam"]))
        XCTAssertEqual(some.circle, FriendCircle(id: "c1", name: "Friday Crew", isInCharge: true, members: [
            .init(id: "id-Ana", name: "Ana", isYou: true), .init(id: "id-Sam", name: "Sam", isYou: false),
        ]))
        XCTAssertEqual(some.circle?.you?.name, "Ana")
    }

    func testAFailedLoadCanBeTriedAgainAndKeepsWhatIsShown() async {
        let server = FakeCircleServer(members: ["Ana"])
        server.refusals["GET /circles"] = (500, "{}")
        let viewModel = await loaded(server)
        XCTAssertEqual(viewModel.state, .failed)

        server.refusals = [:]
        await viewModel.load()
        XCTAssertEqual(names(viewModel), ["Ana"])

        server.refusals["GET /circles"] = (500, "{}")
        await viewModel.load()
        XCTAssertEqual(names(viewModel), ["Ana"])
        XCTAssertEqual(viewModel.errorMessage, FriendsViewModel.refreshFailedMessage)
    }

    func testStartingACircle() async {
        let server = FakeCircleServer()
        let viewModel = await loaded(server)
        let problem = await viewModel.start(name: "Film Club", memberName: "Ana")
        XCTAssertNil(problem)
        XCTAssertEqual(server.bodies.last, ["name": "Film Club", "memberName": "Ana"])
        XCTAssertEqual(viewModel.circle?.name, "Film Club")
        XCTAssertFalse(viewModel.link(to: "c1").mayHaveBeenSent)
    }

    func testStartingSaysWhyItFailedAndChangesNothing() async {
        let server = FakeCircleServer()
        let viewModel = await loaded(server)
        for (status, body, expected) in [
            (500, "{}", "We couldn’t start your circle. Try again."),
            (400, FakeCircleServer.refusal("invalid_input"), "The server’s words."),
            (401, "{}", "Your session expired. Sign in again to continue."),
        ] {
            server.refusals["POST /circles"] = (status, body)
            let problem = await viewModel.start(name: "Film Club", memberName: "Ana")
            XCTAssertEqual(problem, expected)
            XCTAssertEqual(viewModel.state, .noCircle)
        }
    }

    func testChangingNames() async {
        let server = FakeCircleServer(members: ["Ana", "Sam"])
        let viewModel = await loaded(server)
        await viewModel.makeLink(to: "c1")
        let link = viewModel.link(to: "c1").invite

        let renamed = await viewModel.rename("c1", to: "Film Club")
        let changed = await viewModel.changeOwnName(in: "c1", to: "Anna")
        XCTAssertNil(renamed)
        XCTAssertNil(changed)
        XCTAssertEqual(viewModel.circle?.name, "Film Club")
        XCTAssertEqual(viewModel.circle?.you?.name, "Anna")
        XCTAssertNotNil(link)

        server.refusals = ["PATCH /circles/c1": (500, "{}"), "PATCH /circles/c1/me": (500, "{}")]
        let renameProblem = await viewModel.rename("c1", to: "Other")
        let changeProblem = await viewModel.changeOwnName(in: "c1", to: "Other")
        XCTAssertEqual(renameProblem, "We couldn’t rename the circle. Try again.")
        XCTAssertEqual(changeProblem, "We couldn’t change your name. Try again.")
        XCTAssertEqual(viewModel.circle?.name, "Film Club")
        XCTAssertEqual(viewModel.circle?.you?.name, "Anna")
    }

    func testMakingAndReplacingTheLink() async {
        let server = FakeCircleServer(members: ["Ana"])
        let viewModel = await loaded(server)
        XCTAssertTrue(viewModel.link(to: "c1").mayHaveBeenSent, "Another link may have been sent before the app opened.")
        await viewModel.makeLink(to: "c1")
        let first = viewModel.link(to: "c1").invite
        XCTAssertEqual(viewModel.notice, "Your invite link is ready.")
        XCTAssertEqual(first?.expiryText.contains("2027"), true)

        await viewModel.makeLink(to: "c1")
        XCTAssertNotNil(viewModel.link(to: "c1").invite)
        XCTAssertNotEqual(viewModel.link(to: "c1").invite, first)
        XCTAssertEqual(viewModel.notice, "Your new invite link is ready. The old one no longer works.")

        // The server said no, so the link still works.
        server.refusals["POST /circles/c1/invite"] = (500, "{}")
        await viewModel.makeLink(to: "c1")
        XCTAssertNotNil(viewModel.link(to: "c1").invite)
        XCTAssertEqual(viewModel.errorMessage, "We couldn’t make an invite link. Try again.")

        // The reply was lost, so it may not.
        server.refusals = [:]
        server.lostReplies = ["POST /circles/c1/invite"]
        await viewModel.makeLink(to: "c1")
        XCTAssertNil(viewModel.link(to: "c1").invite)
        XCTAssertEqual(viewModel.errorMessage?.hasSuffix(FriendsViewModel.deadLinkNote), true)
        XCTAssertNil(viewModel.activity(in: "c1"))
    }

    func testRemovingSomeoneTakesTheNewLink() async throws {
        let server = FakeCircleServer(members: ["Ana", "Sam", "Leo"])
        let viewModel = await loaded(server)
        let people = try XCTUnwrap(viewModel.circle?.members)
        await viewModel.remove(people[0], from: "c1")
        XCTAssertFalse(server.requests.contains { $0.hasPrefix("DELETE") }, "You leave, you don’t remove yourself.")

        await viewModel.remove(people[1], from: "c1")
        XCTAssertEqual(names(viewModel), ["Ana", "Leo"])
        XCTAssertEqual(viewModel.notice, "Sam is no longer in the circle.")
        XCTAssertFalse(viewModel.link(to: "c1").mayHaveBeenSent)

        await viewModel.makeLink(to: "c1")
        let old = viewModel.link(to: "c1").invite
        await viewModel.remove(people[2], from: "c1")
        XCTAssertNotNil(viewModel.link(to: "c1").invite)
        XCTAssertNotEqual(viewModel.link(to: "c1").invite, old)
        XCTAssertEqual(viewModel.notice?.contains("the old one no longer works"), true)
    }

    func testAFailedRemoval() async throws {
        let server = FakeCircleServer(members: ["Ana", "Sam"])
        let viewModel = await loaded(server)
        let sam = try XCTUnwrap(viewModel.circle?.members.last)
        await viewModel.makeLink(to: "c1")
        server.refusals["DELETE /circles/c1/members/id-Sam"] = (500, "{}")
        await viewModel.remove(sam, from: "c1")
        XCTAssertEqual(names(viewModel), ["Ana", "Sam"])
        XCTAssertEqual(viewModel.errorMessage, "We couldn’t remove Sam. Try again." + FriendsViewModel.deadLinkNote)
        XCTAssertNil(viewModel.link(to: "c1").invite)

        // Removed, with the reply lost.
        server.refusals = [:]
        server.lostReplies = ["DELETE /circles/c1/members/id-Sam"]
        await viewModel.remove(sam, from: "c1")
        XCTAssertEqual(names(viewModel), ["Ana"])
        XCTAssertEqual(viewModel.notice, "Sam is no longer in the circle.")
        XCTAssertNil(viewModel.errorMessage)
    }

    func testLeaving() async {
        let server = FakeCircleServer(members: ["Ana", "Sam"])
        let viewModel = await loaded(server)
        await viewModel.makeLink(to: "c1")
        server.refusals["DELETE /circles/c1/me"] = (500, "{}")
        await viewModel.leave("c1")
        XCTAssertEqual(names(viewModel), ["Ana", "Sam"])
        XCTAssertEqual(viewModel.errorMessage, "We couldn’t take you out of the circle. Try again.")

        server.refusals = [:]
        await viewModel.leave("c1")
        XCTAssertEqual(viewModel.state, .noCircle)
        XCTAssertEqual(viewModel.notice, "You left Friday Crew.")
        XCTAssertNil(viewModel.link(to: "c1").invite)
        XCTAssertNil(viewModel.activity(in: "c1"))
    }

    func testSomeoneRemovedMeanwhileGetsAPlainMessage() async {
        let server = FakeCircleServer(members: ["Sam", "Ana"])
        let viewModel = await loaded(server)
        XCTAssertEqual(viewModel.circle?.isInCharge, false)
        server.members = nil
        await viewModel.load()
        XCTAssertEqual(viewModel.state, .noCircle)
        XCTAssertEqual(viewModel.notice, "You’re no longer in Friday Crew.")
        XCTAssertNil(viewModel.errorMessage)
        // Looking again doesn't take the message away.
        await viewModel.load()
        XCTAssertEqual(viewModel.notice, "You’re no longer in Friday Crew.")
    }

    func testSomeoneRemovedWhileChangingTheirName() async {
        let server = FakeCircleServer(members: ["Sam", "Ana"])
        let viewModel = await loaded(server)
        server.members = nil
        server.refusals["PATCH /circles/c1/me"] = (403, FakeCircleServer.refusal("access_denied"))
        let problem = await viewModel.changeOwnName(in: "c1", to: "Anna")
        XCTAssertEqual(problem, "You’re no longer in this circle.")
        XCTAssertEqual(viewModel.state, .noCircle)
    }

    func testSigningOutClearsEverything() async {
        let server = FakeCircleServer(members: ["Ana", "Sam"])
        let viewModel = await loaded(server)
        await viewModel.makeLink(to: "c1")
        // Signs out while a request runs: its answer belongs to the last person.
        MockURLProtocol.requestHandler = { request in
            DispatchQueue.main.sync { MainActor.assumeIsolated { viewModel.clear() } }
            return try server.handle(request)
        }
        await viewModel.load()
        assertCleared(viewModel)
        _ = await viewModel.start(name: "Film Club", memberName: "Ana")
        assertCleared(viewModel)
    }

    private func assertCleared(_ viewModel: FriendsViewModel, line: UInt = #line) {
        XCTAssertEqual(viewModel.state, .loading, line: line)
        XCTAssertNil(viewModel.link(to: "c1").invite, line: line)
        XCTAssertNil(viewModel.notice, line: line)
        XCTAssertNil(viewModel.errorMessage, line: line)
        XCTAssertTrue(viewModel.link(to: "c1").mayHaveBeenSent, line: line)
    }

    func testRepliesAreNotSavedInTheCache() async {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        let cache = URLCache(memoryCapacity: 1_000_000, diskCapacity: 10_000_000, directory: directory)
        MockURLProtocol.cacheStoragePolicy = .allowed
        defer {
            MockURLProtocol.cacheStoragePolicy = .notAllowed
            try? FileManager.default.removeItem(at: directory)
        }
        let server = FakeCircleServer(members: ["Ana"])
        var sent: URLRequest?
        MockURLProtocol.requestHandler = { sent = $0; return try server.handle($0) }
        let client = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: FixedAuthTokenProvider(accessToken: "token"),
            session: MockURLProtocol.makeSession(cache: cache)
        )
        let circles = try? await client.fetchCircles()
        XCTAssertEqual(circles?.count, 1)
        XCTAssertNil(sent.flatMap(cache.cachedResponse))
    }

    func testPrintingAnInviteShowsNoLink() throws {
        let invite = CircleInvite(inviteUrl: URL(string: FakeCircleServer.link)!, expiresAt: "soon")
        var dumped = ""
        dump(invite, to: &dumped)
        for text in ["\(invite)", String(reflecting: invite), dumped] { XCTAssertFalse(text.contains("made-up")) }
        XCTAssertEqual(invite.expiryText, "It works for seven days.")
    }
}

/// Someone in a circle who starts or joins another one.
@MainActor
final class AnotherCircleTests: XCTestCase {
    private let suite = "AnotherCircleTests"
    private let server = FakeCircleServer(members: ["Ana", "Leo"])
    private var viewModel: FriendsViewModel!

    override func setUp() async throws {
        server.name = "Book Club"
        server.lists = [("Ours", true)]
        // Every new circle starts with the shared lists off.
        for id in ["c2", "c3"] { server.common[id] = .init(lists: [("Ours", false)]) }
        viewModel = server.makeViewModel(defaults: try XCTUnwrap(UserDefaults(suiteName: suite)))
        await viewModel.load()
    }

    override func tearDown() async throws {
        // Lets the loads that joining begins end here, not in the next test.
        await viewModel.load()
        MockURLProtocol.requestHandler = nil
        UserDefaults().removePersistentDomain(forName: suite)
    }

    private var names: [String] { viewModel.circles.map(\.name) }

    private func start() async -> String? { await viewModel.start(name: " Film  Club ", memberName: "Anna") }

    /// Joins from a pasted link.
    private func join() async -> JoinCircleViewModel {
        let join = JoinCircleViewModel(friends: viewModel)
        join.text = FakeCircleServer.link
        await join.check()
        XCTAssertEqual(join.name, "", "No name is suggested, also not the one in another circle.")
        join.name = "Annie"
        _ = await join.join()
        return join
    }

    private func count(_ request: String) -> Int { server.requests.count { $0 == request } }

    func testStartingAndJoiningChangeNothingInTheFirst() async {
        let first = viewModel.circle("c1")
        await viewModel.makeLink(to: "c1")
        let link = viewModel.link(to: "c1")

        let problem = await viewModel.start(name: "Film Club", memberName: "Anna")
        XCTAssertNil(problem)
        XCTAssertEqual(viewModel.notice, "You started Film Club.")
        XCTAssertFalse(viewModel.link(to: "c2").mayHaveBeenSent)
        await viewModel.load()
        XCTAssertEqual(viewModel.circleToAskAboutLists?.id, "c2")

        _ = await join()
        XCTAssertEqual(viewModel.notice, "You’re in Friday Crew.")
        XCTAssertEqual(names, ["Book Club", "Film Club", "Friday Crew"])
        XCTAssertEqual(viewModel.circles.map { $0.you?.name }, ["Ana", "Anna", "Annie"])
        await viewModel.load()
        viewModel.lists["c2"]?.answer()
        XCTAssertEqual(viewModel.circleToAskAboutLists?.id, "c3")

        XCTAssertEqual(viewModel.circle("c1"), first)
        XCTAssertEqual(viewModel.link(to: "c1"), link)
        XCTAssertFalse(server.requests.contains("POST ") || server.requests.contains("POST /join"), "Those know one circle")
    }

    func testTheEleventhIsRefused() async {
        server.refusals["POST /circles"] = (409, FakeCircleServer.refusal("too_many_circles"))
        server.refusals["POST /circles/join"] = server.refusals["POST /circles"]
        // Joined on another phone.
        for number in 2...10 {
            server.circles.append(.init(id: "c\(number)", name: "Circle \(number)", you: "Ana", members: ["Ana"]))
        }
        let expected = "You’re in 10 circles, which is the most you can be in. To start or join another, leave one first."
        let problem = await start()
        XCTAssertEqual(problem, expected)
        XCTAssertEqual(viewModel.circles.count, FriendsViewModel.mostCircles)
        let join = await self.join()
        XCTAssertEqual(join.errorMessage, expected)
        XCTAssertEqual(viewModel.circles.count, FriendsViewModel.mostCircles)
    }

    func testALostAnswerAfterJoining() async {
        server.lostReplies = ["POST /circles/join"]
        let join = await self.join()
        XCTAssertNil(join.errorMessage)
        XCTAssertEqual(names, ["Book Club", "Friday Crew"])
        XCTAssertEqual(viewModel.notice, "You’re in Friday Crew.")
    }

    func testALostAnswerAfterJoiningShowsOnTheNextRefresh() async {
        server.lostReplies = ["POST /circles/join"]
        server.refusals["GET /circles"] = (500, "{}")
        let join = await self.join()
        XCTAssertEqual(join.errorMessage, "We couldn’t add you to this circle. Try again.")
        XCTAssertEqual(names, ["Book Club"])
        server.refusals = [:]
        await viewModel.load()
        XCTAssertEqual(names, ["Book Club", "Friday Crew"])
    }

    func testALostAnswerAfterStarting() async {
        server.lostReplies = ["POST /circles"]
        let problem = await viewModel.start(name: "Film Club", memberName: "Anna")
        XCTAssertNil(problem)
        XCTAssertEqual(names, ["Book Club", "Film Club"])
        XCTAssertFalse(viewModel.link(to: "c2").mayHaveBeenSent)
    }

    /// The circles can't be read either, so the person tries again.
    func testTryingAgainDoesNotStartTwo() async {
        // The server tidies the spaces.
        server.onRequest = { [server] in if $0 == "GET /circles", server.circles.count > 1 { server.circles[1].name = "Film Club" } }
        server.lostReplies = ["POST /circles"]
        server.refusals["GET /circles"] = (500, "{}")
        let problem = await start()
        XCTAssertEqual(problem, "We couldn’t start your circle. Try again.")
        // Still not known whether the first one is there.
        let again = await start()
        XCTAssertEqual(again, "We couldn’t start your circle. Try again.")
        XCTAssertEqual(count("POST /circles"), 1)
        server.refusals = [:]
        let second = await start()
        XCTAssertNil(second)
        XCTAssertEqual(names, ["Book Club", "Film Club"])
        XCTAssertEqual(count("POST /circles"), 1)
    }

    func testARefusedStartCanBeTriedAgain() async {
        server.refusals["POST /circles"] = (500, "{}")
        let problem = await start()
        XCTAssertEqual(problem, "We couldn’t start your circle. Try again.")
        server.refusals = [:]
        let second = await start()
        XCTAssertNil(second)
        XCTAssertEqual(viewModel.circles.count, 2)
    }

    func testALinkToOneOfTwoThatLookTheSameOpensNeither() async {
        server.circles = ["c1", "c2"].map { .init(id: $0, name: "Friday Crew", you: "Ana", members: ["Ana"]) }
        server.alreadyJoined = true
        let join = await self.join()
        XCTAssertEqual(viewModel.circles.count, 2)
        XCTAssertNil(join.circleToOpen)
        XCTAssertEqual(count("POST /circles/join"), 0)
    }
}
