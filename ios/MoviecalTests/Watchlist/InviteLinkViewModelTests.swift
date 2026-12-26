import XCTest
@testable import Moviecal

/// Every link here is made up.
@MainActor
final class InviteLinkViewModelTests: XCTestCase {
    private var requests: [String] = []
    private var copied: [String] = []

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private struct Token: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "token" }
    }

    private func makeViewModel() -> InviteLinkViewModel {
        InviteLinkViewModel(
            watchlistId: "s1",
            listName: "Movie Night",
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: Token(),
                session: MockURLProtocol.makeSession()
            ),
            copyToClipboard: { self.copied.append($0) }
        )
    }

    private func url(_ name: String) -> URL {
        URL(string: "https://moviecal.test/watchlist/invite/\(name)")!
    }

    /// Answers every request with `status`, or loses the reply when it is 0.
    private func answer(_ status: Int, _ body: String = #"{"error":"No."}"#) {
        MockURLProtocol.requestHandler = { request in
            self.requests.append("\(request.httpMethod!) \(request.url!.path)")
            if status == 0 { throw URLError(.networkConnectionLost) }
            let response = HTTPURLResponse(
                url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil
            )!
            return (response, Data(body.utf8))
        }
    }

    private func answerWithLink(_ name: String) {
        answer(201, #"{"inviteUrl":"\#(url(name))","watchlist":{"id":"s1"}}"#)
    }

    private func viewModelWithLink() async -> InviteLinkViewModel {
        let viewModel = makeViewModel()
        answerWithLink("made-up-1")
        await viewModel.create()
        XCTAssertEqual(viewModel.link, url("made-up-1"))
        requests = []
        return viewModel
    }

    func testCreateShowsTheNewLink() async {
        let viewModel = makeViewModel()
        XCTAssertNil(viewModel.link)
        answerWithLink("made-up-1")

        await viewModel.create()

        XCTAssertEqual(requests, ["POST /api/v1/watchlists/s1/invite"])
        XCTAssertEqual(viewModel.link, url("made-up-1"))
        XCTAssertEqual(viewModel.notice, .created)
        XCTAssertNil(viewModel.activity)
        XCTAssertTrue(copied.isEmpty, "Copied without being asked")
    }

    func testReplacingDropsTheOldLink() async {
        let viewModel = await viewModelWithLink()
        viewModel.copyLink()
        XCTAssertTrue(viewModel.didCopyLink)
        answerWithLink("made-up-2")

        await viewModel.create()

        XCTAssertEqual(viewModel.link, url("made-up-2"))
        XCTAssertEqual(viewModel.notice, .replaced)
        XCTAssertFalse(viewModel.didCopyLink)
        viewModel.copyLink()
        XCTAssertEqual(copied, [url("made-up-1").absoluteString, url("made-up-2").absoluteString])
    }

    func testTurnOffRemovesTheLink() async {
        let viewModel = await viewModelWithLink()
        answer(200, #"{"revoked":true}"#)

        await viewModel.turnOff()

        XCTAssertEqual(requests, ["DELETE /api/v1/watchlists/s1/invite"])
        XCTAssertNil(viewModel.link)
        XCTAssertEqual(viewModel.notice, .turnedOff)
        viewModel.copyLink()
        XCTAssertTrue(copied.isEmpty)
    }

    func testTurnOffWorksWithoutALinkOnScreen() async {
        let viewModel = makeViewModel()
        answer(200, #"{"revoked":true}"#)
        await viewModel.turnOff()
        XCTAssertEqual(viewModel.notice, .turnedOff)
    }

    func testARefusalKeepsTheLinkOnScreen() async {
        let viewModel = await viewModelWithLink()
        for status in [401, 500, 503] {
            answer(status)
            await viewModel.create()
            XCTAssertEqual(viewModel.errorMessage, "We couldn’t create an invite link. Try again.")
            XCTAssertNil(viewModel.notice)
            await viewModel.turnOff()
            XCTAssertEqual(viewModel.errorMessage, "We couldn’t turn off the invite link. Try again.")
            XCTAssertEqual(viewModel.link, url("made-up-1"))
        }
    }

    /// The server may have acted, so the link on screen may be dead.
    func testALostReplyDropsTheLinkOnScreen() async {
        for (status, body) in [(0, ""), (201, "{}"), (504, "")] {
            let viewModel = await viewModelWithLink()
            answer(status, body)

            await viewModel.create()

            XCTAssertNil(viewModel.link)
            XCTAssertEqual(
                viewModel.errorMessage,
                "We couldn’t create an invite link. Try again. The link you had may no longer work."
            )
            XCTAssertNil(viewModel.activity)
        }
    }

    func testLosingTheListEndsInvitingForGood() async {
        // 403 is what an editor gets, 404 anyone off the list.
        for status in [403, 404] {
            let viewModel = await viewModelWithLink()
            answer(status)

            await viewModel.create()

            XCTAssertTrue(viewModel.isUnavailable)
            XCTAssertNil(viewModel.link)
            XCTAssertNil(viewModel.errorMessage)
            requests = []
            await viewModel.create()
            await viewModel.turnOff()
            XCTAssertEqual(requests, [])
        }
    }

    func testOnlyASharedListsOwnerCanInvite() {
        func canInvite(_ kind: WatchlistSummary.Kind, _ role: WatchlistSummary.Role) -> Bool {
            WatchlistSummary(id: "x", kind: kind, name: "X", ownerUserId: "u1", role: role, canEdit: true).canInvite
        }
        XCTAssertTrue(canInvite(.shared, .owner))
        XCTAssertFalse(canInvite(.shared, .editor))
        XCTAssertFalse(canInvite(.personal, .owner))
    }
}
