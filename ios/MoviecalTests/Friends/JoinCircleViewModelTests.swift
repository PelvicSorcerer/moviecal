import XCTest
@testable import Moviecal

@MainActor
final class JoinCircleViewModelTests: XCTestCase {
    private let server = FakeCircleServer()
    private var friends: FriendsViewModel!
    private var viewModel: JoinCircleViewModel!

    override func setUp() async throws {
        friends = server.makeViewModel()
        await friends.load()
        viewModel = JoinCircleViewModel(friends: friends)
        viewModel.text = "Join us! \(FakeCircleServer.link)."
    }

    override func tearDown() async throws {
        // Lets the loads that joining begins end here, not in the next test.
        await friends.load()
        MockURLProtocol.requestHandler = nil
    }

    private var preview: CirclePreview {
        CirclePreview(
            alreadyJoined: server.alreadyJoined,
            circle: .init(name: "Friday Crew", memberNames: ["Sam", "Priya", "Leo", "Nina"])
        )
    }

    private func join() async -> Bool { await viewModel.join() }

    func testShowsTheCircleThenJoinsWithTheTypedName() async {
        let early = await join()
        XCTAssertFalse(early, "Nobody joins before seeing what friends will see.")
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .invited(preview))
        XCTAssertEqual(viewModel.name, "", "No name is suggested.")
        let nameless = await join()
        XCTAssertFalse(nameless)
        XCTAssertFalse(server.requests.contains("POST /circles/join"))

        viewModel.name = "Ana"
        let joined = await join()
        XCTAssertTrue(joined)
        XCTAssertEqual(server.bodies.last, ["token": "made-up-token-for-tests", "memberName": "Ana"])
        XCTAssertEqual(friends.circle?.members.map(\.name), ["Sam", "Ana"])
        XCTAssertEqual(friends.circle?.isInCharge, false)
        XCTAssertEqual(friends.notice, "You’re in Friday Crew.")
        XCTAssertFalse(server.urls.contains { $0.contains("made-up") }, "The token goes only in the body.")
    }

    func testOnlyACircleLinkIsTaken() async {
        for text in [FakeInviteServer.link, "https://example.com/friends/join/made-up-token-for-tests", "hello"] {
            viewModel.text = text
            await viewModel.check()
            XCTAssertEqual(viewModel.step, .paste)
            XCTAssertEqual(viewModel.errorMessage, JoinCircleViewModel.malformedMessage)
        }
        XCTAssertFalse(server.requests.contains("POST /preview"))
        XCTAssertNil(InviteToken(pasted: FakeCircleServer.link, site: URL(string: "https://api.moviecal.test")!))
    }

    func testALinkThatNoLongerWorks() async {
        server.refusals["POST /preview"] = (404, FakeCircleServer.refusal("invite_unavailable"))
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .unavailable)
        viewModel.pasteAnother()
        XCTAssertEqual(viewModel.step, .paste)
        XCTAssertEqual(viewModel.text, "")

        // Replaced after the preview.
        viewModel.text = FakeCircleServer.link
        server.refusals = ["POST /circles/join": (404, FakeCircleServer.refusal("invite_unavailable"))]
        await viewModel.check()
        viewModel.name = "Ana"
        let joined = await join()
        XCTAssertFalse(joined)
        XCTAssertEqual(viewModel.step, .unavailable)
    }

    func testRefusalsSayWhyAndKeepWhatWasTyped() async {
        await viewModel.check()
        viewModel.name = "Ana"
        for (status, body, expected) in [
            (409, FakeCircleServer.refusal("circle_full"), "This circle is full. It can have 20 people."),
            (409, FakeCircleServer.refusal("too_many_circles"),
             "You’re in 10 circles, which is the most you can be in. To start or join another, leave one first."),
            (500, "{}", "We couldn’t add you to this circle. Try again."),
        ] {
            server.refusals["POST /circles/join"] = (status, body)
            let joined = await join()
            XCTAssertFalse(joined)
            XCTAssertEqual(viewModel.errorMessage, expected)
            XCTAssertEqual(viewModel.step, .invited(preview))
            XCTAssertEqual(viewModel.name, "Ana")
            XCTAssertEqual(friends.state, .noCircle)
        }
    }

    func testAFailedCheckCanBeTriedAgain() async {
        server.refusals["POST /preview"] = (500, "{}")
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .paste)
        XCTAssertEqual(viewModel.errorMessage, "We couldn’t check this link. Try again.")
        server.refusals = [:]
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .invited(preview))
    }

    func testSomeoneAlreadyInTheCircleJoinsNothing() async {
        server.alreadyJoined = true
        server.members = ["Sam", "Ana"]
        await viewModel.check()
        let done = await join()
        XCTAssertTrue(done)
        XCTAssertEqual(viewModel.circleToOpen, "c1")
        XCTAssertFalse(server.requests.contains("POST /circles/join"))
    }

    func testNameLimitsCountLikeTheServer() {
        XCTAssertFalse(CircleNameLimit.person.allows("  \n"))
        XCTAssertTrue(CircleNameLimit.person.allows(" \(String(repeating: "a", count: 40)) "))
        XCTAssertFalse(CircleNameLimit.person.allows(String(repeating: "a", count: 41)))
        XCTAssertNil(CircleNameLimit.person.problem(with: ""))
        XCTAssertEqual(
            CircleNameLimit.person.problem(with: String(repeating: "a", count: 41)), "Names can be at most 40 characters."
        )
    }
}
