import Foundation
@testable import Moviecal

/// Answers the plan and showtimes requests of Ana, whose friends are in one
/// made-up circle. Those with an id like "c2-Jo" are in another, where Ana is Mum.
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
    /// Ana's id in the first circle.
    var you = "Ana"
    private let lock = NSLock()

    static let friends = ["Sam", "Priya", "Leo"].map { MovieFriend(id: $0, name: $0) }

    func start() { MockURLProtocol.requestHandler = handle }

    var lookups: [String] { requests.filter { $0.contains("showtimes") } }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.lock()
        defer { lock.unlock() }
        let url = request.url!
        requests.append("\(request.httpMethod!) \(url.path)\(url.query.map { "?\($0)" } ?? "")")
        if isOffline { throw URLError(.notConnectedToInternet) }
        if url.path.hasSuffix("/showtimes") { return reply(url, 200, showtimes) }
        if request.httpMethod == "POST" {
            let body = try JSONSerialization.jsonObject(with: FakeImportServer.body(of: request)) as! [String: Any]
            starts.append(body)
            if Set((body["memberIds"] as! [String]).map(isInSecond)).count != 1 {
                return reply(url, 404, Data(#"{ "code": "member_not_found", "error": "No." }"#.utf8))
            }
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
        let id = url.pathComponents.drop { $0 != "plans" }.dropFirst().first ?? ""
        guard var plan = plans[id] else {
            return reply(url, 404, Data(#"{ "code": "plan_not_found", "error": "No." }"#.utf8))
        }
        if request.httpMethod == "DELETE" {
            plans[id] = nil
            return reply(url, 204, Data())
        }
        if request.httpMethod == "PUT" {
            let body = try JSONSerialization.jsonObject(with: FakeImportServer.body(of: request)) as! [String: Any]
            plan[url.lastPathComponent == "pick" ? "picked" : "marked"] = body["timeId"] ?? body["timeIds"]
            plans[id] = plan
        }
        return try reply(url, 200, JSONSerialization.data(withJSONObject: ["plan": view(plan)]))
    }

    private func isInSecond(_ memberId: String) -> Bool { memberId.hasPrefix("c2-") }

    private func view(_ plan: [String: Any]) -> [String: Any] {
        let friends = plan["memberIds"] as! [String]
        let isSecond = isInSecond(friends[0])
        let you = isSecond ? "c2-Mum" : you
        let marked = plan["marked"] as? [String] ?? []
        let times = (plan["times"] as! [[String: Any]]).enumerated().map { offset, time -> [String: Any] in
            let id = "t\(offset)"
            return time.merging(["id": id, "markedBy": marked.contains(id) ? [you] : [], "isPast": false]) { old, _ in old }
        }
        return [
            "id": plan["id"]!, "circle": ["id": isSecond ? "c2" : "c1", "name": isSecond ? "Family" : "Friday Crew"],
            "pickedTimeId": plan["picked"] ?? NSNull(), "times": times, "credits": [], "canManage": true, "isOver": false,
            "movie": ["id": 1, "tmdbId": plan["tmdbId"]!, "title": "The Matrix"],
            "people": ([you] + friends).map {
                ["id": $0, "name": $0, "isYou": $0 == you, "answer": $0 == you && !marked.isEmpty ? "times" : "none"]
            },
        ]
    }

    private func reply(_ url: URL, _ status: Int, _ body: Data) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!, body)
    }
}
