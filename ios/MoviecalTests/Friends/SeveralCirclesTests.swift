import XCTest
@testable import Moviecal

/// Someone in two circles, in charge of both. What they do in one leaves the
/// other as it was.
@MainActor
final class SeveralCirclesTests: XCTestCase {
    private var server: FakeCircleServer!

    override func setUp() async throws {
        server = Self.makeServer()
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
    }

    private static func makeServer() -> FakeCircleServer {
        let server = FakeCircleServer()
        server.circles = [
            .init(id: "c1", name: "Friday Crew", you: "Ana", members: ["Ana", "Sam"]),
            .init(id: "c2", name: "Family", you: "Mum", members: ["Mum", "Jo", "Sam"]),
        ]
        return server
    }

    private func loaded() async -> FriendsViewModel {
        let viewModel = server.makeViewModel()
        await viewModel.load()
        return viewModel
    }

    private func names(_ viewModel: FriendsViewModel) -> [String] { viewModel.circles.map(\.name) }

    func testLoadsThemInTheOrderJoined() async {
        let viewModel = await loaded()
        XCTAssertEqual(names(viewModel), ["Friday Crew", "Family"])
        XCTAssertEqual(viewModel.circle?.id, "c1")
        XCTAssertEqual(viewModel.shared.memberships, ["c1": "id-Ana", "c2": "c2-Mum"])
    }

    func testChangesReachOnlyTheirCircle() async throws {
        let viewModel = await loaded()
        let first = viewModel.circle("c1")
        let renamed = await viewModel.rename("c2", to: "The Family")
        let changed = await viewModel.changeOwnName(in: "c2", to: "Anna")
        XCTAssertNil(renamed)
        XCTAssertNil(changed)
        let sam = try XCTUnwrap(viewModel.circle("c2")?.members.last)
        await viewModel.remove(sam, from: "c2")

        XCTAssertEqual(viewModel.circle("c2")?.name, "The Family")
        XCTAssertEqual(viewModel.circle("c2")?.members.map(\.name), ["Anna", "Jo"])
        XCTAssertEqual(viewModel.circle("c1"), first)
        XCTAssertEqual(server.circles[0].members, ["Ana", "Sam"])
        XCTAssertFalse(server.requests.contains { !$0.hasPrefix("GET") && $0.contains("c1") })
    }

    func testALinkBelongsToOneCircle() async throws {
        let viewModel = await loaded()
        await viewModel.makeLink(to: "c1")
        let first = try XCTUnwrap(viewModel.link(to: "c1").invite)
        XCTAssertEqual(viewModel.link(to: "c2"), .init())

        await viewModel.makeLink(to: "c2")
        let second = try XCTUnwrap(viewModel.link(to: "c2").invite)
        XCTAssertNotEqual(first, second)
        XCTAssertEqual(viewModel.link(to: "c1").invite, first)
        XCTAssertEqual(viewModel.notice(in: "c2"), "Your invite link is ready.", "It replaced no link")

        // A lost answer makes only that circle's link doubtful.
        server.lostReplies = ["POST /circles/c2/invite"]
        await viewModel.makeLink(to: "c2")
        XCTAssertNil(viewModel.link(to: "c2").invite)
        XCTAssertEqual(viewModel.link(to: "c1").invite, first)

        await viewModel.leave("c2")
        XCTAssertEqual(viewModel.link(to: "c1").invite, first)
    }

    func testMessagesSayWhichCircleTheyAreAbout() async {
        let viewModel = await loaded()
        await viewModel.makeLink(to: "c2")
        XCTAssertEqual(viewModel.notice, "Family: Your invite link is ready.")
        XCTAssertEqual(viewModel.notice(in: "c2"), "Your invite link is ready.")
        XCTAssertNil(viewModel.notice(in: "c1"))

        server.refusals["POST /circles/c2/invite"] = (500, "{}")
        await viewModel.makeLink(to: "c2")
        XCTAssertEqual(viewModel.errorMessage, "Family: We couldn’t make an invite link. Try again.")
        XCTAssertNil(viewModel.errorMessage(in: "c1"))

        server.refusals["GET /circles"] = (500, "{}")
        await viewModel.load()
        XCTAssertEqual(viewModel.errorMessage, FriendsViewModel.refreshFailedMessage)
        XCTAssertEqual(viewModel.errorMessage(in: "c1"), FriendsViewModel.refreshFailedMessage)
    }

