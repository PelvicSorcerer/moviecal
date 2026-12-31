import Foundation
@testable import Moviecal

/// A shared list with a vote, kept the way the server keeps it. The person asking is
/// "me", and a test answers for the others.
final class FakeVoteServer {
    var people: [(id: String, name: String?)] = [("me", "Ana"), ("sam", "Sam")]
    /// What the list can offer, in order, and how many come at a time.
    var titles = ["Heat", "Alien", "Dune", "Arrival"]
    var batch = 2
    var place = "null"
    var isGone = false
    /// Minutes after `evening` that each movie of a vote for a theater starts. It never
    /// takes one out by itself, as when the phone notices first.
    var times: [Int: [Int]] = [0: [10, 90, 165], 1: [60, 120], 2: [30], 3: [150]]
    /// 7 PM at the theater.
    static let evening = Date(timeIntervalSince1970: 1_798_743_600)
    var ranOut = 0
    var resetsAt: String?
    /// The ZIP code of the open vote, when it is for a theater.
    var theaterZip: String?
    /// What came with the last request to start, or for one phone.
    private(set) var asked: [String: Any] = [:]
    /// Well-formed, for what comes from a notification. Requests about "s1" work too.
    let listId = "22222222-2222-4222-8222-222222222222"
    /// Answers the change with this number, counted from 1, with a status and a code. Status 0 is no connection.
    var failures: [Int: (status: Int, code: String)] = [:]
    /// Runs before the change with this number is answered, as if someone else was faster.
    var before: [Int: () -> Void] = [:]

    private(set) var voteId: String?
    private(set) var voters: [String] = []
    private(set) var offered: [Int] = []
    private(set) var answers: [String: [Int: String]] = [:]
    private(set) var finished: Set<String> = []
    private(set) var pick: Int?
    /// Every change that was asked for, also one that failed.
    private(set) var changes: [String] = []
    private var votesStarted = 0
    private let lock = NSRecursiveLock()

    func start() {
        MockURLProtocol.requestHandler = { [unowned self] in try self.answer($0) }
    }

    @MainActor func makeVote(retryDelay: Duration = .milliseconds(5), now: @escaping () -> Date = { .now }) -> TonightsVote {
        start()
        return TonightsVote(listId: "s1", apiClient: FakeImportServer.makeClient(), retryDelay: retryDelay, now: now)
    }

    // MARK: - What the others do

    func open(_ ids: [String] = ["me", "sam"]) {
        votesStarted += 1
        (voteId, voters, answers, finished, pick) = ("v\(votesStarted)", ids, [:], [], nil)
        offered = Array(titles.indices.prefix(batch))
    }

    func finish(_ person: String, _ given: [String]) {
        for (id, answer) in zip(offered.filter { answers[person]?[$0] == nil }, given) {
            answers[person, default: [:]][id] = answer
        }
        finished.insert(person)
    }

    func more() {
        offered += titles.indices.filter { !offered.contains($0) }.prefix(batch)
        finished = []
    }

    func end() { voteId = nil }

    func dropOffered(_ id: Int) { offered.removeAll { $0 == id } }

    // MARK: - Answering requests

    private var isResultOpen: Bool { finished.isSuperset(of: voters) }

