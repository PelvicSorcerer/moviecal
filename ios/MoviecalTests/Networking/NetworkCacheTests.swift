import XCTest
@testable import Moviecal

/// Every person and email here is made up.
final class NetworkCacheTests: XCTestCase {
    private var directory: URL!
    private var cache: URLCache!
    private var defaults: UserDefaults!
    private let suite = "NetworkCacheTests"

    override func setUp() {
        super.setUp()
        directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        cache = URLCache(memoryCapacity: 1_000_000, diskCapacity: 10_000_000, directory: directory)
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        MockURLProtocol.cacheStoragePolicy = .notAllowed
        defaults.removePersistentDomain(forName: suite)
        try? FileManager.default.removeItem(at: directory)
        super.tearDown()
    }

    /// List members' emails, and friends' names.
    func testRepliesAboutOtherPeopleAreNotSavedInTheCache() async throws {
        var requests: [String: URLRequest] = [:]
        MockURLProtocol.cacheStoragePolicy = .allowed
        MockURLProtocol.requestHandler = { request in
            let path = request.url!.path
            requests[path] = request
            let body = path.hasSuffix("/members")
                ? #"{"members":[{"id":"m1","userId":"u1","role":"editor","email":"sam@example.com","acceptedAt":null}]}"#
                : #"{"items":[],"movies":[],"plans":[]}"#
            let response = HTTPURLResponse(
                url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                // What the live API sends.
                headerFields: ["Cache-Control": "public, max-age=0, must-revalidate"]
            )!
            return (response, Data(body.utf8))
        }
        let client = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: FixedAuthTokenProvider(accessToken: "token"),
            session: MockURLProtocol.makeSession(cache: cache)
        )

        let members = try await client.fetchMembers(watchlistId: "s1")
        XCTAssertEqual(members.map(\.email), ["sam@example.com"])
        _ = try await client.fetchSharedMovies()
        _ = try await client.fetchMoviesInCommon()
        _ = try await client.fetchPlans()
        // This body isn't a movie's details, which doesn't matter to the cache.
        _ = try? await client.fetchMovieDetails(tmdbId: 603)
        // Saved the usual way, which shows this cache would have kept the others too.
        _ = try await client.fetchWatchlist()

        let watchlist = try XCTUnwrap(requests["/api/v1/watchlist"])
        for _ in 0..<50 where cache.cachedResponse(for: watchlist) == nil {
            try await Task.sleep(for: .milliseconds(100))
        }
        XCTAssertNotNil(cache.cachedResponse(for: watchlist))
        for path in ["watchlists/s1/members", "friends/movies", "friends/movies-by-circle", "friends/plans", "movies/603"] {
            XCTAssertNil(cache.cachedResponse(for: try XCTUnwrap(requests["/api/v1/\(path)"])), path)
        }
    }

    func testCleanupEmptiesTheCacheOnce() async throws {
        let request = URLRequest(url: URL(string: "https://api.moviecal.test/api/v1/watchlists/s1/members")!)
        let cleanup = NetworkCacheCleanup(cache: cache, defaults: defaults, settlingTime: .zero)

        // On disk first, like a reply saved before the update.
        save(request)
        try await waitForEmailOnDisk(true)

        // iOS empties the cache a moment later. A lookup before the files are
        // gone reads the reply back into memory, so check the files first.
        await cleanup.runIfNeeded()
        try await waitForEmailOnDisk(false)
        XCTAssertNil(cache.cachedResponse(for: request))

        // A second run leaves the cache alone.
        save(request)
        try await waitForEmailOnDisk(true)
        await cleanup.runIfNeeded()
        try await Task.sleep(for: .seconds(1))
        XCTAssertTrue(emailIsOnDisk())
        XCTAssertNotNil(cache.cachedResponse(for: request))
    }

    func testCleanupCutShortRunsAgain() async {
        let cleanup = NetworkCacheCleanup(cache: cache, defaults: defaults, settlingTime: .seconds(60))
        let run = Task { await cleanup.runIfNeeded() }
        run.cancel()
        await run.value
        XCTAssertFalse(defaults.bool(forKey: NetworkCacheCleanup.doneKey))
    }

    /// Allows as long as the app waits before it calls the clean-up done.
    private func waitForEmailOnDisk(_ expected: Bool, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + NetworkCacheCleanup().settlingTime
        while emailIsOnDisk() != expected, ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(50))
        }
        XCTAssertEqual(emailIsOnDisk(), expected, line: line)
    }

    private func emailIsOnDisk() -> Bool {
        let files = FileManager.default.enumerator(at: directory, includingPropertiesForKeys: nil)
        while let file = files?.nextObject() as? URL {
            if let data = try? Data(contentsOf: file), data.range(of: Data("sam@example.com".utf8)) != nil { return true }
        }
        return false
    }

    private func save(_ request: URLRequest) {
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
        cache.storeCachedResponse(CachedURLResponse(response: response, data: Data("sam@example.com".utf8)), for: request)
    }
}
