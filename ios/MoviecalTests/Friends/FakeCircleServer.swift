import Foundation
@testable import Moviecal

/// Answers the friends requests for the made-up circles of one person.
final class FakeCircleServer {
    struct Circle {
        let id: String
        var name: String
        /// The person's own name here.
        var you: String
        /// Everyone's names, longest in the circle first.
        var members: [String]
        var hasLink = false

        /// Someone in two circles has an id in each.
        func id(of member: String) -> String { id == "c1" ? "id-\(member)" : "\(id)-\(member)" }
    }

    /// The person's movies in common and shared lists in one circle.
    struct Common {
        /// TMDb ids of the movies in common, each with the friends who share it.
        var movies: [Int: [String]] = [:]
        /// Of those, the ones that are no news.
        var known: Set<Int> = []
        /// The person's shared lists, by name.
        var lists: [(name: String, counts: Bool)] = []
        /// Movies that a list adds to `movies` while it counts.
        var listMovies: [String: [Int: [String]]] = [:]

        var all: [Int: [String]] {
            lists.filter(\.counts).compactMap { listMovies[$0.name] }.reduce(movies) { $0.merging($1) { first, _ in first } }
        }
    }

    static let link = "https://moviecal.pelvicsorcerer.com/friends/join/made-up-token-for-tests"

    /// The one joined first is at the top.
    var circles: [Circle] = []
    /// The people in the first circle, or nil for no circle.
    var members: [String]? {
        get { circles.first?.members }
        set {
            guard let newValue else { return circles = [] }
            if circles.isEmpty { circles = [Circle(id: "c1", name: "Friday Crew", you: "Ana", members: [])] }
            circles[0].members = newValue
        }
    }
    var name: String {
        get { circles[0].name }
        set { circles[0].name = newValue }
    }
    var you: String {
        get { circles[0].you }
        set { circles[0].you = newValue }
    }
    /// The circle that the link is to.
    var invitedTo = "Friday Crew"
    var alreadyJoined = false
    /// By circle.
    var common: [String: Common] = [:]
    // The first circle's.
    var movies: [Int: [String]] {
        get { common["c1"]?.movies ?? [:] }
        set { common["c1", default: Common()].movies = newValue }
    }
    var known: Set<Int> {
        get { common["c1"]?.known ?? [] }
        set { common["c1", default: Common()].known = newValue }
    }
    var lists: [(name: String, counts: Bool)] {
        get { common["c1"]?.lists ?? [] }
        set { common["c1", default: Common()].lists = newValue }
    }
    var listMovies: [String: [Int: [String]]] {
        get { common["c1"]?.listMovies ?? [:] }
        set { common["c1", default: Common()].listMovies = newValue }
    }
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
        let path = key.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        if path.count > 2, path[1] == "circles", key != "POST /circles/join" { return answer(path, body) }
        switch key {
        case "GET ":
            break
        case "GET /circles":
            return #"{ "circles": [\#(circles.map(json).joined(separator: ","))] }"#
        case "GET /plans":
            return #"{ "plans": [] }"#
        case "GET /movies-by-circle":
            return moviesByCircle
        case "POST /circles":
            return add(name: body["name"]!, you: body["memberName"]!, members: [body["memberName"]!])
        case "POST /preview":
            let inIt = alreadyJoined ? circles.first { $0.name == invitedTo }?.members : nil
            let names = "[\((inIt ?? ["Sam", "Priya", "Leo", "Nina"]).map { "\"\($0)\"" }.joined(separator: ","))]"
            return #"{ "alreadyJoined": \#(alreadyJoined), "circle": { "name": "\#(invitedTo)", "memberNames": \#(names) } }"#
        case "POST /circles/join":
            return add(name: invitedTo, you: body["memberName"]!, members: ["Sam", body["memberName"]!])
        default:
            break
        }
        return #"{ "joined": true, "circle": \#(circles.first.map(json) ?? "null") }"#
    }

    /// The circle joined last comes last.
    private func add(name: String, you: String, members: [String]) -> String {
        let circle = Circle(id: "c\(circles.count + 1)", name: name, you: you, members: members)
        circles.append(circle)
        return #"{ "joined": true, "circle": \#(json(circle)) }"#
    }

    /// A request that names a circle, as `["PATCH ", "circles", "c1", "me"]`.
    private func answer(_ path: [String], _ body: [String: String]) -> String {
        guard let index = circles.firstIndex(where: { $0.id == path[2] }) else { return "" }
        var circle = circles[index]
        switch path[0] + path.dropFirst(3).prefix(1).joined() {
        case "GET lists":
            let all = (common[circle.id]?.lists ?? []).map {
                #"{ "id": "id-\#($0.name)", "name": "\#($0.name)", "counts": \#($0.counts) }"#
            }
            return #"{ "lists": [\#(all.joined(separator: ","))] }"#
        case "PUT lists":
            for index in (common[circle.id]?.lists ?? []).indices where common[circle.id]!.lists[index].name == path[4].dropFirst(3) {
                common[circle.id]!.lists[index].counts = body["counts"] == "true"
            }
            return ""
        case "DELETE me":
            circles.remove(at: index)
            return ""
        case "POST invite":
            circle.hasLink = true
        case "PATCH me":
            circle.members = circle.members.map { $0 == circle.you ? body["name"]! : $0 }
            circle.you = body["name"]!
        case "DELETE members":
            circle.members = circle.members.filter { circle.id(of: $0) != path[4] }
        default:
            circle.name = body["name"]!
        }
        circles[index] = circle
        switch path[0] {
        case "POST ": return invite
        case "DELETE ": return #"{ "invite": \#(circle.hasLink ? invite : "null") }"#
        default: return #"{ "circle": \#(json(circle)) }"#
        }
    }

    /// Each movie once, with every circle that has it.
    private var moviesByCircle: String {
        let ids = Set(circles.flatMap { (common[$0.id]?.all ?? [:]).keys }).sorted()
        let all = ids.map { id in
            let entries = circles.compactMap { circle -> String? in
                guard let common = common[circle.id], let friends = common.all[id] else { return nil }
                let people = friends.map { "\"\(circle.id(of: $0))\"" }.joined(separator: ",")
                return """
                { "circleId": "\(circle.id)", "memberIds": [\(people)], "alreadyKnown": \(common.known.contains(id)) }
                """
            }
            return """
            { "movie": { "id": \(id), "tmdbId": \(id), "title": "Movie \(id)", "releaseDate": null,
              "posterPath": null, "overview": null }, "circles": [\(entries.joined(separator: ","))] }
            """
        }
        return #"{ "movies": [\#(all.joined(separator: ","))] }"#
    }

    private func json(_ circle: Circle) -> String {
        let people = circle.members.map {
            """
            { "id": "\(circle.id(of: $0))", "name": "\($0)", "joinedAt": "2026-12-27T03:00:00.000Z",
              "isYou": \($0 == circle.you) }
            """
        }
        return """
        { "id": "\(circle.id)", "name": "\(circle.name)", "isInCharge": \(circle.members.first == circle.you),
          "members": [\(people.joined(separator: ","))] }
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
