import XCTest
@testable import Moviecal

/// Every person and email here is made up.
@MainActor
final class ListMembersViewModelTests: XCTestCase {
    private var requests: [String] = []
    private let token = Token()

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    @MainActor
    private final class Token: AuthTokenProviding {
        /// Runs once, before the next request goes out, and holds it until done.
        var beforeNextRequest: (() async -> Void)?

        func currentAccessToken() async throws -> String {
            let hook = beforeNextRequest
            beforeNextRequest = nil
            await hook?()
            return "token"
        }
    }

    private func makeViewModel() -> ListMembersViewModel {
        ListMembersViewModel(
            watchlistId: "s1",
            listName: "Movie Night",
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: token,
                session: MockURLProtocol.makeSession()
            )
        )
    }

    private func members(_ ids: [String]) -> String {
        let editors = ids.map { id in
            let joined = id == "pending" ? "null" : #""2026-12-03T17:00:00.123456+00:00""#
            let email = id == "nameless" ? "null" : #""\#(id)@example.com""#
            return #"{"id":"\#(id)","userId":"u-\#(id)","role":"editor","email":\#(email),"acceptedAt":\#(joined)}"#
        }
        let owner = #"{"id":"owner:u1","userId":"u1","role":"owner","email":"owner@example.com","acceptedAt":null}"#
        return #"{"members":[\#(([owner] + editors).joined(separator: ","))]}"#
    }

    /// Answers the list with `list`, or `status` when that isn't 200, and a
    /// removal with `removal`. 0 loses the reply.
    private func answer(_ list: [String] = [], status: Int = 200, removal: Int = 200) {
        MockURLProtocol.requestHandler = { request in
            self.requests.append("\(request.httpMethod!) \(request.url!.path)")
            let isRemoval = request.httpMethod == "DELETE"
            let code = isRemoval ? removal : status
            if code == 0 { throw URLError(.networkConnectionLost) }
            let body = isRemoval ? #"{"deleted":true,"membershipId":"m"}"# : self.members(list)
            let response = HTTPURLResponse(
                url: request.url!, statusCode: code, httpVersion: "HTTP/1.1", headerFields: nil
            )!
            return (response, Data((code == 200 ? body : #"{"error":"No."}"#).utf8))
        }
    }

    private func ids(_ viewModel: ListMembersViewModel) -> [String]? {
        guard case .loaded(let members) = viewModel.state else { return nil }
        return members.map(\.id)
    }

    private func loaded(_ list: [String]) async -> (ListMembersViewModel, [WatchlistMember]) {
        let viewModel = makeViewModel()
        answer(list)
        await viewModel.load()
        requests = []
        guard case .loaded(let members) = viewModel.state else {
            XCTFail("Not loaded")
            return (viewModel, [])
        }
        return (viewModel, members)
    }

    func testShowsOnlyPeopleWithAccessOwnerFirst() async {
        let viewModel = makeViewModel()
        answer(["pat", "pending"])

        await viewModel.load()

        XCTAssertEqual(requests, ["GET /api/v1/watchlists/s1/members"])
        XCTAssertEqual(ids(viewModel), ["owner:u1", "pat"])
    }

    func testRemoveTakesThePersonOffAndSaysSo() async {
        let (viewModel, members) = await loaded(["pat", "sam"])

        await viewModel.remove(members[1])

        XCTAssertEqual(requests, ["DELETE /api/v1/watchlists/s1/members/pat"])
        XCTAssertEqual(ids(viewModel), ["owner:u1", "sam"])
        XCTAssertEqual(viewModel.notice, "Removed pat@example.com from Movie Night.")
        XCTAssertNil(viewModel.errorMessage)
        XCTAssertNil(viewModel.removingId)

        requests = []
        await viewModel.remove(members[1])
        XCTAssertEqual(requests, [], "Asked again")
    }

    func testRemovingSomeoneAlreadyGoneSucceeds() async {
        // 404: removed or left elsewhere. 0: removed, but the reply was lost.
        for removal in [404, 0] {
            let (viewModel, members) = await loaded(["pat", "sam"])
            answer(["sam"], removal: removal)

            await viewModel.remove(members[1])

            XCTAssertEqual(ids(viewModel), ["owner:u1", "sam"])
            XCTAssertEqual(viewModel.notice, "Removed pat@example.com from Movie Night.")
            XCTAssertNil(viewModel.errorMessage)
        }
    }

    func testAFailedRemovalKeepsThePersonAndSaysSo() async {
        for (removal, status) in [(500, 200), (0, 0), (401, 401)] {
            let (viewModel, members) = await loaded(["nameless"])
            answer(["nameless"], status: status, removal: removal)

            await viewModel.remove(members[1])

            XCTAssertEqual(ids(viewModel), ["owner:u1", "nameless"])
            XCTAssertEqual(viewModel.errorMessage, "We couldn’t remove this member. Try again.")
            XCTAssertNil(viewModel.notice)
            XCTAssertNil(viewModel.removingId)
        }
    }

    func testARefreshAndRemovalThatBothFailDoNotSayRemoved() async {
        let (viewModel, members) = await loaded(["pat", "sam"])
        answer(status: 0, removal: 0)
        token.beforeNextRequest = { await viewModel.load() }

        await viewModel.remove(members[1])

        let failed = "We couldn’t remove pat@example.com. Try again."
        XCTAssertNil(viewModel.notice)
        XCTAssertEqual(viewModel.errorMessage, failed)
        XCTAssertEqual(
            viewModel.state,
            .failed("\(failed) Unable to load the people on this list. Please try again.")
        )

        // Still listed after Retry, so the error stays and they can be removed.
        answer(["pat", "sam"])
        await viewModel.load()
        XCTAssertEqual(ids(viewModel), ["owner:u1", "pat", "sam"])
        XCTAssertNil(viewModel.notice)
        XCTAssertEqual(viewModel.errorMessage, failed)

        await viewModel.remove(members[1])
        XCTAssertEqual(viewModel.notice, "Removed pat@example.com from Movie Night.")
        XCTAssertNil(viewModel.errorMessage)
    }

    func testAReloadThatShowsThePersonGoneTurnsTheFailureIntoRemoved() async {
        // The refresh fails during the removal, or only after it.
        for refreshesMeanwhile in [true, false] {
            let (viewModel, members) = await loaded(["pat", "sam"])
            answer(status: 0, removal: 0)
            if refreshesMeanwhile {
                token.beforeNextRequest = { await viewModel.load() }
            }
            await viewModel.remove(members[1])
            XCTAssertNil(viewModel.notice)
            XCTAssertNotNil(viewModel.errorMessage)

            answer(["sam"])
            await viewModel.load()

            XCTAssertEqual(ids(viewModel), ["owner:u1", "sam"])
            XCTAssertEqual(viewModel.notice, "Removed pat@example.com from Movie Night.")
            XCTAssertNil(viewModel.errorMessage)
        }
    }

    func testAConfirmedRemovalSaysSoWhenARefreshFailedMeanwhile() async {
        // The reload after the removal works, or fails as well.
        for status in [200, 500] {
            let (viewModel, members) = await loaded(["pat", "sam"])
            answer(status: 500)
            token.beforeNextRequest = {
                await viewModel.load()
                self.answer(["sam"], status: status)
            }

            await viewModel.remove(members[1])

            XCTAssertEqual(viewModel.notice, "Removed pat@example.com from Movie Night.")
            XCTAssertNil(viewModel.errorMessage)
            XCTAssertEqual(ids(viewModel), status == 200 ? ["owner:u1", "sam"] : nil)

            answer(["sam"])
            await viewModel.load()
            XCTAssertEqual(ids(viewModel), ["owner:u1", "sam"])
            XCTAssertEqual(viewModel.notice, "Removed pat@example.com from Movie Night.")
        }
    }

    func testARetryStillRunningWhenTheRemovalEndsDoesNotLoadForever() async {
        for removal in [200, 500] {
            let (viewModel, members) = await loaded(["pat", "sam"])
            answer(status: 500, removal: removal)
            let (gate, openGate) = AsyncStream<Void>.makeStream()
            var retry: Task<Void, Never>?
            token.beforeNextRequest = {
                await viewModel.load()
                let (started, start) = AsyncStream<Void>.makeStream()
                self.token.beforeNextRequest = {
                    start.finish()
                    for await _ in gate {}
                }
                retry = Task { await viewModel.load() }
                for await _ in started {}
                XCTAssertEqual(viewModel.state, .loading)
            }

            await viewModel.remove(members[1])

            guard case .failed = viewModel.state else {
                XCTFail("Not failed: \(viewModel.state)")
                openGate.finish()
                return
            }
            XCTAssertEqual(viewModel.notice != nil, removal == 200)
            XCTAssertEqual(viewModel.errorMessage != nil, removal == 500)
            openGate.finish()
            await retry?.value
        }
    }

    func testTheOwnerCannotBeRemoved() async {
        let (viewModel, members) = await loaded(["pat"])
        await viewModel.remove(members[0])
        XCTAssertEqual(requests, [])
        XCTAssertEqual(ids(viewModel), ["owner:u1", "pat"])
    }

    func testLosingTheListDropsEveryoneForGood() async {
        // 403 is what an editor gets, 404 anyone off the list.
        for status in [403, 404] {
            let (viewModel, members) = await loaded(["pat"])
            answer(status: status, removal: status)

            await viewModel.remove(members[1])

            XCTAssertEqual(viewModel.state, .unavailable)
            XCTAssertNil(viewModel.notice)
            XCTAssertNil(viewModel.errorMessage)
            requests = []
            await viewModel.load()
            await viewModel.remove(members[1])
            XCTAssertEqual(requests, [])
        }
    }

    func testAFailedLoadCanBeRetried() async {
        let viewModel = makeViewModel()
        answer(status: 500)
        await viewModel.load()
        XCTAssertEqual(viewModel.state, .failed("Unable to load the people on this list. Please try again."))

        answer(["pat"])
        await viewModel.load()
        XCTAssertEqual(ids(viewModel), ["owner:u1", "pat"])
    }

    func testJoinedText() {
        func text(_ acceptedAt: String?) -> String {
            WatchlistMember(id: "m", role: .editor, email: nil, acceptedAt: acceptedAt)
                .joinedText(in: TimeZone(identifier: "America/New_York")!)
        }
        XCTAssertEqual(text("2026-12-03T17:00:00.123456+00:00"), "Joined Dec 3, 2026")
        XCTAssertEqual(text("2026-12-03T17:00:00Z"), "Joined Dec 3, 2026")
        // Late evening in New York.
        XCTAssertEqual(text("2026-12-04T03:00:00.000Z"), "Joined Dec 3, 2026")
        XCTAssertEqual(text("soon"), "Joined recently")
    }
}
