import XCTest
@testable import Moviecal

@MainActor
final class SearchViewModelTests: XCTestCase {
    private var baseURL: URL!
    private var siriDonations: RecordingSiriAddDonations!

    override func setUp() {
        super.setUp()
        baseURL = URL(string: "https://api.moviecal.test")!
        siriDonations = RecordingSiriAddDonations()
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        baseURL = nil
        super.tearDown()
    }

    private func makeViewModel() -> SearchViewModel {
        let apiClient = APIClient(
            environment: APIEnvironment(baseURL: baseURL),
            tokenProvider: StubTokenProvider(),
            session: MockURLProtocol.makeSession()
        )
        return SearchViewModel(apiClient: apiClient, siriDonations: siriDonations, debounceInterval: .milliseconds(1))
    }

    private func response(statusCode: Int, url: URL) -> HTTPURLResponse {
        HTTPURLResponse(url: url, statusCode: statusCode, httpVersion: "HTTP/1.1", headerFields: nil)!
    }

    private func resultsJSON() -> Data {
        """
        {
          "results": [
            {
              "tmdbId": 603,
              "title": "The Matrix",
              "releaseDate": "1999-03-31",
              "posterPath": "/matrix.jpg",
              "overview": "A hacker discovers the truth."
            }
          ]
        }
        """.data(using: .utf8)!
    }

    func testInitialStateIsIdle() {
        let viewModel = makeViewModel()
        XCTAssertEqual(viewModel.state, .idle)
    }

    func testWhitespaceOnlyQueryStaysIdleWithoutNetworkCall() async {
        var requestMade = false
        MockURLProtocol.requestHandler = { request in
            requestMade = true
            return (self.response(statusCode: 200, url: request.url!), Data())
        }

        let viewModel = makeViewModel()
        viewModel.query = "   "
        await viewModel.searchTask?.value

        XCTAssertEqual(viewModel.state, .idle)
        XCTAssertFalse(requestMade)
    }

