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
            server.refusals["POST "] = (status, body)
            let problem = await viewModel.start(name: "Film Club", memberName: "Ana")
            XCTAssertEqual(problem, expected)
            XCTAssertEqual(viewModel.state, .noCircle)
        }
    }

    func testStartingWhileInACircleElsewhereShowsThatCircle() async {
        let server = FakeCircleServer()
        let viewModel = await loaded(server)
        server.members = ["Sam", "Ana"]
        server.refusals["POST "] = (409, FakeCircleServer.refusal("already_in_circle"))
        let problem = await viewModel.start(name: "Film Club", memberName: "Ana")
        XCTAssertEqual(problem, "You’re already in a circle. To start or join another, leave that one first.")
        XCTAssertEqual(viewModel.circle?.name, "Friday Crew")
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
