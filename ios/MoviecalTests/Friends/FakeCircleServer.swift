import Foundation
@testable import Moviecal

/// Answers the friends requests for one made-up circle. The person is `m1`.
final class FakeCircleServer {
    static let link = "https://moviecal.pelvicsorcerer.com/friends/join/made-up-token-for-tests"

    /// The people in the circle, longest first, or nil for no circle.
    var members: [String]?
    var name = "Friday Crew"
    /// The circle that the link is to.
    var invitedTo = "Friday Crew"
    var you = "Ana"
    var hasLink = false
    var alreadyJoined = false
    /// TMDb ids of the movies in common, each with the friends who share it.
    var movies: [Int: [String]] = [:]
    /// Of those, the ones that are no news. Nil leaves the field out, as older servers do.
    var known: Set<Int>?
    /// The person's shared lists, by name.
    var lists: [(name: String, counts: Bool)] = []
    /// Movies that a list adds to `movies` while it counts.
    var listMovies: [String: [Int: [String]]] = [:]
    /// Runs before a request is answered.
    var onRequest: (String) -> Void = { _ in }
    /// What a request gets instead of an answer, by method and path.
    var refusals: [String: (status: Int, body: String)] = [:]
    /// Requests that are carried out, with their reply lost.
    var lostReplies: Set<String> = []
    private(set) var requests: [String] = []
    private(set) var urls: [String] = []
    private(set) var bodies: [[String: String]] = []
    private let lock = NSLock()

    init(members: [String]? = nil) {
        self.members = members
    }

    @MainActor
    func makeViewModel(defaults: UserDefaults = .standard) -> FriendsViewModel {
        MockURLProtocol.requestHandler = handle
        return FriendsViewModel(apiClient: FakeImportServer.makeClient(), defaults: defaults)
    }

    static func refusal(_ code: String) -> String {
        #"{ "code": "\#(code)", "error": "The server’s words." }"#
    }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.lock()
        defer { lock.unlock() }
        let url = request.url!
        let key = "\(request.httpMethod!) \(url.path.replacingOccurrences(of: "/api/v1/friends", with: ""))"
        requests.append(key)
        onRequest(key)
        urls.append(url.absoluteString)
        let sent = FakeImportServer.body(of: request)
        let body = (try? JSONDecoder().decode([String: String].self, from: sent))
            ?? (try? JSONDecoder().decode([String: Bool].self, from: sent))?.mapValues { "\($0)" } ?? [:]
        bodies.append(body)
        if let refusal = refusals[key] { return reply(url, refusal.status, refusal.body) }
        let answer = answer(key, body)
        if lostReplies.contains(key) { throw URLError(.networkConnectionLost) }
        return reply(url, answer.isEmpty ? 204 : 200, answer)
    }

    private func answer(_ key: String, _ body: [String: String]) -> String {
        switch key {
        case "GET ":
            break
        case "GET /plans":
            return #"{ "plans": [] }"#
        case "GET /movies":
            let counted = lists.filter(\.counts).compactMap { listMovies[$0.name] }
            let all = counted.reduce(movies) { $0.merging($1) { first, _ in first } }.sorted { $0.key < $1.key }.map { id, friends in
                """
                { "movie": { "id": \(id), "tmdbId": \(id), "title": "Movie \(id)", "releaseDate": null,
                  "posterPath": null, "overview": null }, "memberIds": [\(friends.map { "\"id-\($0)\"" }.joined(separator: ","))]
                  \(known.map { ", \"alreadyKnown\": \($0.contains(id))" } ?? "") }
                """
            }
            return #"{ "movies": [\#(all.joined(separator: ","))] }"#
        case "GET /lists":
            let all = lists.map { #"{ "id": "id-\#($0.name)", "name": "\#($0.name)", "counts": \#($0.counts) }"# }
            return #"{ "lists": [\#(all.joined(separator: ","))] }"#
        case _ where key.hasPrefix("PUT /lists/"):
            for index in lists.indices where key == "PUT /lists/id-\(lists[index].name)" {
                lists[index].counts = body["counts"] == "true"
            }
            return ""
        case "POST ":
            (members, you, name) = ([body["memberName"]!], body["memberName"]!, body["name"]!)
        case "PATCH ":
            name = body["name"]!
        case "PATCH /me":
            members = members?.map { $0 == you ? body["name"]! : $0 }
            you = body["name"]!
        case "DELETE /me":
            members = nil
            return ""
        case "POST /invite":
            hasLink = true
            return invite
        case "POST /preview":
            let names = #"["Sam", "Priya", "Leo", "Nina"]"#
            return #"{ "alreadyJoined": \#(alreadyJoined), "circle": { "name": "\#(invitedTo)", "memberNames": \#(names) } }"#
        case "POST /join":
            (members, you) = (["Sam", body["memberName"]!], body["memberName"]!)
        default:
            members?.removeAll { "DELETE /members/id-\($0)" == key }
            return #"{ "invite": \#(hasLink ? invite : "null") }"#
        }
        return #"{ "joined": true, "circle": \#(circle) }"#
    }

    private var circle: String {
        guard let members else { return "null" }
        let people = members.map {
            #"{ "id": "id-\#($0)", "name": "\#($0)", "joinedAt": "2026-12-27T03:00:00.000Z", "isYou": \#($0 == you) }"#
        }
        return """
        { "name": "\(name)", "isInCharge": \(members.first == you), "members": [\(people.joined(separator: ","))] }
        """
    }

    /// Each link differs, as on the server.
    private var invite: String {
        #"{ "inviteUrl": "\#(Self.link)-\#(requests.count)", "expiresAt": "2027-01-03T12:00:00.000Z" }"#
    }

    private func reply(_ url: URL, _ status: Int, _ body: String) -> (HTTPURLResponse, Data) {
        (HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!, Data(body.utf8))
    }
}
