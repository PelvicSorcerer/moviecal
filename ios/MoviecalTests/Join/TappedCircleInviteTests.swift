import XCTest
@testable import Moviecal

/// A friends circle's invite link tapped outside the app.
@MainActor
final class TappedCircleInviteTests: XCTestCase {
    private let server = FakeCircleServer()
    private let link = URL(string: FakeCircleServer.link)!
    private var friends: FriendsViewModel!
    private var viewModel: JoinListViewModel!

    override func setUp() async throws {
        friends = server.makeViewModel()
        viewModel = JoinListViewModel(apiClient: friends.apiClient, friends: friends)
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

    private func tap(_ link: URL? = nil, isSignedIn: Bool = true) async {
        XCTAssertTrue(viewModel.open(link ?? self.link, isSignedIn: isSignedIn))
        await show()
    }

    /// What the root view does once nothing else is open.
    private func show() async {
        viewModel.show()
        await viewModel.linkCheck?.value
    }

    func testShowsWhoIsInvitingAndJoinsOnlyWithATap() async throws {
        XCTAssertTrue(viewModel.open(link, isSignedIn: true))
        XCTAssertTrue(viewModel.isWaitingToShow)
        XCTAssertFalse(viewModel.isPresented)
        XCTAssertEqual(server.requests, [])

        viewModel.show()
        let circle = try XCTUnwrap(viewModel.circle)
        XCTAssertEqual(circle.step, .checking)
        await viewModel.linkCheck?.value
        XCTAssertEqual(circle.step, .invited(preview))
        XCTAssertEqual(circle.name, "", "No name is suggested.")
        XCTAssertFalse(server.requests.contains("POST /circles/join"))

        circle.name = "Ana"
        let joined = await circle.join()
        XCTAssertTrue(joined)
        XCTAssertEqual(friends.notice, "You’re in Friday Crew.")
        XCTAssertFalse(server.urls.contains { $0.contains("made-up") }, "The token goes only in the body.")

        viewModel.isPresented = false
        XCTAssertNotNil(viewModel.circle, "It stays on screen while the sheet closes.")
        viewModel.closed()
        XCTAssertNil(viewModel.circle)
        viewModel.signedOut()
        XCTAssertFalse(viewModel.isWaitingForSignIn, "Nothing is kept once the sheet has closed.")
    }

    /// Covers signed out and a cold launch, where it isn't known yet.
    func testTheLinkWaitsForSignIn() async {
        await tap(isSignedIn: false)
        XCTAssertTrue(viewModel.isWaitingForSignIn)
        XCTAssertFalse(viewModel.isPresented)
        viewModel.signedOut()
        XCTAssertEqual(server.requests, [])

        viewModel.resumeAfterSignIn()
        await show()
        XCTAssertTrue(viewModel.isPresented)
        XCTAssertEqual(viewModel.circle?.step, .invited(preview))
    }

    func testASessionThatEndedKeepsTheLink() async {
        server.refusals["POST /preview"] = (401, "{}")
        await tap()
        XCTAssertEqual(viewModel.circle?.step, .needsSignIn)
        viewModel.waitForSignIn()
        viewModel.closed()
        XCTAssertTrue(viewModel.isWaitingForSignIn)
        XCTAssertFalse(viewModel.isPresented)

        server.refusals = [:]
        viewModel.resumeAfterSignIn()
        await show()
        XCTAssertEqual(viewModel.circle?.step, .invited(preview))
    }

    func testTheLinkPastedInsteadIsTheOneKept() async {
        server.refusals["POST /preview"] = (404, FakeCircleServer.refusal("invite_unavailable"))
        await tap()
        XCTAssertEqual(viewModel.circle?.step, .unavailable)

        viewModel.circle?.pasteAnother()
        viewModel.circle?.text = "Join us! https://moviecal.pelvicsorcerer.com/friends/join/another-made-up-token"
        server.refusals["POST /preview"] = (401, "{}")
        await viewModel.circle?.check()
        viewModel.waitForSignIn()
        server.refusals = [:]
        viewModel.resumeAfterSignIn()
        await show()
        XCTAssertEqual(viewModel.circle?.step, .invited(preview))
        XCTAssertEqual(server.bodies.last { $0["token"] != nil }, ["token": "another-made-up-token"])
    }

    func testSomeoneInAnotherCircleJoinsBesideIt() async throws {
        server.members = ["Ana", "Leo"]
        server.name = "Book Club"
        await tap()
        let circle = try XCTUnwrap(viewModel.circle)
        XCTAssertEqual(circle.step, .invited(preview))
        XCTAssertEqual(circle.name, "", "No name is suggested, also not the one in the other circle.")

        // The tab hasn't loaded, so the app doesn't know the other circle yet.
        XCTAssertEqual(friends.state, .loading)
        circle.name = "Anna"
        let joined = await circle.join()
        XCTAssertTrue(joined)
        XCTAssertNil(circle.circleToOpen)
        XCTAssertEqual(friends.circles.map(\.name), ["Book Club", "Friday Crew"])
        XCTAssertEqual(friends.circles.map { $0.you?.name }, ["Ana", "Anna"])
        XCTAssertEqual(friends.notice, "You’re in Friday Crew.")
    }

    func testALinkToTheirOwnCircleOpensIt() async throws {
        server.circles = [
            .init(id: "c1", name: "Book Club", you: "Ana", members: ["Ana", "Leo"]),
            .init(id: "c2", name: "Friday Crew", you: "Anna", members: ["Sam", "Anna"]),
        ]
        server.alreadyJoined = true
        await tap()
        let circle = try XCTUnwrap(viewModel.circle)
        XCTAssertEqual(
            circle.step, .invited(.init(alreadyJoined: true, circle: .init(name: "Friday Crew", memberNames: ["Sam", "Anna"])))
        )
        let done = await circle.join()
        XCTAssertTrue(done)
        XCTAssertEqual(circle.circleToOpen, "c2")
        XCTAssertNil(friends.notice)
        XCTAssertFalse(server.requests.contains("POST /circles/join"))
    }

    func testAMalformedLinkAsksTheServerNothing() async {
        let malformed = URL(string: "https://moviecal.pelvicsorcerer.com/friends/join/short")!
        for isSignedIn in [true, false] {
            viewModel.isPresented = false
            await tap(malformed, isSignedIn: isSignedIn)
            XCTAssertTrue(viewModel.isPresented)
            XCTAssertEqual(viewModel.circle?.step, .unavailable)
        }
        XCTAssertEqual(server.requests, [])
    }

    func testAFailedCheckCanBeTriedAgain() async {
        server.refusals["POST /preview"] = (500, "{}")
        await tap()
        XCTAssertEqual(viewModel.circle?.step, .paste)
        XCTAssertEqual(viewModel.circle?.errorMessage, "We couldn’t check this link. Try again.")
        server.refusals = [:]
        await viewModel.circle?.check()
        XCTAssertEqual(viewModel.circle?.step, .invited(preview))
    }

    func testTheNewestLinkReplacesTheOtherKind() async {
        let list = URL(string: FakeInviteServer.link)!
        await tap()
        XCTAssertNotNil(viewModel.circle)
        // The sheet is open, so it changes in place.
        XCTAssertTrue(viewModel.open(list, isSignedIn: true))
        XCTAssertTrue(viewModel.isPresented)
        XCTAssertNil(viewModel.circle)
        await viewModel.linkCheck?.value

        await tap()
        XCTAssertEqual(viewModel.circle?.step, .invited(preview))

        viewModel.isPresented = false
        viewModel.start()
        XCTAssertNil(viewModel.circle, "Join a List opens its own screen.")
    }

    func testASecondLinkDoesNotInterruptAJoin() async throws {
        await tap()
        let circle = try XCTUnwrap(viewModel.circle)
        circle.name = "Ana"
        let join = Task { await circle.join() }
        while !circle.isJoining { await Task.yield() }
        XCTAssertTrue(viewModel.open(link, isSignedIn: true))
        XCTAssertTrue(viewModel.circle === circle)
        let joined = await join.value
        XCTAssertTrue(joined)
    }
}
