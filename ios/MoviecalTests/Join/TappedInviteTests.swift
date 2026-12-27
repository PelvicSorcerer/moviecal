import XCTest
@testable import Moviecal

/// An invite link tapped outside the app.
@MainActor
final class TappedInviteTests: XCTestCase {
    private let server = FakeInviteServer()
    private let link = URL(string: FakeInviteServer.link)!
    private var viewModel: JoinListViewModel!

    override func setUp() async throws {
        MockURLProtocol.requestHandler = server.handle
        viewModel = FakeInviteServer.makeViewModel()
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

    private func tap(_ link: URL? = nil, isSignedIn: Bool = true) async {
        XCTAssertTrue(viewModel.open(link ?? self.link, isSignedIn: isSignedIn))
        await show()
    }

    /// What the root view does once nothing else is open.
    private func show() async {
        viewModel.show()
        await viewModel.linkCheck?.value
    }

    func testSignedInShowsTheListAndJoinsNothing() async {
        XCTAssertTrue(viewModel.open(link, isSignedIn: true))
        // Another sheet may be open, so it doesn't show by itself.
        XCTAssertTrue(viewModel.isWaitingToShow)
        XCTAssertFalse(viewModel.isPresented)
        XCTAssertEqual(server.requests, [])

        viewModel.show()
        XCTAssertTrue(viewModel.isPresented)
        XCTAssertEqual(viewModel.step, .checking)

        await viewModel.linkCheck?.value
        XCTAssertEqual(viewModel.step, .invited(preview))
        XCTAssertEqual(server.requests, ["POST /api/v1/invites/preview"])
        XCTAssertFalse(server.urls.contains { $0.contains("made-up") })
    }

    /// Covers signed out and a cold launch, where it isn't known yet.
    func testTheLinkWaitsForSignIn() async {
        await tap(isSignedIn: false)
        XCTAssertTrue(viewModel.isWaitingForSignIn)
        XCTAssertFalse(viewModel.isPresented)
        XCTAssertEqual(server.requests, [])

        // A cold launch can turn out to be signed out. The link is still kept.
        viewModel.signedOut()
        viewModel.resumeAfterSignIn()
        await show()
        XCTAssertFalse(viewModel.isWaitingForSignIn)
        XCTAssertTrue(viewModel.isPresented)
        XCTAssertEqual(viewModel.step, .invited(preview))
        XCTAssertEqual(server.requests, ["POST /api/v1/invites/preview"])
    }

    func testLinksThatCannotBeUsed() async {
        server.status = 404
        await tap()
        XCTAssertEqual(viewModel.step, .unavailable)

        let malformed = URL(string: "https://moviecal.pelvicsorcerer.com/watchlist/invite/short")!
        for isSignedIn in [true, false] {
            viewModel.isPresented = false
            await tap(malformed, isSignedIn: isSignedIn)
            XCTAssertEqual(viewModel.step, .unavailable)
            XCTAssertTrue(viewModel.isPresented)
            XCTAssertFalse(viewModel.isWaitingForSignIn)
        }
        XCTAssertEqual(server.requests.count, 1)
    }

    func testSomeoneAlreadyOnTheList() async {
        server.alreadyJoined = true
        await tap()
        XCTAssertEqual(viewModel.step, .invited(preview))
    }

    func testAFailedCheckCanBeTriedAgain() async {
        server.status = 500
        await tap()
        XCTAssertEqual(viewModel.errorMessage, JoinListViewModel.checkFailedMessage)

        server.status = 200
        await viewModel.check()
        XCTAssertEqual(viewModel.step, .invited(preview))
    }

    func testOtherLinksAreLeftAlone() {
        for other in [
            "com.googleusercontent.apps.123-abc:/oauth2redirect/google?code=made-up",
            "https://example.com/watchlist/invite/made-up-token-for-tests",
            "https://moviecal.pelvicsorcerer.com/search",
        ] {
            XCTAssertFalse(viewModel.open(URL(string: other)!, isSignedIn: true), other)
        }
        XCTAssertFalse(viewModel.isPresented)
        XCTAssertEqual(server.requests, [])
    }

    func testASecondLinkReplacesTheFirst() async {
        await tap()
        // The sheet is already open, so it changes in place.
        let another = URL(string: "https://moviecal.pelvicsorcerer.com/watchlist/invite/another-made-up-token")!
        XCTAssertTrue(viewModel.open(another, isSignedIn: true))
        XCTAssertTrue(viewModel.isPresented)
        XCTAssertFalse(viewModel.isWaitingToShow)
        await viewModel.linkCheck?.value
        await viewModel.join()
        XCTAssertEqual(server.tokens.last, "another-made-up-token")
    }

    func testASecondLinkDoesNotInterruptAJoin() async {
        await tap()
        let join = Task { await viewModel.join() }
        while !viewModel.isJoining { await Task.yield() }
        XCTAssertTrue(viewModel.open(link, isSignedIn: true))
        XCTAssertTrue(viewModel.isJoining)
        await join.value
        XCTAssertNotNil(viewModel.joined)
    }

    /// As when an account is deleted while the invite waits behind Settings.
    func testTheLinkIsKeptWhenTheSessionEnds() async {
        XCTAssertTrue(viewModel.open(link, isSignedIn: true))
        viewModel.signedOut()
        await show()
        XCTAssertTrue(viewModel.isWaitingForSignIn)
        XCTAssertFalse(viewModel.isPresented)
        viewModel.resumeAfterSignIn()
        await show()
        XCTAssertEqual(viewModel.step, .invited(preview))
    }

    func testSigningOutWithoutALinkKeepsNothing() async {
        await tap()
        viewModel.isPresented = false
        viewModel.signedOut()
        XCTAssertFalse(viewModel.isWaitingForSignIn)
    }

    func testOpenSheetsMakeWay() {
        let navigator = AppNavigator()
        navigator.isShowingSettings = true
        navigator.makeWayForInvite()
        XCTAssertFalse(navigator.isShowingSettings)
        XCTAssertEqual(navigator.arrivals, 1)
        XCTAssertEqual(navigator.invites, 1)

        // Siri opening something leaves a sheet with typed work alone.
        navigator.search(for: "Dune")
        XCTAssertEqual(navigator.invites, 1)

        navigator.keepsSettingsOpen = { true }
        navigator.isShowingSettings = true
        navigator.makeWayForInvite()
        XCTAssertTrue(navigator.isShowingSettings)
    }

    func testTypedNamesCountAsUnsavedWork() {
        let editor = WatchlistNameEditorViewModel(
            mode: .rename(id: "s1"), initialName: "Friday", apiClient: FakeImportServer.makeClient()
        )
        XCTAssertFalse(editor.hasUnsavedWork)
        editor.name = "Saturday"
        XCTAssertTrue(editor.hasUnsavedWork)
    }
}
