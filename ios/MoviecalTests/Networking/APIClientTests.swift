import XCTest
@testable import Moviecal

private struct StubTokenProvider: AuthTokenProviding {
    let token: String

    func currentAccessToken() async throws -> String {
        token
    }
}

private struct FailingTokenProvider: AuthTokenProviding {
    struct Failure: Error, Equatable {}

    func currentAccessToken() async throws -> String {
        throw Failure()
    }
}

final class APIClientTests: XCTestCase {
    private var client: APIClient!
    private var baseURL: URL!

    override func setUp() {
        super.setUp()
        baseURL = URL(string: "https://api.moviecal.test")!
        client = APIClient(
            environment: APIEnvironment(baseURL: baseURL),
            tokenProvider: StubTokenProvider(token: "test-access-token"),
            session: MockURLProtocol.makeSession()
        )
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        client = nil
        baseURL = nil
        super.tearDown()
    }

    private func jsonResponse(statusCode: Int, url: URL, body: Data) -> HTTPURLResponse {
        HTTPURLResponse(
            url: url,
            statusCode: statusCode,
            httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "application/json"]
        )!
    }

    // MARK: - Success cases

    func testFetchWatchlistDecodesItemsAndSendsBearerToken() async throws {
        let json = """
        {
          "items": [
            {
              "id": "watchlist-item-1",
              "addedAt": "2026-06-13T05:00:00.000Z",
              "movie": {
                "id": 42,
                "tmdbId": 603,
                "title": "The Matrix",
                "releaseDate": "1999-03-31",
                "posterPath": "/matrix.jpg",
                "overview": "A hacker discovers the truth."
              }
            }
          ]
        }
        """.data(using: .utf8)!

        var capturedRequest: URLRequest?
        MockURLProtocol.requestHandler = { request in
            capturedRequest = request
            return (self.jsonResponse(statusCode: 200, url: request.url!, body: json), json)
        }

        let items = try await client.fetchWatchlist()

        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items[0].id, "watchlist-item-1")
        XCTAssertEqual(items[0].addedAt, "2026-06-13T05:00:00.000Z")
        XCTAssertEqual(items[0].movie, Movie(
            id: 42,
            tmdbId: 603,
            title: "The Matrix",
            releaseDate: "1999-03-31",
            posterPath: "/matrix.jpg",
            overview: "A hacker discovers the truth."
        ))

        XCTAssertEqual(capturedRequest?.httpMethod, "GET")
        XCTAssertEqual(capturedRequest?.url?.path, "/api/v1/watchlist")
        XCTAssertEqual(capturedRequest?.value(forHTTPHeaderField: "Authorization"), "Bearer test-access-token")
    }

    func testAddWatchlistItemEncodesBodyAndDecodesItem() async throws {
        let json = """
        {
          "item": {
            "id": "watchlist-item-2",
            "addedAt": "2026-06-14T05:00:00.000Z",
            "movie": {
              "id": 43,
              "tmdbId": 604,
              "title": "The Matrix Reloaded",
              "releaseDate": "2003-05-15",
              "posterPath": null,
              "overview": null
            }
          }
        }
        """.data(using: .utf8)!

        var capturedRequest: URLRequest?
        MockURLProtocol.requestHandler = { request in
            capturedRequest = request
            return (self.jsonResponse(statusCode: 201, url: request.url!, body: json), json)
        }

        let item = try await client.addWatchlistItem(tmdbId: 604)

        XCTAssertEqual(item.id, "watchlist-item-2")
        XCTAssertNil(item.movie.posterPath)
        XCTAssertNil(item.movie.overview)

        XCTAssertEqual(capturedRequest?.httpMethod, "POST")
        XCTAssertEqual(capturedRequest?.value(forHTTPHeaderField: "Content-Type"), "application/json")

        let sentBody = try XCTUnwrap(capturedRequest?.httpBodyStreamData() ?? capturedRequest?.httpBody)
        let decoded = try JSONSerialization.jsonObject(with: sentBody) as? [String: Any]
        XCTAssertEqual(decoded?["tmdbId"] as? Int, 604)
    }

    func testSetWatchedPutsAndDeletesTheMarkAndReadsWatchedAt() async throws {
        var methods: [String] = []
        MockURLProtocol.requestHandler = { request in
            methods.append(request.httpMethod!)
            XCTAssertEqual(request.url?.path, "/api/v1/watchlists/s1/items/a/watched")
            let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!
            let watchedAt = request.httpMethod == "PUT" ? #""2026-06-20T00:00:00.000Z""# : "null"
            return (response, Data(#"{"id":"a","watchedAt":\#(watchedAt)}"#.utf8))
        }
        let marked = try await client.setWatched(true, itemId: "a", inWatchlist: "s1")
        let unmarked = try await client.setWatched(false, itemId: "a", inWatchlist: "s1")

        XCTAssertEqual(marked, "2026-06-20T00:00:00.000Z")
        XCTAssertNil(unmarked)
        XCTAssertEqual(methods, ["PUT", "DELETE"])
    }

    func testListItemsDecodeWatchedAt() throws {
        let body = #"{"id":"a","addedAt":"x","watchedAt":"2026-06-20T00:00:00.000Z","movie":{"id":1,"tmdbId":603,"title":"T","releaseDate":null,"posterPath":null,"overview":null}}"#

        let item = try JSONDecoder().decode(WatchlistItem.self, from: Data(body.utf8))

        XCTAssertEqual(item.watchedAt, "2026-06-20T00:00:00.000Z")
    }

    func testRemoveWatchlistItemSendsExpectedBodyAndSucceedsOn204() async throws {
        var capturedRequest: URLRequest?
        MockURLProtocol.requestHandler = { request in
            capturedRequest = request
            return (self.jsonResponse(statusCode: 204, url: request.url!, body: Data()), Data())
        }

        try await client.removeWatchlistItem(watchlistItemId: "watchlist-item-1")

        XCTAssertEqual(capturedRequest?.httpMethod, "DELETE")
        let sentBody = try XCTUnwrap(capturedRequest?.httpBodyStreamData() ?? capturedRequest?.httpBody)
        let decoded = try JSONSerialization.jsonObject(with: sentBody) as? [String: Any]
        XCTAssertEqual(decoded?["watchlistItemId"] as? String, "watchlist-item-1")
    }

    func testSearchMoviesEncodesQueryAndDecodesResults() async throws {
        let json = """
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

        var capturedRequest: URLRequest?
        MockURLProtocol.requestHandler = { request in
            capturedRequest = request
            return (self.jsonResponse(statusCode: 200, url: request.url!, body: json), json)
        }

        let results = try await client.searchMovies(query: "the matrix")

        XCTAssertEqual(results.count, 1)
        XCTAssertEqual(results[0].tmdbId, 603)
        XCTAssertEqual(results[0].id, 603)

        let components = try XCTUnwrap(capturedRequest?.url.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false) })
        XCTAssertEqual(components.path, "/api/v1/movies/search")
        XCTAssertEqual(components.queryItems, [URLQueryItem(name: "q", value: "the matrix")])
    }

    func testFetchCalendarSubscriptionURLDecodesURL() async throws {
        let json = """
        { "subscriptionUrl": "https://moviecal.example/api/calendar/AbC123" }
        """.data(using: .utf8)!

        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 200, url: request.url!, body: json), json)
        }

        let url = try await client.fetchCalendarSubscriptionURL()

        XCTAssertEqual(url, URL(string: "https://moviecal.example/api/calendar/AbC123"))
    }

    func testRotateCalendarSubscriptionURLUsesPOSTAndDecodesNewURL() async throws {
        let json = """
        { "subscriptionUrl": "https://moviecal.example/api/calendar/NewToken" }
        """.data(using: .utf8)!

        var capturedRequest: URLRequest?
        MockURLProtocol.requestHandler = { request in
            capturedRequest = request
            return (self.jsonResponse(statusCode: 200, url: request.url!, body: json), json)
        }

        let url = try await client.rotateCalendarSubscriptionURL()

        XCTAssertEqual(url, URL(string: "https://moviecal.example/api/calendar/NewToken"))
        XCTAssertEqual(capturedRequest?.httpMethod, "POST")
    }

    // MARK: - Error mapping

    func testUnauthorizedSurfacesDistinctAuthExpiredErrorWithoutRetry() async throws {
        var requestCount = 0
        MockURLProtocol.requestHandler = { request in
            requestCount += 1
            let body = #"{ "error": "Unauthorized." }"#.data(using: .utf8)!
            return (self.jsonResponse(statusCode: 401, url: request.url!, body: body), body)
        }

        do {
            _ = try await client.fetchWatchlist()
            XCTFail("Expected authenticationExpired to be thrown")
        } catch let error as APIClientError {
            XCTAssertEqual(error, .authenticationExpired)
        }

        XCTAssertEqual(requestCount, 1, "the client must not silently retry after a 401")
    }

    func testBadRequestMapsToInvalidRequestWithServerMessage() async throws {
        let body = #"{ "error": "tmdbId is required." }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 400, url: request.url!, body: body), body)
        }

        do {
            _ = try await client.addWatchlistItem(tmdbId: 0)
            XCTFail("Expected invalidRequest to be thrown")
        } catch let error as APIClientError {
            XCTAssertEqual(error, .invalidRequest(message: "tmdbId is required."))
        }
    }

    func testForbiddenMapsToAccessDenied() async throws {
        let body = #"{ "error": "Access denied." }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 403, url: request.url!, body: body), body)
        }

        do {
            _ = try await client.fetchWatchlist()
            XCTFail("Expected accessDenied to be thrown")
        } catch let error as APIClientError {
            XCTAssertEqual(error, .accessDenied(message: "Access denied."))
        }
    }

    func testNotFoundMapsToNotFound() async throws {
        let body = #"{ "error": "Watchlist item not found." }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 404, url: request.url!, body: body), body)
        }

        do {
            try await client.removeWatchlistItem(watchlistItemId: "missing")
            XCTFail("Expected notFound to be thrown")
        } catch let error as APIClientError {
            XCTAssertEqual(error, .notFound(message: "Watchlist item not found."))
        }
    }

    func testServerErrorMapsToServerError() async throws {
        let body = #"{ "error": "Unexpected error." }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 500, url: request.url!, body: body), body)
        }

        do {
            _ = try await client.fetchWatchlist()
            XCTFail("Expected serverError to be thrown")
        } catch let error as APIClientError {
            XCTAssertEqual(error, .serverError(message: "Unexpected error."))
        }
    }

    func testServiceUnavailableMapsToServiceUnavailable() async throws {
        let body = #"{ "error": "Movie search is unavailable until TMDb is configured." }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 503, url: request.url!, body: body), body)
        }

        do {
            _ = try await client.searchMovies(query: "matrix")
            XCTFail("Expected serviceUnavailable to be thrown")
        } catch let error as APIClientError {
            XCTAssertEqual(
                error,
                .serviceUnavailable(message: "Movie search is unavailable until TMDb is configured.")
            )
        }
    }

    func testRateLimitedCodeMapsToItsOwnErrorOnAnyRoute() async throws {
        let body = Data(#"{ "error": "TMDb is temporarily unavailable.", "code": "rate_limited" }"#.utf8)
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 503, url: request.url!, body: body), body)
        }

        for request in [
            { _ = try await self.client.searchMovies(query: "matrix") },
            { _ = try await self.client.fetchMovieDetails(tmdbId: 603) },
            { _ = try await self.client.addWatchlistItem(tmdbId: 603) },
        ] as [() async throws -> Void] {
            do {
                try await request()
                XCTFail("Expected rateLimited to be thrown")
            } catch {
                XCTAssertEqual(error as? APIClientError, .rateLimited)
                XCTAssertEqual(error.tooManyLookupsText, "Too many movie lookups are happening right now. Wait a minute, then try again.")
            }
        }
        XCTAssertNil(APIClientError.serviceUnavailable(message: "No.").tooManyLookupsText)
    }

    func testShowtimesLimitsDecode() async throws {
        let body = Data("""
        { "radiusMiles": 30, "sources": [
          { "name": "Other theater", "credit": null, "status": "limit-reached", "resetsAt": "2027-01-04T00:00:00.000Z", "theaters": [] },
          { "name": "AMC", "credit": null, "status": "busy", "theaters": [] }
        ] }
        """.utf8)
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 200, url: request.url!, body: body), body)
        }

        let answer = try await client.fetchShowtimes(tmdbId: 603, zip: "02134", date: "2026-12-26")

        XCTAssertEqual(answer.sources.map(\.status), [.limitReached, .busy])
        XCTAssertEqual(answer.sources.map(\.resetsAt), ["2027-01-04T00:00:00.000Z", nil])
    }

    func testMalformedResponseBodyMapsToDecodingFailed() async throws {
        let body = #"{ "items": "not-an-array" }"#.data(using: .utf8)!
        MockURLProtocol.requestHandler = { request in
            (self.jsonResponse(statusCode: 200, url: request.url!, body: body), body)
        }

        do {
            _ = try await client.fetchWatchlist()
            XCTFail("Expected decodingFailed to be thrown")
        } catch let error as APIClientError {
            guard case .decodingFailed = error else {
                return XCTFail("Expected decodingFailed, got \(error)")
            }
        }
    }

    func testFetchShowtimesSendsTheSearchAndDecodesTheAnswer() async throws {
        var capturedRequest: URLRequest?
        MockURLProtocol.requestHandler = { request in
            capturedRequest = request
            let json = ShowtimesFixtures.answerJSON
            return (self.jsonResponse(statusCode: 200, url: request.url!, body: json), json)
        }

        let answer = try await client.fetchShowtimes(tmdbId: 603, zip: "02134", date: "2026-12-26")

        XCTAssertEqual(capturedRequest?.httpMethod, "GET")
        XCTAssertEqual(capturedRequest?.url?.path, "/api/v1/showtimes")
        XCTAssertEqual(capturedRequest?.url?.query, "tmdb_id=603&zip=02134&date=2026-12-26")
        XCTAssertEqual(capturedRequest?.value(forHTTPHeaderField: "Authorization"), "Bearer test-access-token")
        XCTAssertEqual(answer.radiusMiles, 30)
        XCTAssertEqual(answer.sources.map(\.name), ["Other theater", "AMC"])
        // A status this version doesn't know counts as no answer.
        XCTAssertEqual(answer.sources.map(\.status), [.ok, .unavailable])
        XCTAssertEqual(answer.sources[0].credit?.link, URL(string: "https://api-cinema.com"))
        XCTAssertNil(answer.sources[0].nearestFarther)
        let theater = try XCTUnwrap(answer.sources[0].theaters.first)
        XCTAssertEqual(theater.placeText, "Collierville · 4.1 miles away")
        XCTAssertEqual(theater.showings.map(\.bookingLink), [nil, URL(string: "https://tickets.example.test/s2")])
        XCTAssertEqual(theater.showings[1].format, "IMAX")
    }

    func testTransportFailureMapsToTransportFailed() async throws {
        MockURLProtocol.requestHandler = { _ in
            throw URLError(.notConnectedToInternet)
        }

        do {
            _ = try await client.fetchWatchlist()
            XCTFail("Expected transportFailed to be thrown")
        } catch let error as APIClientError {
            guard case .transportFailed = error else {
                return XCTFail("Expected transportFailed, got \(error)")
            }
        }
    }

    func testTokenProviderFailurePropagatesWithoutNetworkCall() async throws {
        let failingClient = APIClient(
            environment: APIEnvironment(baseURL: baseURL),
            tokenProvider: FailingTokenProvider(),
            session: MockURLProtocol.makeSession()
        )

        var requestMade = false
        MockURLProtocol.requestHandler = { request in
            requestMade = true
            return (self.jsonResponse(statusCode: 200, url: request.url!, body: Data()), Data())
        }

        do {
            _ = try await failingClient.fetchWatchlist()
            XCTFail("Expected the token provider's error to propagate")
        } catch is FailingTokenProvider.Failure {
            // expected
        }

        XCTAssertFalse(requestMade, "no network call should happen when the token provider fails")
    }
}

extension URLRequest {
    /// `httpBody` is nil for requests replayed through `URLProtocol`; the body
    /// is available on `httpBodyStream` instead.
    func httpBodyStreamData() -> Data? {
        guard let stream = httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }

        var data = Data()
        let bufferSize = 4096
        var buffer = [UInt8](repeating: 0, count: bufferSize)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: bufferSize)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}
