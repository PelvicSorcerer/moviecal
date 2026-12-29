import XCTest
@testable import Moviecal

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