    private func answer(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        lock.lock()
        defer { lock.unlock() }
        func respond(_ status: Int, _ body: String = "") -> (HTTPURLResponse, Data) {
            (HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8))
        }
        func refuse(_ status: Int, _ code: String) -> (HTTPURLResponse, Data) {
            respond(status, #"{"error":"No.","code":"\#(code)","resetsAt":\#(resetsAt.map { "\"\($0)\"" } ?? "null")}"#)
        }
        let path = request.url!.path
            .replacingOccurrences(of: listId, with: "s1").replacingOccurrences(of: "/api/v1/watchlists/s1/", with: "")
        let data = FakeImportServer.body(of: request)
        let body = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if request.httpMethod != "GET" {
            let sent = (body["answers"] as? [String: String])?.sorted { $0.key < $1.key }.map { "\($0)=\($1)" }.joined(separator: ",")
            changes.append([request.httpMethod!, path, sent].compactMap { $0 }.joined(separator: " "))
            if body["memberIds"] != nil { asked = body }
            before[changes.count]?()
            if let failure = failures[changes.count] {
                if failure.status == 0 { throw URLError(.notConnectedToInternet) }
                return refuse(failure.status, failure.code)
            }
        }
        if path == "/api/v1/watchlists" {
            let list = #"{"id":"\#(listId)","kind":"shared","name":"Movie Night","ownerUserId":"u","role":"editor","canEdit":true}"#
            return respond(200, #"{"watchlists":[\#(isGone ? "" : list)],"page":{"limit":50,"nextCursor":null}}"#)
        }
        if isGone { return refuse(404, "list_not_found") }

        switch (request.httpMethod!, path) {
        case ("GET", "people"): return respond(200, #"{"people":[\#(peopleBody(people.map(\.id)))]}"#)
        case ("PUT", "people/me"):
            people[0].name = body["name"] as? String
            return respond(200, #"{"people":[\#(peopleBody(people.map(\.id)))]}"#)
        case ("GET", "pick"): return respond(200, pickBody)
        case ("PUT", "pick"):
            pick = body["tmdbId"] as? Int
            return respond(200, pickBody)
        case ("GET", "vote"): return respond(200, #"{"vote":\#(voteBody)}"#)
        case ("POST", "vote"):
            let isOpen = voteId != nil
            if !isOpen {
                open(["me"] + (body["memberIds"] as! [String]))
                theaterZip = body["zip"] as? String
            }
            return respond(isOpen ? 200 : 201, #"{"started":\#(!isOpen),"vote":\#(voteBody)}"#)
        case ("POST", "one-phone-vote"):
            let seen = body["offered"] as! [Int]
            let next = titles.indices.filter { !seen.contains($0) }.prefix(batch)
            if next.isEmpty { return refuse(409, "no_movies") }
            theaterZip = body["zip"] as? String
            return respond(200, #"{"credits":\#(credits),"movies":[\#(next.map { movieBody($0) }.joined(separator: ","))]}"#)
        default: break
        }

        guard let voteId, path.contains("/\(voteId)") else { return refuse(409, "vote_over") }
        if request.httpMethod == "DELETE" {
            end()
            return respond(204)
        }
        if let given = body["answers"] as? [String: String] {
            if isResultOpen { return refuse(409, "answers_closed") }
            for (id, answer) in given { answers["me", default: [:]][Int(id)!] = answer }
        } else if path.hasSuffix("/finish") {
            if answers["me"]?.count != offered.count { return refuse(409, "answers_missing") }
            finished.insert("me")
        } else if isResultOpen {
            if offered.count == titles.count { return refuse(409, "no_movies") }
            more()
        }
        return respond(200, #"{"added":true,"vote":\#(voteBody)}"#)
    }

    private func peopleBody(_ ids: [String], inVote: Bool = false) -> String {
        people.filter { ids.contains($0.id) }.map { person in
            #"{"id":"\#(person.id)","name":\#(person.name.map { "\"\($0)\"" } ?? "null"),"isYou":\#(person.id == "me")"#
                + (inVote ? #","finished":\#(finished.contains(person.id))}"# : "}")
        }.joined(separator: ",")
    }

    private func film(_ id: Int) -> String {
        #"{"id":\#(id),"tmdbId":\#(id),"title":"\#(titles[id])","releaseDate":"1999-03-31","posterPath":null,"overview":null}"#
    }

    private func movieBody(_ id: Int, extra: String = "") -> String {
        #"{"movie":\#(film(id)),"runtimeMinutes":124,"genres":["Thriller","Crime"],"place":\#(place)\#(showings(id))\#(extra)}"#
    }

    private var credits: String { theaterZip == nil ? "null" : #"[{"name":"API Cinéma","url":"https://api-cinema.com"}]"# }

    private func showings(_ id: Int) -> String {
        guard theaterZip != nil else { return "" }
        let all = (times[id] ?? []).enumerated().map { index, minutes in
            let moment = Self.evening.addingTimeInterval(Double(minutes) * 60).ISO8601Format()
            let theater = index == 1 ? #""Plaza 12","city":"Rogers","distanceMiles":9.2"#
                : #""Grand Cinema","city":"Bentonville","distanceMiles":4.1"#
            // The theater's clock is the moment's own digits, to keep the tests the same everywhere.
            return #"{"startsAt":"\#(moment.prefix(16))","startsAtMoment":"\#(moment)","theaterName":\#(theater),"#
                + #""format":null,"bookingUrl":"https://example.com/\#(id)","source":"api-cinema"}"#
        }
        return #","showings":[\#(all.joined(separator: ","))]"#
    }

    private var pickBody: String {
        #"{"pick":\#(pick.map { #"{"movie":\#(film($0)),"pickedAt":"2026-12-29T01:00:00.000Z","pickedBy":"me"}"# } ?? "null")}"#
    }

    private var voteBody: String {
        guard let voteId else { return "null" }
        let isIn = voters.contains("me")
        let movies = isIn ? offered.map { id in
            movieBody(id, extra: #","yourAnswer":\#(answers["me"]?[id].map { "\"\($0)\"" } ?? "null")"#)
        } : []
        let totals = offered.map { id in
            let given = voters.compactMap { answers[$0]?[id] }
            let (yes, fine, no) = (given.filter { $0 == "yes" }.count, given.filter { $0 == "fine" }.count, given.filter { $0 == "no" }.count)
            return (no: no, yes: yes, body: #"{"tmdbId":\#(id),"yes":\#(yes),"fine":\#(fine),"no":\#(no)}"#)
        }
        let ranked = totals.filter { $0.no == 0 }.sorted { $0.yes > $1.yes } + totals.filter { $0.no > 0 }
        let result = isIn && isResultOpen
            ? #"{"nothingSuitsEveryone":\#(totals.allSatisfy { $0.no > 0 }),"movies":[\#(ranked.map(\.body).joined(separator: ","))]}"#
            : "null"
        return #"{"id":"\#(voteId)","startedAt":"2026-12-29T01:00:00.000Z","youAreInIt":\#(isIn),"everyoneFinished":\#(isResultOpen),"#
            + (theaterZip.map { zip in
                #""place":"theater","# + (isIn
                    ? #""zip":"\#(zip)","date":"2026-12-31","ranOut":\#(ranOut),"credits":\#(credits),"# : "")
            } ?? "")
            + #""people":[\#(peopleBody(voters, inVote: true))],"movies":[\#(movies.joined(separator: ","))],"result":\#(result)}"#
    }
}
