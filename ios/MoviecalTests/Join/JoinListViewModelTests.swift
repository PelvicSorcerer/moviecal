import XCTest
@testable import Moviecal

@MainActor
final class JoinListViewModelTests: XCTestCase {
    private let server = FakeInviteServer()
    private var viewModel: JoinListViewModel!

    override func setUp() async throws {
        MockURLProtocol.requestHandler = server.handle
        viewModel = FakeInviteServer.makeViewModel()
        viewModel.start()
        viewModel.text = FakeInviteServer.link
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
    }

    private var preview: InvitePreview {
        InvitePreview(
            watchlist: .init(name: server.name),
            alreadyJoined: server.alreadyJoined,
            addsToCalendar: !server.alreadyJoined
        )
    }

    func testShowsTheListThenJoinsOnlyWhenAsked() async {
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .invited(preview))
        XCTAssertEqual(server.requests, ["POST /api/v1/invites/preview"])
        XCTAssertNil(viewModel.joined)

        await viewModel.join()
        XCTAssertEqual(server.requests.last, "POST /api/v1/invites/accept")
        XCTAssertEqual(viewModel.joined?.watchlist.id, "s1")
        XCTAssertEqual(viewModel.joined?.joined, true)
        XCTAssertFalse(viewModel.isPresented)

        // A second tap does nothing.
        await viewModel.join()
        XCTAssertEqual(server.requests.count, 2)
    }

    func testTheTokenGoesOnlyInTheBody() async {
        await viewModel.check()
        await viewModel.join()
        XCTAssertEqual(server.tokens, ["made-up-token-for-tests", "made-up-token-for-tests"])
        XCTAssertFalse(server.urls.contains { $0.contains("made-up") })
    }

    func testSomeoneAlreadyOnTheListCanOpenIt() async {
        server.alreadyJoined = true
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .invited(preview))
        await viewModel.join()
        XCTAssertEqual(viewModel.joined?.joined, false)
        XCTAssertEqual(viewModel.joined?.watchlist.id, "s1")
    }

    func testAMalformedLinkIsRefusedWithoutARequest() async {
        viewModel.text = "https://example.com/watchlist/invite/made-up-token-for-tests"
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .paste)
        XCTAssertEqual(viewModel.errorMessage, JoinListViewModel.malformedMessage)
        XCTAssertEqual(server.requests, [])

        viewModel.text = "h"
        XCTAssertNil(viewModel.errorMessage)
    }

    func testALinkThatCannotBeUsed() async {
        server.status = 404
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .unavailable)

        viewModel.pasteAnother()
        XCTAssertEqual(viewModel.step, .paste)
        XCTAssertEqual(viewModel.text, "")
    }

    func testALinkTurnedOffAfterThePreview() async {
        await viewModel.check()
        server.status = 404
        await viewModel.join()
        XCTAssertEqual(viewModel.step, .unavailable)
        XCTAssertNil(viewModel.joined)
        XCTAssertTrue(viewModel.isPresented)
    }

    func testOtherFailuresCanBeTriedAgain() async {
        server.status = 500
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .paste)
        XCTAssertEqual(viewModel.errorMessage, JoinListViewModel.checkFailedMessage)
        XCTAssertEqual(viewModel.text, FakeInviteServer.link)

        server.status = 200
        await viewModel.check()
        server.status = 500
        await viewModel.join()
        XCTAssertEqual(viewModel.step, .invited(preview))
        XCTAssertEqual(viewModel.errorMessage, JoinListViewModel.joinFailedMessage)
        XCTAssertFalse(viewModel.isJoining)

        server.status = 200
        await viewModel.join()
        XCTAssertNotNil(viewModel.joined)
    }

    func testTheLinkSurvivesSigningInAgain() async {
        server.status = 401
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .needsSignIn)

        viewModel.waitForSignIn()
        XCTAssertFalse(viewModel.isPresented)

        server.status = 200
        viewModel.resumeAfterSignIn()
        viewModel.show()
        await viewModel.linkCheck?.value
        XCTAssertTrue(viewModel.isPresented)
        XCTAssertEqual(viewModel.step, .invited(preview))
        // Signing in shows the invite again but never joins by itself.
        XCTAssertFalse(server.requests.contains("POST /api/v1/invites/accept"))
    }

    func testASessionThatEndsWhileJoining() async {
        await viewModel.check()
        server.status = 401
        await viewModel.join()
        XCTAssertEqual(viewModel.step, .needsSignIn)
        XCTAssertFalse(viewModel.isJoining)
    }

    func testClosingTheSheetDropsTheLink() async {
        server.status = 401
        await viewModel.check()
        viewModel.isPresented = false
        XCTAssertEqual(viewModel.text, "")

        server.status = 200
        viewModel.resumeAfterSignIn()
        viewModel.show()
        XCTAssertFalse(viewModel.isPresented)
        XCTAssertEqual(server.requests.count, 1)
    }

    func testAnAnswerAfterClosingIsIgnored() async {
        let check = Task { await viewModel.check() }
        while viewModel.step != .checking { await Task.yield() }
        viewModel.isPresented = false
        await check.value
        XCTAssertEqual(viewModel.step, .paste)
    }

    func testEndingASessionSignsOutOnlyThisDevice() async {
        let authClient = MockSupabaseAuthClient()
        let store = AuthStore(authClient: authClient)
        authClient.emit(.signedIn, session: MockSupabaseAuthClient.makeSession())
        while store.state == .unknown { await Task.yield() }

        await store.endSession()
        while store.state != .signedOut { await Task.yield() }
        await store.endSession()
        XCTAssertEqual(authClient.localSignOutCallCount, 1)
        XCTAssertEqual(authClient.signOutCallCount, 0)
    }
}
