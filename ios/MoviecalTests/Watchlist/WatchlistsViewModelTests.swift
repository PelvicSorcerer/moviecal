import XCTest
@testable import Moviecal

@MainActor
final class WatchlistsViewModelTests: XCTestCase {
    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func makeClient() -> APIClient {
        APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: ListsStubTokenProvider(),
            session: MockURLProtocol.makeSession()
        )
    }

    private func respond(_ request: URLRequest, status: Int = 200, body: String) -> (HTTPURLResponse, Data) {
        let response = HTTPURLResponse(
            url: request.url!,
            statusCode: status,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
        return (response, Data(body.utf8))
    }

    private let personalJSON = """
    { "id": "p1", "kind": "personal", "name": "Watchlist", "ownerUserId": "u1", "role": "owner", "canEdit": true }
    """
    private let editorJSON = """
    { "id": "s1", "kind": "shared", "name": "Movie Night", "ownerUserId": "u2", "role": "editor", "canEdit": true }
    """
    private let itemJSON = """
    { "id": "i1", "addedAt": "2026-06-13T05:00:00.000Z",
      "movie": { "id": 42, "tmdbId": 603, "title": "The Matrix", "releaseDate": "1999-03-31", "posterPath": null, "overview": null } }
    """

    // MARK: - Decoding

    func testSummaryDecodesRolesAndKinds() throws {
        let owner = try JSONDecoder().decode(WatchlistSummary.self, from: Data(personalJSON.utf8))
        XCTAssertEqual(owner.kind, .personal)
        XCTAssertEqual(owner.role, .owner)
        let editor = try JSONDecoder().decode(WatchlistSummary.self, from: Data(editorJSON.utf8))
        XCTAssertEqual(editor.kind, .shared)
        XCTAssertEqual(editor.role, .editor)
        XCTAssertEqual(editor.roleDescription, "Shared with you · Editor")
    }

    func testSummaryRejectsUnknownRole() {
        let json = editorJSON.replacingOccurrences(of: "editor", with: "viewer")
        XCTAssertThrowsError(try JSONDecoder().decode(WatchlistSummary.self, from: Data(json.utf8)))
    }

    // MARK: - APIClient

    func testFetchWatchlistsFollowsCursor() async throws {
        var cursors: [String?] = []
        MockURLProtocol.requestHandler = { request in
            let cursor = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?
                .queryItems?.first { $0.name == "cursor" }?.value
            cursors.append(cursor)
            XCTAssertEqual(request.url?.path, "/api/v1/watchlists")
            if cursor == nil {
                return self.respond(request, body: #"{ "watchlists": [\#(self.personalJSON)], "page": { "limit": 1, "nextCursor": "abc" } }"#)
            }
            return self.respond(request, body: #"{ "watchlists": [\#(self.editorJSON)], "page": { "limit": 1, "nextCursor": null } }"#)
        }

        let lists = try await makeClient().fetchWatchlists()

        XCTAssertEqual(lists.map(\.id), ["p1", "s1"])
        XCTAssertEqual(cursors, [nil, "abc"])
    }

    func testFetchWatchlistDetailDecodesItems() async throws {
        MockURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/watchlists/s1")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-access-token")
            return self.respond(request, body: #"{ "watchlist": \#(self.editorJSON), "items": [\#(self.itemJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
        }

        let detail = try await makeClient().fetchWatchlistDetail(id: "s1")

        XCTAssertEqual(detail.watchlist.name, "Movie Night")
        XCTAssertEqual(detail.items.map(\.movie.title), ["The Matrix"])
    }

    // MARK: - Counts and next release

    private let noSummaries = #"{ "summaries": {} }"#
    private let summariesJSON = """
    { "summaries": {
        "p1": { "movieCount": 3, "toWatchCount": 2, "upcomingReleases": [{ "releaseDate": "2026-12-31", "title": "Example" }] },
        "s1": { "movieCount": 0, "toWatchCount": 0, "upcomingReleases": [] }
    } }
    """

    private func isSummaries(_ request: URLRequest) -> Bool {
        request.url?.path == "/api/v1/watchlists/summaries"
    }

    private var listsBody: String {
        #"{ "watchlists": [\#(personalJSON), \#(editorJSON)], "page": { "limit": 50, "nextCursor": null } }"#
    }

    private func overview(movies: Int, toWatch: Int, releases: [(String, String)] = []) -> WatchlistOverview {
        WatchlistOverview(
            movieCount: movies,
            toWatchCount: toWatch,
            upcomingReleases: releases.map { .init(releaseDate: $0.0, title: $0.1) }
        )
    }

    func testFetchWatchlistOverviews() async throws {
        MockURLProtocol.requestHandler = { request in
            XCTAssertEqual(request.url?.path, "/api/v1/watchlists/summaries")
            XCTAssertEqual(request.httpMethod, "GET")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer test-access-token")
            return self.respond(request, body: self.summariesJSON)
        }

        let overviews = try await makeClient().fetchWatchlistOverviews()

        XCTAssertEqual(overviews["p1"], overview(movies: 3, toWatch: 2, releases: [("2026-12-31", "Example")]))
        XCTAssertEqual(overviews["s1"], overview(movies: 0, toWatch: 0))
    }

    func testCountWordingMatchesTheWebsite() {
        XCTAssertEqual(overview(movies: 0, toWatch: 0).countText, "No movies yet")
        XCTAssertEqual(overview(movies: 2, toWatch: 0).countText, "Everything watched")
        XCTAssertEqual(overview(movies: 3, toWatch: 1).countText, "1 to watch")
    }

    func testNextReleaseIsTheFirstOnOrAfterToday() {
        let list = overview(movies: 3, toWatch: 3, releases: [("2026-12-24", "Yesterday"), ("2026-12-25", "Today"), ("2026-12-31", "Later")])

        XCTAssertEqual(list.nextReleaseText(today: "2026-12-25"), "Next out: Today, Dec 25, 2026")
        XCTAssertEqual(list.nextReleaseText(today: "2026-12-26"), "Next out: Later, Dec 31, 2026")
        XCTAssertNil(list.nextReleaseText(today: "2027-01-01"))
    }

    func testTodayIsThePhonesOwnDate() throws {
        let date = try XCTUnwrap(ISO8601DateFormatter().date(from: "2026-12-26T02:00:00Z"))

        XCTAssertEqual(WatchlistOverview.day(of: date, in: try XCTUnwrap(TimeZone(identifier: "UTC"))), "2026-12-26")
        XCTAssertEqual(WatchlistOverview.day(of: date, in: try XCTUnwrap(TimeZone(identifier: "America/New_York"))), "2026-12-25")
    }

    func testLoadPopulatesOverviews() async {
        MockURLProtocol.requestHandler = { request in
            self.respond(request, body: self.isSummaries(request) ? self.summariesJSON : self.listsBody)
        }
        let viewModel = WatchlistsViewModel(apiClient: makeClient())

        await viewModel.load()

        XCTAssertEqual(Set(viewModel.overviews.keys), ["p1", "s1"])
    }

    func testFailedSummariesStillShowTheLists() async {
        var fails = false
        MockURLProtocol.requestHandler = { request in
            guard self.isSummaries(request) else { return self.respond(request, body: self.listsBody) }
            if fails { return self.respond(request, status: 500, body: #"{ "error": "Server error." }"#) }
            return self.respond(request, body: self.summariesJSON)
        }
        let viewModel = WatchlistsViewModel(apiClient: makeClient())
        await viewModel.load()
        fails = true

        await viewModel.load()

        guard case .loaded(let lists) = viewModel.state else {
            return XCTFail("Expected .loaded, got \(viewModel.state)")
        }
        XCTAssertEqual(lists.count, 2)
        XCTAssertTrue(viewModel.overviews.isEmpty)
    }

    // MARK: - WatchlistsViewModel

    func testLoadPopulatesLists() async {
        MockURLProtocol.requestHandler = { request in
            self.respond(request, body: #"{ "watchlists": [\#(self.personalJSON), \#(self.editorJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
        }
        let viewModel = WatchlistsViewModel(apiClient: makeClient())
        XCTAssertEqual(viewModel.state, .idle)

        await viewModel.load()

        guard case .loaded(let lists) = viewModel.state else {
            return XCTFail("Expected .loaded, got \(viewModel.state)")
        }
        XCTAssertEqual(lists.count, 2)
    }

    func testRefreshAfterRevocationDropsList() async {
        var call = 0
        MockURLProtocol.requestHandler = { request in
            if self.isSummaries(request) { return self.respond(request, body: self.noSummaries) }
            call += 1
            if call == 1 {
                return self.respond(request, body: #"{ "watchlists": [\#(self.personalJSON), \#(self.editorJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
            }
            return self.respond(request, body: #"{ "watchlists": [\#(self.personalJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
        }
        let viewModel = WatchlistsViewModel(apiClient: makeClient())
        await viewModel.load()
        await viewModel.load()

        guard case .loaded(let lists) = viewModel.state else {
            return XCTFail("Expected .loaded, got \(viewModel.state)")
        }
        XCTAssertEqual(lists.map(\.id), ["p1"])
    }

    func testLoadErrorReplacesPreviouslyLoadedLists() async {
        var call = 0
        MockURLProtocol.requestHandler = { request in
            if self.isSummaries(request) { return self.respond(request, body: self.noSummaries) }
            call += 1
            if call == 1 {
                return self.respond(request, body: #"{ "watchlists": [\#(self.editorJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
            }
            throw URLError(.notConnectedToInternet)
        }
        let viewModel = WatchlistsViewModel(apiClient: makeClient())
        await viewModel.load()
        await viewModel.load()

        guard case .failed(let message) = viewModel.state else {
            return XCTFail("Expected .failed, got \(viewModel.state)")
        }
        XCTAssertFalse(message.isEmpty)
    }

    func testMalformedListIsNotShown() async {
        MockURLProtocol.requestHandler = { request in
            self.respond(request, body: #"{ "watchlists": [{ "id": "x", "kind": "mystery" }], "page": { "limit": 50, "nextCursor": null } }"#)
        }
        let viewModel = WatchlistsViewModel(apiClient: makeClient())
        await viewModel.load()

        guard case .failed = viewModel.state else {
            return XCTFail("Expected .failed, got \(viewModel.state)")
        }
    }

    // MARK: - WatchlistDetailViewModel

    func testDetailLoadPopulatesItems() async {
        MockURLProtocol.requestHandler = { request in
            self.respond(request, body: #"{ "watchlist": \#(self.editorJSON), "items": [\#(self.itemJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
        }
        let viewModel = WatchlistDetailViewModel(watchlistId: "s1", apiClient: makeClient())

        await viewModel.load()

        guard case .loaded(let detail) = viewModel.state else {
            return XCTFail("Expected .loaded, got \(viewModel.state)")
        }
        XCTAssertEqual(detail.items.count, 1)
    }

    func testDetailNotFoundBecomesUnavailable() async {
        MockURLProtocol.requestHandler = { request in
            self.respond(request, status: 404, body: #"{ "error": "Watchlist not found." }"#)
        }
        let viewModel = WatchlistDetailViewModel(watchlistId: "s1", apiClient: makeClient())

        await viewModel.load()

        XCTAssertEqual(viewModel.state, .unavailable)
    }

    func testDetailRevokedAfterLoadBecomesUnavailable() async {
        var call = 0
        MockURLProtocol.requestHandler = { request in
            call += 1
            if call == 1 {
                return self.respond(request, body: #"{ "watchlist": \#(self.editorJSON), "items": [\#(self.itemJSON)], "page": { "limit": 50, "nextCursor": null } }"#)
            }
            return self.respond(request, status: 404, body: #"{ "error": "Watchlist not found." }"#)
        }
        let viewModel = WatchlistDetailViewModel(watchlistId: "s1", apiClient: makeClient())
        await viewModel.load()
        await viewModel.load()

        XCTAssertEqual(viewModel.state, .unavailable)
    }

    func testDetailTransportErrorFails() async {
        MockURLProtocol.requestHandler = { _ in throw URLError(.timedOut) }
        let viewModel = WatchlistDetailViewModel(watchlistId: "s1", apiClient: makeClient())

        await viewModel.load()

        guard case .failed = viewModel.state else {
            return XCTFail("Expected .failed, got \(viewModel.state)")
        }
    }
}

private struct ListsStubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String {
        "test-access-token"
    }
}
