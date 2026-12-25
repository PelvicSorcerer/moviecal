import XCTest
@testable import Moviecal

@MainActor
final class WatchlistDetailViewModelTests: XCTestCase {
    private struct Stub: AuthTokenProviding {
        func currentAccessToken() async throws -> String { "test-access-token" }
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private let website = URL(string: "https://api.moviecal.test")!

    private func makeViewModel() -> WatchlistDetailViewModel {
        let client = APIClient(
            environment: APIEnvironment(baseURL: website),
            tokenProvider: Stub(),
            session: MockURLProtocol.makeSession()
        )
        return WatchlistDetailViewModel(watchlistId: "s1", apiClient: client)
    }

    private func respond(_ request: URLRequest, _ status: Int, _ body: String = "") -> (HTTPURLResponse, Data) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        return (response, Data(body.utf8))
    }

    private func page(_ ids: [String], next: String? = nil) -> String {
        let items = ids.map { id in
            #"{"id":"\#(id)","addedAt":"2026-06-13T05:00:00.000Z","movie":{"id":1,"tmdbId":603,"title":"\#(id)","releaseDate":null,"posterPath":null,"overview":null}}"#
        }.joined(separator: ",")
        let cursor = next.map { "\"\($0)\"" } ?? "null"
        return #"{"watchlist":{"id":"s1","kind":"shared","name":"Movie Night","ownerUserId":"u2","role":"editor","canEdit":true},"items":[\#(items)],"page":{"limit":50,"nextCursor":\#(cursor)}}"#
    }

    private func ids(_ viewModel: WatchlistDetailViewModel) -> [String]? {
        guard case .loaded(let detail) = viewModel.state else { return nil }
        return detail.items.map(\.id)
    }

    /// Loads `a` and `b`, then answers the removal of `a` with `deleteStatus`
    /// and the reload after it with `reload`.
    private func removeFirst(
        deleteStatus: Int,
        reload: @escaping (URLRequest) throws -> (HTTPURLResponse, Data)
    ) async -> WatchlistDetailViewModel {
        MockURLProtocol.requestHandler = { self.respond($0, 200, self.page(["a", "b"])) }
        let viewModel = makeViewModel()
        await viewModel.load()
        guard case .loaded(let detail) = viewModel.state else { return viewModel }

        MockURLProtocol.requestHandler = { request in
            if request.httpMethod == "DELETE" {
                XCTAssertEqual(request.url?.path, "/api/v1/watchlists/s1/items/a")
                return self.respond(request, deleteStatus, deleteStatus == 204 ? "" : #"{"error":"No."}"#)
            }
            return try reload(request)
        }
        await viewModel.remove(item: detail.items[0])
        return viewModel
    }

    func testRemoveShowsTheServersListAfterwards() async {
        let viewModel = await removeFirst(deleteStatus: 204) { self.respond($0, 200, self.page(["b", "c"])) }

        XCTAssertEqual(ids(viewModel), ["b", "c"])
        XCTAssertNil(viewModel.removalErrorMessage)
    }

    func testRemoveOfAnItemAlreadyGoneSucceeds() async {
        let viewModel = await removeFirst(deleteStatus: 404) { self.respond($0, 200, self.page(["b"])) }

        XCTAssertEqual(ids(viewModel), ["b"])
        XCTAssertNil(viewModel.removalErrorMessage)
    }

    func testRemoveAfterAccessLossBecomesUnavailable() async {
        let viewModel = await removeFirst(deleteStatus: 404) { self.respond($0, 404, #"{"error":"Watchlist not found."}"#) }

        XCTAssertEqual(viewModel.state, .unavailable)
        XCTAssertNil(viewModel.removalErrorMessage)
    }

    func testRemoveFailureRestoresTheItemEvenWhenOffline() async {
        MockURLProtocol.requestHandler = { self.respond($0, 200, self.page(["a", "b"])) }
        let viewModel = makeViewModel()
        await viewModel.load()
        guard case .loaded(let detail) = viewModel.state else { return XCTFail("Not loaded") }

        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await viewModel.remove(item: detail.items[0])

        XCTAssertEqual(ids(viewModel), ["a", "b"])
        XCTAssertEqual(viewModel.removalErrorMessage, "Unable to remove \"a\". Please try again.")
    }

    func testSuccessfulRemoveStaysRemovedWhenTheReloadFails() async {
        let viewModel = await removeFirst(deleteStatus: 204) { _ in throw URLError(.timedOut) }

        XCTAssertEqual(ids(viewModel), ["b"])
    }

    func testLoadsEveryPageOfALongList() async {
        var requests = 0
        MockURLProtocol.requestHandler = { request in
            requests += 1
            return self.respond(request, 200, self.page(["m\(requests)"], next: requests < 25 ? "c\(requests)" : nil))
        }
        let viewModel = makeViewModel()

        await viewModel.load()

        XCTAssertEqual(ids(viewModel)?.count, 25)
    }

    func testReleaseDateAndIMDbLink() {
        func movie(_ date: String?, imdbId: String?) -> Movie {
            Movie(id: 1, tmdbId: 603, title: "A & B", releaseDate: date, posterPath: nil, overview: nil, imdbId: imdbId)
        }

        XCTAssertEqual(movie("1999-03-31", imdbId: nil).formattedReleaseDate, "Mar 31, 1999")
        XCTAssertEqual(movie(nil, imdbId: nil).formattedReleaseDate, "Release date TBA")
        XCTAssertEqual(movie("2026-02-30", imdbId: nil).formattedReleaseDate, "Release date TBA")
        XCTAssertEqual(
            movie(nil, imdbId: "tt0133093").imdbURL(websiteURL: website).absoluteString,
            "https://www.imdb.com/title/tt0133093/"
        )
        XCTAssertEqual(
            movie(nil, imdbId: nil).imdbURL(websiteURL: website).absoluteString,
            "https://api.moviecal.test/api/movies/imdb/603?title=A%20%26%20B"
        )
    }
}
