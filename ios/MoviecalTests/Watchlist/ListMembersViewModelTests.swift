import XCTest
@testable import Moviecal

/// Every person and email here is made up.
@MainActor
final class ListMembersViewModelTests: XCTestCase {
    private var requests: [String] = []

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private struct Token: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "token" }
    }

    private func makeViewModel() -> ListMembersViewModel {
        ListMembersViewModel(
            watchlistId: "s1",
            listName: "Movie Night",
            apiClient: APIClient(
                environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
                tokenProvider: Token(),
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
