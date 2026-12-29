import XCTest
@testable import Moviecal

/// Opening a list that someone may have put in order.
@MainActor
final class ListOrderViewModelTests: XCTestCase {
    private struct Stub: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "test-access-token" }
    }

    private struct Movie {
        let id: String
        var position: Int?
        var watched = false
        var release = "null"
    }

    /// Oldest addition first.
    private var movies: [Movie] = []
    private var knowsOrders = true
    private var requests: [String] = []

    override func setUp() {
        super.setUp()
        MockURLProtocol.requestHandler = { [unowned self] in try self.answer($0) }
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func answer(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        func respond(_ body: String) -> (HTTPURLResponse, Data) {
            (HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
        if request.httpMethod == "GET" { return respond(listBody) }
        requests.append("\(request.httpMethod!) \(request.url!.path)")
        // The only change these tests make: marking the second movie.
        movies[1].watched = request.httpMethod == "PUT"
        return respond(#"{"id":"b","watchedAt":\#(movies[1].watched ? #""2026-06-20T00:00:00.000Z""# : "null")}"#)
    }

    private var listBody: String {
        let items = movies.enumerated().reversed().map { index, movie in
            let place = movie.position.map {
                #"{"position":\#($0),"placedAt":"2026-06-20T00:00:00.000Z","roughly":false}"#
            } ?? "null"
            return #"{"id":"\#(movie.id)","addedAt":"2026-06-1\#(index)T05:00:00.000Z","watchedAt":\#(movie.watched ? #""2026-06-20T00:00:00.000Z""# : "null")"#
                + (knowsOrders ? #","listPlace":\#(place)"# : "")
                + #","movie":{"id":1,"tmdbId":603,"title":"\#(movie.id)","releaseDate":\#(movie.release),"posterPath":null,"overview":null}}"#
        }.joined(separator: ",")
        let isArranged = movies.contains { $0.position != nil }
        let order = knowsOrders ? #","listOrder":{"arranged":\#(isArranged),"canChange":true}"# : ""
        return #"{"watchlist":{"id":"s1","kind":"shared","name":"Movie Night","ownerUserId":"u2","role":"editor","canEdit":true},"items":[\#(items)],"page":{"limit":50,"nextCursor":null}\#(order)}"#
    }

    private func opened(_ movies: [Movie]) async -> WatchlistDetailViewModel {
        self.movies = movies
        let client = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: Stub(), session: MockURLProtocol.makeSession()
        )
        let viewModel = WatchlistDetailViewModel(watchlistId: "s1", apiClient: client)
        await viewModel.load()
        return viewModel
    }

    private var arranged: [Movie] {
        [Movie(id: "a", position: 1), Movie(id: "b", position: 2), Movie(id: "c", position: 3), Movie(id: "d")]
    }

    private var unarranged: [Movie] { ["a", "b", "c"].map { Movie(id: $0) } }

    private func order(_ viewModel: WatchlistDetailViewModel) -> String {
        guard case .loaded(let detail) = viewModel.state else { return "not loaded" }
        let rows = ListOrderRows(detail.items.shown(.toWatch))
        return rows.placed.map(\.id).joined() + "|" + rows.waiting.map(\.id).joined()
    }

    func testAnArrangedListOpensInItsOrderAndAnyOtherOnSoonestFirst() async {
        let first = await opened(arranged)
        XCTAssertEqual(first.arrangement.sort, .custom)
        XCTAssertEqual(order(first), "abc|d")

        let second = await opened(unarranged)
        XCTAssertEqual(second.arrangement.sort, .releaseSoonest)
    }

    func testAReplyWithoutTheNewFieldsCountsAsNotArranged() async {
        knowsOrders = false
        let viewModel = await opened(arranged)

        XCTAssertEqual(order(viewModel), "|abcd")
        XCTAssertEqual(viewModel.arrangement.sort, .releaseSoonest)
    }

    func testAnotherSortIsKeptAndDoesNotChangeTheOrder() async {
        let viewModel = await opened(arranged)

        viewModel.arrange(WatchlistArrangement(sort: .title))
        await viewModel.load()

        XCTAssertEqual(viewModel.arrangement.sort, .title)
        XCTAssertEqual(requests, [])
        viewModel.arrange(WatchlistArrangement(sort: .custom))
        XCTAssertEqual(order(viewModel), "abc|d")
    }

    func testAnOrderThatIsClearedMeanwhileGoesBackToSoonestFirst() async {
        let viewModel = await opened(arranged)

        movies = unarranged
        await viewModel.load()

        XCTAssertEqual(viewModel.arrangement.sort, .releaseSoonest)
    }

    func testAWatchedMovieComesBackToItsPlace() async {
        let viewModel = await opened(arranged)
        guard case .loaded(let detail) = viewModel.state, let b = detail.items.first(where: { $0.id == "b" })
        else { return XCTFail("Not loaded") }
        await viewModel.setWatched(true, item: b)
        XCTAssertEqual(order(viewModel), "ac|d")
        await viewModel.setWatched(false, item: b)
        XCTAssertEqual(order(viewModel), "abc|d")
    }
}
