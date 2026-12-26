import SwiftUI
import XCTest
@testable import Moviecal

/// Stands in for Spotlight.
@MainActor
private final class FakeSiriIndex: SiriIndex {
    private(set) var movies: [Int: MovieEntity] = [:]
    private(set) var lists: [String: WatchlistEntity] = [:]
    private(set) var log: [String] = []
    var failing = false
    /// Runs in the middle of adding.
    var whileAdding: () -> Void = {}

    private func record(_ call: String) throws {
        log.append(call)
        if failing { throw URLError(.unknown) }
    }

    func add(movies: [MovieEntity], lists: [WatchlistEntity]) async throws {
        try record("add")
        whileAdding()
        await Task.yield()
        for movie in movies { self.movies[movie.id] = movie }
        for list in lists { self.lists[list.id] = list }
    }

    func remove(movieIDs: [Int], listIDs: [String]) async throws {
        try record("remove \(movieIDs) \(listIDs)")
        movieIDs.forEach { movies[$0] = nil }
        listIDs.forEach { lists[$0] = nil }
    }

    func removeAll() async throws {
        try record("removeAll")
        movies = [:]
        lists = [:]
    }
}

@MainActor
final class SiriLibraryTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var index: FakeSiriIndex!
    private var library: SiriLibrary!
    private var fileURL: URL!
    private var clock = Date(timeIntervalSince1970: 1_800_000_000)
    /// The movies on each list, by list ID. "p" is the personal one.
    private var server: [String: [Int]] = [:]
    private var brokenLists: [String: Int] = [:]
    private var onRequest: (String) -> Void = { _ in }

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        signIn()
        index = FakeSiriIndex()
        server = ["p": [1, 2], "h": [2, 3]]
        brokenLists = [:]
        onRequest = { _ in }
        fileURL = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
        library = makeLibrary()
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path.replacingOccurrences(of: "/api/v1/", with: "")
            self.onRequest(path)
            let (status, body) = self.reply(to: path)
            return (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: fileURL)
    }

    private func signIn() {
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
    }

    private var account: UUID? { authClient.currentSession?.user.id }

    private func makeAPIClient() -> APIClient {
        APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient),
            session: MockURLProtocol.makeSession()
        )
    }

    private func makeLibrary() -> SiriLibrary {
        SiriLibrary(apiClient: makeAPIClient(), authClient: authClient, index: index, fileURL: fileURL, now: { self.clock })
    }

    private func reply(to path: String) -> (Int, String) {
        func list(_ id: String) -> String {
            let (kind, name) = id == "p" ? ("personal", "Personal") : ("shared", "Horror")
            return #"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","ownerUserId":"u","role":"owner","canEdit":true}"#
        }
        let page = #""page":{"limit":100,"nextCursor":null}"#
        if path == "watchlists" {
            return (200, #"{"watchlists":[\#(server.keys.sorted().reversed().map(list).joined(separator: ","))],\#(page)}"#)
        }
        let id = path.replacingOccurrences(of: "watchlists/", with: "")
        if let status = brokenLists[id] { return (status, #"{"error":"No."}"#) }
        guard let movies = server[id] else { return (404, #"{"error":"No."}"#) }
        let items = movies.map {
            #"{"id":"\#(id)\#($0)","addedAt":"2026-12-01T00:00:00Z","watchedAt":null,"movie":{"id":\#($0),"tmdbId":\#($0),"title":"Movie \#($0)","releaseDate":"2021-09-15","posterPath":null,"overview":"Sand."}}"#
        }
        return (200, #"{"watchlist":\#(list(id)),"items":[\#(items.joined(separator: ","))],\#(page)}"#)
    }

    private func assertIndexed(_ movies: [Int], _ lists: [String], file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(index.movies.keys.sorted(), movies, file: file, line: line)
        XCTAssertEqual(index.lists.keys.sorted(), lists, file: file, line: line)
    }

    // MARK: - What goes in

    func testListsAndTheirMoviesGoInUnderTheAppsNames() async {
        await library.sync()

        assertIndexed([1, 2, 3], ["h", "p"])
        XCTAssertEqual(index.lists["p"]?.name, "My Watchlist")
        XCTAssertEqual(library.movie(id: 3)?.title, "Movie 3")
        XCTAssertEqual(library.list(id: "h")?.name, "Horror")
        let attributes = index.movies[1]?.attributeSet
        XCTAssertEqual(attributes?.title, "Movie 1")
        XCTAssertEqual(attributes?.contentDescription, "2021 · Sand.")
        XCTAssertEqual(index.lists["h"]?.attributeSet.contentDescription, "Shared MovieCal list")
    }

    func testAnUnchangedLibraryIsAddedAgainOnlyAfterADay() async {
        await library.sync()
        await library.sync()
        XCTAssertEqual(index.log, ["removeAll", "add"])

        clock += 25 * 60 * 60
        await library.sync()
        XCTAssertEqual(index.log, ["removeAll", "add", "remove [] []", "add"])
    }

    // MARK: - What comes out

    func testALostListAndItsMoviesComeOut() async {
        await library.sync()
        server["h"] = nil
        await library.sync()

        // Movie 2 is still on the person's own list.
        assertIndexed([1, 2], ["p"])
        XCTAssertNil(library.movie(id: 3))
        XCTAssertNil(library.list(id: "h"))
    }

    func testAListRefusedWhileLoadingComesOutAndOneThatFailsStays() async {
        await library.sync()
        brokenLists = ["h": 500]
        server["p"] = [1]
        await library.sync()
        assertIndexed([1, 2, 3], ["h", "p"])

        brokenLists = ["h": 403]
        await library.sync()
        assertIndexed([1], ["p"])
    }

    func testSigningOutEmptiesTheIndex() async {
        library.accountChanged(to: account)
        await library.sync()
        library.show(Movie(id: 9, tmdbId: 9, title: "Shown", releaseDate: nil, posterPath: nil, overview: nil))
        authClient.emit(.signedOut, session: nil)
        library.accountChanged(to: nil)

        XCTAssertNil(library.movie(id: 1), "Nothing is found from the moment of signing out")
        XCTAssertNil(library.movie(id: 9))
        await library.sync()
        assertIndexed([], [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: fileURL.path))
    }

    func testAnotherAccountStartsEmpty() async {
        library.accountChanged(to: account)
        await library.sync()
        signIn()
        server = ["p": [7]]
        library.accountChanged(to: account)
        XCTAssertNil(library.movie(id: 1))
        await library.sync()

        assertIndexed([7], ["p"])
    }

    func testSigningOutDuringASyncLeavesNothing() async {
        onRequest = { path in
            guard path == "watchlists/h" else { return }
            DispatchQueue.main.sync {
                self.authClient.emit(.signedOut, session: nil)
                self.library.accountChanged(to: nil)
            }
        }
        await library.sync()
        await library.sync()
        assertIndexed([], [])
        XCTAssertFalse(index.log.contains("add"))
    }

    func testSigningOutWhileAddingLeavesNothing() async {
        index.whileAdding = {
            self.authClient.emit(.signedOut, session: nil)
            self.library.accountChanged(to: nil)
        }
        await library.sync()
        await library.sync()
        assertIndexed([], [])
        XCTAssertFalse(FileManager.default.fileExists(atPath: fileURL.path))
    }

    func testAFailedClearingIsTriedAgain() async {
        await library.sync()
        index.failing = true
        authClient.emit(.signedOut, session: nil)
        library.accountChanged(to: nil)
        await library.sync()
        assertIndexed([1, 2, 3], ["h", "p"])

        index.failing = false
        await library.sync()
        assertIndexed([], [])
    }

    // MARK: - Starting again

    func testTheNextLaunchKnowsWhatIsInTheIndex() async {
        await library.sync()
        library = makeLibrary()
        XCTAssertEqual(library.movie(id: 1)?.title, "Movie 1")
        server["h"] = nil
        await library.sync()

        assertIndexed([1, 2], ["p"])
        XCTAssertEqual(index.log.filter { $0 == "removeAll" }.count, 1)
    }

    func testWithoutItsFileTheIndexStartsOver() async throws {
        await library.sync()
        try FileManager.default.removeItem(at: fileURL)
        library = makeLibrary()
        server = ["p": [1]]
        await library.sync()

        assertIndexed([1], ["p"])
    }

    func testReindexingAddsOnlyWhatWasAskedFor() async throws {
        await library.sync()
        try await index.removeAll()
        await library.reindex(movieIDs: [2, 99], listIDs: [])
        assertIndexed([2], [])
        await library.reindex(movieIDs: [])
        assertIndexed([2], ["h", "p"])
    }

    // MARK: - On screen

    func testSiriCanLookUpAMovieOnScreen() async {
        let watchlist = SiriWatchlistService(
            apiClient: makeAPIClient(), authClient: authClient,
            recentMovies: RecentMovieStore(fileURL: fileURL.appendingPathExtension("recent")), library: library
        )
        XCTAssertTrue(watchlist.movies(ids: [9]).isEmpty)
        library.show(Movie(id: 4, tmdbId: 9, title: "Alien", releaseDate: "1979-05-25", posterPath: nil, overview: nil))

        XCTAssertEqual(watchlist.movies(ids: [9]).map(\.title), ["Alien"])
    }

    // MARK: - When to look again

    func testOnlyChangesToListsCount() {
        func changes(_ method: String, _ path: String, _ status: Int = 200) -> Bool {
            var request = URLRequest(url: URL(string: "https://api.moviecal.test/api/v1/\(path)")!)
            request.httpMethod = method
            return APIClient.changesLists(
                request, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            )
        }
        for (method, path) in [
            ("POST", "watchlist"), ("POST", "watchlists"), ("PATCH", "watchlists/h"), ("DELETE", "watchlists/h"),
            ("POST", "watchlists/h/items"), ("DELETE", "watchlists/h/items/1"), ("DELETE", "watchlists/h/membership"),
            ("POST", "invites/accept"),
        ] {
            XCTAssertTrue(changes(method, path), "\(method) \(path)")
        }
        for (method, path) in [
            ("GET", "watchlists"), ("PUT", "watchlists/h/items/1/watched"), ("POST", "watchlists/h/invite"),
            ("DELETE", "watchlists/h/members/m"), ("POST", "invites/preview"), ("POST", "calendar-token"),
        ] {
            XCTAssertFalse(changes(method, path), "\(method) \(path)")
        }
        XCTAssertFalse(changes("POST", "watchlists", 500))
    }

    func testTheAppHearsAboutAChange() async throws {
        let apiClient = makeAPIClient()
        var calls = 0
        apiClient.onListsChanged = { calls += 1 }
        _ = try await apiClient.fetchWatchlists()
        XCTAssertEqual(calls, 0)
        MockURLProtocol.requestHandler = { request in
            (HTTPURLResponse(url: request.url!, statusCode: 204, httpVersion: nil, headerFields: nil)!, Data())
        }
        try await apiClient.leaveSharedWatchlist(id: "h")
        XCTAssertEqual(calls, 1)
    }
}
