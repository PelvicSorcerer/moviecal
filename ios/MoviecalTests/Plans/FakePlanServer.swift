import Foundation
@testable import Moviecal

/// Answers the plan and showtimes requests of one made-up circle.
final class FakePlanServer {
    /// The plans that exist, by id, each as it was first asked for.
    private(set) var plans: [String: [String: Any]] = [:]
    private(set) var requests: [String] = []
    /// The bodies of the requests to start a plan.
    private(set) var starts: [[String: Any]] = []
    /// What the next requests to start a plan get instead of an answer.
    var refusals: [(status: Int, code: String)] = []
    /// Carries out the next request to start a plan, but loses its reply.
    var losesReply = false
    var isOffline = false
    var showtimes = ShowtimesFixtures.answerJSON
    private let lock = NSLock()

    static let friends = ["Sam", "Priya", "Leo"].map { MovieFriend(id: $0, name: $0) }

    func start() { MockURLProtocol.requestHandler = handle }

    var lookups: [String] { requests.filter { $0.contains("showtimes") } }

    private func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.lock()
        defer { lock.unlock() }
        let url = request.url!
        requests.append("\(request.httpMethod!) \(url.path)\(url.query.map { "?\($0)" } ?? "")")
        if isOffline { throw URLError(.notConnectedToInternet) }
        if url.path.hasSuffix("/showtimes") { return reply(url, 200, showtimes) }
        if request.httpMethod == "POST" {
            let body = try JSONSerialization.jsonObject(with: FakeImportServer.body(of: request)) as! [String: Any]
            starts.append(body)
            if !refusals.isEmpty {
                let refusal = refusals.removeFirst()
                return reply(url, refusal.status, Data(#"{ "code": "\#(refusal.code)", "error": "No." }"#.utf8))
            }
            let id = body["id"] as! String
            var plan = plans[id] ?? body
            if plans[id] != nil { plan["times"] = (plan["times"] as! [Any]) + (body["times"] as! [Any]) }
            plans[id] = plan
            if losesReply {
                losesReply = false
                throw URLError(.networkConnectionLost)
            }
            return try reply(url, 201, JSONSerialization.data(withJSONObject: ["plan": view(plan)]))
        }
        if url.path.hasSuffix("/plans") {
            return try reply(url, 200, JSONSerialization.data(withJSONObject: ["plans": plans.values.map(view)]))
        }
        guard let plan = plans[url.lastPathComponent] else {
            return reply(url, 404, Data(#"{ "code": "plan_not_found", "error": "No." }"#.utf8))
        }
        return try reply(url, 200, JSONSerialization.data(withJSONObject: ["plan": view(plan)]))
    }

    private func view(_ plan: [String: Any]) -> [String: Any] {
        let people = ["Ana"] + (plan["memberIds"] as! [String])
        let times = (plan["times"] as! [[String: Any]]).enumerated().map { offset, time in
            time.merging(["id": "t\(offset)", "markedBy": [], "isPast": false]) { old, _ in old }
        }
        return [
            "id": plan["id"]!, "times": times, "credits": [], "canManage": true, "isOver": false,
            "movie": ["id": 1, "tmdbId": plan["tmdbId"]!, "title": "The Matrix"],
            "people": people.map { ["id": $0, "name": $0, "isYou": $0 == "Ana", "answer": "none"] },
        ]
    }

    private func reply(_ url: URL, _ status: Int, _ body: Data) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!, body)
    }
}