    func testLeavingOneKeepsTheOther() async {
        let viewModel = await loaded()
        await viewModel.leave("c1")
        XCTAssertEqual(names(viewModel), ["Family"])
        XCTAssertEqual(viewModel.notice, "You left Friday Crew.")
        XCTAssertEqual(viewModel.notice(in: "c2"), "You left Friday Crew.")
        XCTAssertEqual(viewModel.circle?.id, "c2", "The next one is now the first")
        XCTAssertEqual(viewModel.shared.memberships, ["c2": "c2-Mum"])

        await viewModel.leave("c2")
        XCTAssertEqual(viewModel.state, .noCircle)
        XCTAssertEqual(viewModel.notice, "You left Family.")
    }

    func testLostAnswers() async throws {
        server.lostReplies = ["DELETE /circles/c2/members/c2-Sam", "DELETE /circles/c2/me"]
        let viewModel = await loaded()
        await viewModel.makeLink(to: "c1")
        let first = (viewModel.circle("c1"), viewModel.link(to: "c1"))

        let sam = try XCTUnwrap(viewModel.circle("c2")?.members.last)
        await viewModel.remove(sam, from: "c2")
        XCTAssertEqual(viewModel.circle("c2")?.members.map(\.name), ["Mum", "Jo"])
        XCTAssertEqual(viewModel.notice(in: "c2"), "Sam is no longer in the circle.")

        await viewModel.leave("c2")
        XCTAssertEqual(names(viewModel), ["Friday Crew"])
        XCTAssertEqual(viewModel.notice, "You’re no longer in Family.")
        XCTAssertNil(viewModel.errorMessage)
        XCTAssertEqual(viewModel.circle("c1"), first.0)
        XCTAssertEqual(viewModel.link(to: "c1"), first.1)
    }

    func testACircleThatIsGoneIsNamed() async {
        // Shared with someone whose name isn't known, which reads the circles twice.
        server.movies = [1: ["Nobody"]]
        let viewModel = await loaded()
        server.circles.removeLast()
        await viewModel.load()
        XCTAssertEqual(names(viewModel), ["Friday Crew"])
        XCTAssertEqual(viewModel.notice, "You’re no longer in Family.")
        await viewModel.load()
        XCTAssertNil(viewModel.notice)
    }

    func testBeingTakenOutOfOneWhileRenamingIt() async {
        let viewModel = await loaded()
        server.circles.removeLast()
        server.refusals["PATCH /circles/c2"] = (403, FakeCircleServer.refusal("access_denied"))
        let problem = await viewModel.rename("c2", to: "Us")
        XCTAssertEqual(problem, "You’re no longer in this circle.")
        XCTAssertEqual(names(viewModel), ["Friday Crew"])
    }

    /// The circles are read while the person leaves one, and that answer still
    /// has it, but comes last.
    func testAnOlderAnswerDoesNotBringACircleBack() async {
        let viewModel = await loaded()
        let server = server!
        let before = Self.makeServer()
        var refresh: Task<Void, Never>?
        var isFirstRead = true
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path
            if request.httpMethod == "DELETE" {
                DispatchQueue.main.sync { MainActor.assumeIsolated { refresh = Task { await viewModel.refresh() } } }
                // Lets that begin.
                DispatchQueue.main.sync {}
            } else if path.hasSuffix("/circles"), isFirstRead {
                isFirstRead = false
                for _ in 0..<200 where DispatchQueue.main.sync(execute: {
                    MainActor.assumeIsolated { viewModel.circle("c2") != nil }
                }) { Thread.sleep(forTimeInterval: 0.01) }
                return try before.handle(request)
            }
            return try server.handle(request)
        }
        await viewModel.leave("c2")
        XCTAssertEqual(names(viewModel), ["Friday Crew"])
        await refresh?.value
        XCTAssertFalse(isFirstRead)
        XCTAssertEqual(names(viewModel), ["Friday Crew"])
        XCTAssertEqual(server.requests.last, "GET /circles", "It read them again")
    }

    func testSigningOutClearsBoth() async {
        let viewModel = await loaded()
        await viewModel.makeLink(to: "c1")
        await viewModel.makeLink(to: "c2")
        viewModel.clear()
        XCTAssertEqual(viewModel.state, .loading)
        XCTAssertEqual(viewModel.circles, [])
        for id in ["c1", "c2"] {
            XCTAssertEqual(viewModel.link(to: id), .init())
            XCTAssertNil(viewModel.notice(in: id))
        }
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
