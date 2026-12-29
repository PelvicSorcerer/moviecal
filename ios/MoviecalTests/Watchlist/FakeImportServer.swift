import Foundation
@testable import Moviecal

/// Answers the three requests of an import. A line containing "Ambiguous" has
/// no confident match, and one containing "★ x" holds no title.
final class FakeImportServer {
    var failingLines: Set<String> = []
    var failingAdds: Set<Int> = []
    /// Lines and adds that fail because of too many movie lookups.
    var isLimited = false
    var alreadyOnList: Set<Int> = []
    /// Whether someone has put the list in order.
    var isArranged = false
    var canChangeOrder = true
    private(set) var matchedLines: [String] = []
    private(set) var matchedQueries: [String] = []
    private(set) var added: [Int] = []
    private let lock = NSLock()

    static func id(_ line: String) -> Int {
        line.unicodeScalars.reduce(7) { ($0 &* 31 &+ Int($1.value)) % 1_000_003 }
    }

    static func makeClient() -> APIClient {
        APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: ImportStubTokenProvider(),
            session: MockURLProtocol.makeSession()
        )
    }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.lock()
        defer { lock.unlock() }
        let components = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)!
        switch components.path {
        case "/api/v1/watchlists":
            return respond(request, 200, """
            { "watchlists": [
              { "id": "s1", "kind": "shared", "name": "Movie Night", "ownerUserId": "u2", "role": "editor", "canEdit": true },
              { "id": "p1", "kind": "personal", "name": "Watchlist", "ownerUserId": "u1", "role": "owner", "canEdit": true },
              { "id": "r1", "kind": "shared", "name": "Read only", "ownerUserId": "u2", "role": "editor", "canEdit": false }
            ], "page": { "limit": 50, "nextCursor": null } }
            """)
        case "/api/v1/movies/match":
            let line = components.queryItems!.first { $0.name == "line" }!.value!
            matchedLines.append(line)
            matchedQueries.append(components.percentEncodedQuery!)
            if isLimited { return limited(request) }
            if failingLines.contains(line) { return respond(request, 503, #"{ "error": "Busy." }"#) }
            if line.contains("★ x") {
                return respond(request, 200, #"{ "query": null, "candidates": [], "confidentId": null }"#)
            }
            let id = Self.id(line)
            let confident = line.contains("Ambiguous") ? "null" : String(id)
            return respond(request, 200, """
            { "query": { "line": "x", "title": "\(line)", "year": null },
              "candidates": [{ "tmdbId": \(id), "title": "\(line)", "releaseDate": "1995-12-15", "posterPath": null, "overview": null }],
              "confidentId": \(confident) }
            """)
        case let path where request.httpMethod == "GET" && path.hasPrefix("/api/v1/watchlists/"):
            let waiting = added.map { id in
                """
                , { "id": "i\(id)", "addedAt": "2026-07-13T05:00:00.000Z", "movie":
                  { "id": \(id), "tmdbId": \(id), "title": "Added", "releaseDate": null, "posterPath": null, "overview": null } }
                """
            }.joined()
            return respond(request, 200, """
            { "watchlist": { "id": "p1", "kind": "personal", "name": "Watchlist", "ownerUserId": "u1", "role": "owner", "canEdit": true },
              "items": [{ "id": "i1", "addedAt": "2026-06-13T05:00:00.000Z", "watchedAt": null,
                "listPlace": \(isArranged ? #"{ "position": 1 }"# : "null"),
                "movie": { "id": 1, "tmdbId": 1, "title": "First", "releaseDate": null, "posterPath": null, "overview": null } }\(waiting)],
              "page": { "limit": 50, "nextCursor": null }, "listOrder": { "arranged": \(isArranged), "canChange": \(canChangeOrder) } }
            """)
        default:
            let body = try JSONSerialization.jsonObject(with: Self.body(of: request)) as! [String: Int]
            let id = body["tmdbId"]!
            if isLimited { return limited(request) }
            if failingAdds.contains(id) { return respond(request, 500, #"{ "error": "Nope." }"#) }
            added.append(id)
            let created = !alreadyOnList.contains(id)
            return respond(request, created ? 201 : 200, #"{ "created": \#(created) }"#)
        }
    }

    private func limited(_ request: URLRequest) -> (HTTPURLResponse, Data) {
        respond(request, 503, #"{ "error": "TMDb is temporarily unavailable.", "code": "rate_limited" }"#)
    }

    private func respond(_ request: URLRequest, _ status: Int, _ body: String) -> (HTTPURLResponse, Data) {
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
        return (response, Data(body.utf8))
    }

    /// `URLSession` hands a protocol the body as a stream.
    static func body(of request: URLRequest) -> Data {
        guard let stream = request.httpBodyStream else { return request.httpBody ?? Data() }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let read = stream.read(&buffer, maxLength: buffer.count)
            guard read > 0 else { break }
            data.append(buffer, count: read)
        }
        return data
    }
}

private struct ImportStubTokenProvider: AuthTokenProviding {
    func currentAccessToken() async throws -> String { "test-access-token" }
}