    func testClearingQueryAfterASearchReturnsToIdleWithoutAnAdditionalNetworkCall() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            if request.url!.path == "/api/v1/movies/search" { requestCount += 1 }
            return (self.response(statusCode: 200, url: request.url!), self.resultsJSON())
        }

        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value
        XCTAssertEqual(requestCount, 1)

        viewModel.query = ""
        await viewModel.searchTask?.value

        XCTAssertEqual(viewModel.state, .idle)
        XCTAssertEqual(requestCount, 1, "clearing the query must not call the endpoint")
    }

    func testTypingDebouncesToASingleRequestForTheFinalQuery() async {
        var capturedQueries: [String] = []
        MockURLProtocol.requestHandler = { request in
            let components = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)
            if request.url!.path == "/api/v1/movies/search" {
                capturedQueries.append(components?.queryItems?.first(where: { $0.name == "q" })?.value ?? "")
            }
            return (self.response(statusCode: 200, url: request.url!), self.resultsJSON())
        }

        let viewModel = makeViewModel()
        viewModel.query = "m"
        viewModel.query = "ma"
        viewModel.query = "mat"
        viewModel.query = "matrix"
        await viewModel.searchTask?.value

        XCTAssertEqual(capturedQueries, ["matrix"], "only the final debounced query should reach the network")
    }

    func testResultsPopulateLoadedState() async {
        MockURLProtocol.requestHandler = { request in
            (self.response(statusCode: 200, url: request.url!), self.resultsJSON())
        }

        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value

        guard case .loaded(let results) = viewModel.state else {
            return XCTFail("Expected .loaded, got \(viewModel.state)")
        }
        XCTAssertEqual(results.count, 1)
        XCTAssertEqual(results[0].title, "The Matrix")
    }

    func testEmptyResultsPopulateNoResultsState() async {
        let json = #"{ "results": [] }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.response(statusCode: 200, url: request.url!), json)
        }

        let viewModel = makeViewModel()
        viewModel.query = "zzzznonsense"
        await viewModel.searchTask?.value

        XCTAssertEqual(viewModel.state, .noResults)
    }

    func testTransportFailureMapsToFailedState() async {
        MockURLProtocol.requestHandler = { _ in
            throw URLError(.notConnectedToInternet)
        }

        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value

        guard case .failed(let message) = viewModel.state else {
            return XCTFail("Expected .failed, got \(viewModel.state)")
        }
        XCTAssertFalse(message.isEmpty)
    }

    func testServiceUnavailableMapsToADistinctFailedMessage() async {
        let body = #"{ "error": "Movie search is unavailable until TMDb is configured." }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.response(statusCode: 503, url: request.url!), body)
        }

        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value

        guard case .failed(let message) = viewModel.state else {
            return XCTFail("Expected .failed, got \(viewModel.state)")
        }
        XCTAssertEqual(message, "Movie search is unavailable right now. Try again later.")
    }

    func testTooManyLookupsSaysToWait() async {
        let limited = Data(#"{ "error": "TMDb is temporarily unavailable.", "code": "rate_limited" }"#.utf8)
        MockURLProtocol.requestHandler = { request in
            (self.response(statusCode: 503, url: request.url!), limited)
        }
        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value
        XCTAssertEqual(viewModel.state, .failed("Too many movie lookups are happening right now. Wait a minute, then try again."))

        await viewModel.setOnList(603, personal, onList: true)
        XCTAssertEqual(viewModel.changeErrors[603], "Couldn't add to My Watchlist. Too many movie lookups are happening right now. Wait a minute, then try again.")
    }

    func testRetryAfterFailureCanSucceed() async {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            guard request.url!.path == "/api/v1/movies/search" else { throw URLError(.badServerResponse) }
            requestCount += 1
            if requestCount == 1 {
                throw URLError(.notConnectedToInternet)
            }
            return (self.response(statusCode: 200, url: request.url!), self.resultsJSON())
        }

        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value
        guard case .failed = viewModel.state else {
            return XCTFail("Expected first search to fail, got \(viewModel.state)")
        }

        await viewModel.retry()

        guard case .loaded(let results) = viewModel.state else {
            return XCTFail("Expected .loaded after retry, got \(viewModel.state)")
        }
        XCTAssertEqual(results.count, 1)
    }

    // MARK: - Lists

    private let personal = WatchlistSummary(
        id: "list-personal", kind: .personal, name: "My Watchlist",
        ownerUserId: "user-1", role: .owner, canEdit: true
    )
    private let shared = WatchlistSummary(
        id: "list-shared", kind: .shared, name: "Movie Night",
        ownerUserId: "user-2", role: .editor, canEdit: true
    )

    private func listsJSON(_ lists: [WatchlistSummary]) -> Data {
        let rows = String(data: try! JSONEncoder().encode(lists), encoding: .utf8)!
        return #"{ "watchlists": \#(rows), "page": { "limit": 50, "nextCursor": null } }"#.data(using: .utf8)!
    }

    private func itemJSON(id: String) -> Data {
        """
        { "item": { "id": "\(id)", "addedAt": "2026-06-13T05:00:00.000Z",
          "movie": { "id": 42, "tmdbId": 603, "title": "The Matrix",
            "releaseDate": "1999-03-31", "posterPath": null, "overview": null } } }
        """.data(using: .utf8)!
    }

    /// Serves search and list reads. `write` answers every other request and
    /// each one is recorded as "METHOD path".
    private func serve(
        lists: @escaping () -> [WatchlistSummary],
        saved: String = "{}",
        write: @escaping (URLRequest) throws -> (Int, Data) = { _ in (500, Data()) }
    ) -> () -> [String] {
        var writes: [String] = []
        MockURLProtocol.requestHandler = { request in
            let url = request.url!
            switch (request.httpMethod, url.path) {
            case ("GET", "/api/v1/movies/search"):
                return (self.response(statusCode: 200, url: url), self.resultsJSON())
            // Read after adding, to see whether the movie can be placed.
            case ("GET", "/api/v1/watchlists/list-personal"), ("GET", "/api/v1/watchlists/list-shared"):
                return (self.response(statusCode: 404, url: url), Data())
            case ("GET", "/api/v1/watchlists"):
                return (self.response(statusCode: 200, url: url), self.listsJSON(lists()))
            case ("GET", "/api/v1/movies/saved"):
                return (self.response(statusCode: 200, url: url), #"{ "savedMovies": \#(saved) }"#.data(using: .utf8)!)
            default:
                writes.append("\(request.httpMethod!) \(url.path)")
                let (status, data) = try write(request)
                return (self.response(statusCode: status, url: url), data)
            }
        }
        return { writes }
    }

    private func searchedViewModel() async -> SearchViewModel {
        let viewModel = makeViewModel()
        viewModel.query = "matrix"
        await viewModel.searchTask?.value
        return viewModel
    }

    func testResultsAppearKnowingWhichListsTheyAreOn() async {
        _ = serve(lists: { [self.personal, self.shared] }, saved: #"{ "603": { "list-shared": "item-9" } }"#)

        let viewModel = await searchedViewModel()

        XCTAssertEqual(viewModel.listsState, .loaded([personal, shared]))
        XCTAssertEqual(viewModel.savedMovies, [603: ["list-shared": "item-9"]])
    }

    func testListsTheCallerCannotEditAreNotOffered() async {
        let readOnly = WatchlistSummary(
            id: "list-read", kind: .shared, name: "Read Only",
            ownerUserId: "user-2", role: .editor, canEdit: false
        )
        _ = serve(lists: { [self.personal, readOnly] })

        let viewModel = await searchedViewModel()

        XCTAssertEqual(viewModel.listsState, .loaded([personal]))
    }

    func testAddingAndRemovingChangeOnlyTheChosenList() async {
        let writes = serve(
            lists: { [self.personal, self.shared] },
            saved: #"{ "603": { "list-personal": "item-1" } }"#,
            write: { $0.httpMethod == "POST" ? (201, self.itemJSON(id: "item-2")) : (204, Data()) }
        )
        let viewModel = await searchedViewModel()

        await viewModel.setOnList(603, shared, onList: true)
        XCTAssertEqual(viewModel.savedMovies[603], ["list-personal": "item-1", "list-shared": "item-2"])

        await viewModel.setOnList(603, shared, onList: false)
        XCTAssertEqual(viewModel.savedMovies[603], ["list-personal": "item-1"])
        XCTAssertEqual(writes(), [
            "POST /api/v1/watchlists/list-shared/items",
            "DELETE /api/v1/watchlists/list-shared/items/item-2"
        ])
    }

    /// The server answers `200` with the existing item for a movie already there.
    func testOnlySuccessfulChangesToThePersonalListAreDonatedToSiri() async {
        var status = 500
        _ = serve(lists: { [self.personal, self.shared] }) { request in
            request.httpMethod == "DELETE" ? (204, Data()) : (status, self.itemJSON(id: "item-1"))
        }
        let viewModel = await searchedViewModel()

        await viewModel.setOnList(603, personal, onList: true)
        XCTAssertEqual(siriDonations.log, [])

        status = 201
        await viewModel.setOnList(603, shared, onList: true)
        await viewModel.setOnList(603, shared, onList: false)
        XCTAssertEqual(siriDonations.log, [])

        await viewModel.setOnList(603, personal, onList: true)
        await viewModel.setOnList(603, personal, onList: false)
        XCTAssertEqual(siriDonations.log, ["added 603 The Matrix", "removed 603"])
    }

    /// The add screen of a list changes that list only.
    func testAddScreenOffersOnlyItsOwnList() {
        func screen(_ lists: SearchViewModel.ListsState, target: WatchlistSummary?) -> SearchContentView {
            SearchContentView(state: .idle, listsState: lists, target: target, onRetry: {})
        }
        let both = SearchViewModel.ListsState.loaded([personal, shared])

        XCTAssertEqual(screen(both, target: shared).rowLists, [shared])
        XCTAssertEqual(screen(both, target: shared).targetNote, "Adding to Movie Night")
        XCTAssertEqual(screen(.loading, target: shared).targetNote, "Adding to Movie Night")

        XCTAssertEqual(screen(.loaded([personal]), target: shared).rowLists, [])
        XCTAssertEqual(
            screen(.loaded([personal]), target: shared).targetNote, "Movie Night is no longer available to you."
        )

        XCTAssertEqual(screen(both, target: nil).rowLists, [personal, shared])
        XCTAssertNil(screen(both, target: nil).targetNote)
    }

    func testAddingTwiceSucceeds() async {
        _ = serve(lists: { [self.personal] }, write: { _ in (200, self.itemJSON(id: "item-1")) })
        let viewModel = await searchedViewModel()

        await viewModel.setOnList(603, personal, onList: true)

        XCTAssertEqual(viewModel.savedMovies[603], ["list-personal": "item-1"])
        XCTAssertNil(viewModel.changeErrors[603])
    }

    func testAddingToALostListRefreshesTheChoices() async {
        var lists = [personal, shared]
        _ = serve(lists: { lists }, write: { _ in
            lists = [self.personal]
            return (404, Data())
        })
        let viewModel = await searchedViewModel()

        await viewModel.setOnList(603, shared, onList: true)

        XCTAssertEqual(viewModel.listsState, .loaded([personal]))
        XCTAssertEqual(viewModel.changeErrors[603], "Movie Night is no longer available to you.")
        XCTAssertNil(viewModel.savedMovies[603]?[shared.id])
    }

    func testRemovingAnItemSomeoneElseRemovedSucceeds() async {
        var deleteAnswered = false
        _ = serve(
            lists: { [self.personal] },
            saved: #"{ "603": { "list-personal": "item-1" } }"#,
            write: { _ in deleteAnswered = true; return (404, Data()) }
        )
        let viewModel = await searchedViewModel()

        await viewModel.setOnList(603, personal, onList: false)

        XCTAssertTrue(deleteAnswered)
        XCTAssertNil(viewModel.changeErrors[603])
        XCTAssertEqual(viewModel.listsState, .loaded([personal]))
    }

    func testAFailedChangeSaysSoAndCanBeRetried() async {
        var attempts = 0
        _ = serve(lists: { [self.personal] }, write: { _ in
            attempts += 1
            if attempts == 1 { throw URLError(.notConnectedToInternet) }
            return (201, self.itemJSON(id: "item-1"))
        })
        let viewModel = await searchedViewModel()

        await viewModel.setOnList(603, personal, onList: true)
        XCTAssertEqual(viewModel.changeErrors[603], "Couldn't add to My Watchlist. Try again.")
        XCTAssertNil(viewModel.savedMovies[603])

        await viewModel.setOnList(603, personal, onList: true)
        XCTAssertNil(viewModel.changeErrors[603])
        XCTAssertEqual(viewModel.savedMovies[603], ["list-personal": "item-1"])
    }

    func testResultsStillShowWhenListsFailToLoad() async {
        MockURLProtocol.requestHandler = { request in
            let status = request.url!.path == "/api/v1/movies/search" ? 200 : 500
            return (self.response(statusCode: status, url: request.url!), self.resultsJSON())
        }

        let viewModel = await searchedViewModel()

        XCTAssertEqual(viewModel.listsState, .failed)
        guard case .loaded = viewModel.state else {
            return XCTFail("Expected .loaded, got \(viewModel.state)")
        }
    }
}

private struct StubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String {
        "test-access-token"
    }
}
