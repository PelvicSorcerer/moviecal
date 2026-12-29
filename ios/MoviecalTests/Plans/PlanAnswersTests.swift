import XCTest
@testable import Moviecal

/// Answering, picking, dropping out and cancelling, against a made-up plan that
/// friends can change too.
@MainActor
final class PlanAnswersTests: XCTestCase {
    private var server = AnswerServer()
    private var plans: MoviePlans!

    override func setUp() async throws {
        server = AnswerServer()
        MockURLProtocol.requestHandler = server.handle
        plans = MoviePlans(apiClient: FakeImportServer.makeClient())
        plans.circlesChanged(to: ["c1": "Ana"])
        await plans.firstLoad?.value
    }

    override func tearDown() async throws { MockURLProtocol.requestHandler = nil }

    private var plan: MoviePlan { plans.plan("p")! }

    private func tap(_ index: Int) async {
        await plans.answer("p", plan.answer(tapping: plan.times[index]))
    }

    // MARK: - Answering

    func testMarkingUnmarkingAndNotThisTime() async {
        await tap(0)
        await tap(1)
        XCTAssertEqual(server.marks["Ana"], ["t0", "t1"])
        XCTAssertEqual(plan.marked(plan.times[0]).map(\.shownName), ["You", "Sam"])
        XCTAssertEqual(plan.you?.answer, .times)

        await plans.answer("p", PlanAnswer(notThisTime: true))
        XCTAssertEqual(server.marks["Ana"], [])
        XCTAssertEqual(plan.you?.answer, .notThisTime)

        await tap(1)
        XCTAssertEqual(plan.yourAnswer, PlanAnswer(timeIds: ["t1"]))
        await tap(1)
        XCTAssertEqual(plan.you?.answer, MoviePlan.Person.Answer.none, "The answer was taken back")
        XCTAssertTrue(plans.activity.isEmpty)
    }

    func testQuickTapsAreShownAtOnceAndEndWithTheLastAnswer() async {
        let first = Task { await tap(0) }
        while plans.activity["p"] == nil { await Task.yield() }
        await tap(1)
        XCTAssertEqual(plan.yourAnswer.timeIds, ["t0", "t1"])
        await first.value
        XCTAssertEqual(server.marks["Ana"], ["t0", "t1"])
        XCTAssertEqual(plan.yourAnswer.timeIds, ["t0", "t1"])
    }

    func testATapThatFailsGoesBackAndSaysSo() async {
        server.isOffline = true
        await tap(0)
        XCTAssertEqual(plan.yourAnswer, PlanAnswer())
        XCTAssertEqual(plans.problems["p"], "We couldn’t save that. Try again.")

        server.isOffline = false
        await tap(0)
        XCTAssertNil(plans.problems["p"])
        XCTAssertEqual(server.marks["Ana"], ["t0"])
    }

    func testALostReplyThatWorkedIsNoFailure() async {
        server.losesReply = true
        await tap(0)
        XCTAssertNil(plans.problems["p"])
        XCTAssertEqual(plan.yourAnswer.timeIds, ["t0"])
    }

    func testATimePickedMeanwhileExplainsItself() async {
        server.pick("t0")
        await tap(1)
        XCTAssertEqual(plans.problems["p"], "A time was picked in the meantime. Here it is.")
        XCTAssertEqual(plan.picked?.id, "t0")
        XCTAssertFalse(plan.canAnswer)
        XCTAssertTrue(plan.canJoin)
    }

    func testAPlanCancelledMeanwhileGoesAway() async {
        server.isCancelled = true
        await tap(0)
        XCTAssertNil(plans.plan("p"))
        XCTAssertNil(plans.problems["p"])
    }

    func testALoadFromBeforeATapDoesNotUndoIt() async {
        server.beforeReply = { [server] in
            // Runs while the list's answer, without the mark, is on its way.
            server.beforeReply = nil
            Thread.sleep(forTimeInterval: 0.2)
        }
        let load = Task { await plans.load() }
        while server.requests.count < 2 { await Task.yield() }
        await tap(0)
        await load.value
        XCTAssertEqual(plan.yourAnswer.timeIds, ["t0"])
    }

    // MARK: - Once it's picked

    func testPickingMakesThoseWhoMarkedItGo() async {
        await tap(1)
        let picked = await plans.pick("t0", in: "p")
        XCTAssertTrue(picked)
        XCTAssertEqual(plan.people.filter { $0.going == true }.map(\.id), ["Sam"])
        XCTAssertEqual(plan.goingText, "You’re not going")
        XCTAssertEqual(plan.answeredText, "Fri, Jan 1, 7:00 PM")

        await plans.setGoing(true, in: "p")
        XCTAssertEqual(server.going, ["Ana", "Sam"])
        XCTAssertEqual(plan.goingText, "You’re going")
        XCTAssertEqual(plan.answeredText, "Fri, Jan 1, 7:00 PM · You’re going")
        await plans.setGoing(false, in: "p")
        XCTAssertEqual(server.going, ["Sam"])

        let changed = await plans.pick("t1", in: "p")
        XCTAssertTrue(changed)
        XCTAssertEqual(server.going, ["Ana"], "Starts again from that time's marks")
    }

    func testDroppingOutGoesBackWhenTheTimeChangedMeanwhile() async {
        await tap(0)
        _ = await plans.pick("t0", in: "p")
        server.pick("t1")
        await plans.setGoing(false, in: "p")
        XCTAssertEqual(plans.problems["p"], "The time was changed in the meantime. This is the new one.")
        XCTAssertEqual(plan.pickedTimeId, "t1")

        server.isOffline = true
        await plans.setGoing(true, in: "p")
        XCTAssertEqual(plan.you?.going, false)
        XCTAssertEqual(plans.problems["p"], "We couldn’t save that. Try again.")
    }

    func testCancelling() async {
        server.isOffline = true
        var isGone = await plans.cancel("p")
        XCTAssertFalse(isGone)
        XCTAssertNotNil(plans.problems["p"])
        server.isOffline = false
        server.losesReply = true
        isGone = await plans.cancel("p")
        XCTAssertTrue(isGone)
        XCTAssertEqual(plans.plans, [])
    }

    // MARK: - Who sees what

    func testWhoCanDoWhat() {
        var mine = plan
        XCTAssertTrue(mine.canPick && mine.canAnswer)
        XCTAssertFalse(mine.canJoin || mine.canDropOut)
        mine.canManage = false
        XCTAssertFalse(mine.canPick)

        var takenOver = plan
        takenOver.people.removeAll(where: \.isYou)
        XCTAssertTrue(takenOver.canPick)
        XCTAssertFalse(takenOver.canAnswer)
        XCTAssertEqual(takenOver.goingText, "The time is set")

        var started = plan.answered(PlanAnswer(timeIds: ["t0"]))
        started.times[0].isPast = true
        started.times[1].isPast = true
        XCTAssertTrue(started.canMark(started.times[0]), "The mark can come off")
        XCTAssertFalse(started.canMark(started.times[1]))
        XCTAssertFalse(started.canPick)
        started.pickedTimeId = "t0"
        XCTAssertTrue(started.withYou(going: true).canDropOut)
        XCTAssertFalse(started.withYou(going: false).canJoin)
        started.isOver = true
        XCTAssertFalse(started.withYou(going: true).canDropOut)
    }

    func testWhatPickingSays() {
        XCTAssertEqual(plan.pickText(plan.times[0]), "Sam would be going. Anyone can still join or drop out.")
        var going = plan.answered(PlanAnswer(timeIds: ["t1"]))
        going.pickedTimeId = "t0"
        going.people[1].going = true
        XCTAssertEqual(
            going.pickText(going.times[1]),
            "You would be going. Sam would no longer be going. Anyone can still join or drop out."
        )
        XCTAssertEqual(plan.pickText(plan.times[1]).prefix(24), "Nobody marked this time,")
        XCTAssertTrue(going.pickedMessage.hasPrefix(
            "The time for The Matrix is Friday, January 1 at 7:00 PM, at AMC Riverside, IMAX."
        ))
    }

    func testWhoIsNotified() {
        let everyone = "MovieCal notifies friends who turned on notifications."
        XCTAssertEqual(plan.notifiedText, everyone)
        XCTAssertEqual(plan.cancelText, "It goes away for Sam and Leo too. \(everyone) This can’t be undone.")

        // Ana's own answer doesn't matter.
        var some = plan.answered(PlanAnswer(notThisTime: true))
        XCTAssertEqual(some.notifiedText, everyone)
        some.people[2].answer = .notThisTime
        XCTAssertEqual(
            some.notifiedText,
            "MovieCal notifies friends who turned on notifications, except Leo, who said not this time."
        )
        some.people[2].going = true
        XCTAssertEqual(some.notifiedText, everyone, "Leo joined after all")

        some.people[2].going = false
        some.people[1].answer = .notThisTime
        XCTAssertEqual(some.notifiedText, "MovieCal won’t notify Sam and Leo, who said not this time.")
    }

    func testNobodyIsNotifiedOfAPlanThatIsOverOrHasNoFriendsLeft() {
        var over = plan
        over.isOver = true
        XCTAssertEqual(over.cancelText, "It goes away for Sam and Leo too. This can’t be undone.")
        var alone = plan
        alone.people.removeAll { !$0.isYou }
        XCTAssertNil(alone.notifiedText)
        XCTAssertEqual(alone.cancelText, "The plan and its times go away. This can’t be undone.")
    }

    func testGetTicketsPrefersTheShowing() {
        var time = plan.times[0]
        XCTAssertNil(time.ticketsLink)
        time.ticketsUrl = "https://tickets.example.test/theater"
        XCTAssertEqual(time.ticketsLink?.path(), "/theater")
        time.bookingUrl = "https://tickets.example.test/showing"
        XCTAssertEqual(time.ticketsLink?.path(), "/showing")
    }
}

/// One plan of Ana, who manages it, Sam and Leo. Sam marked the first time.
final class AnswerServer {
    var marks: [String: [String]] = ["Sam": ["t0"]]
    private(set) var going: Set<String> = []
    private(set) var requests: [String] = []
    var isCancelled = false
    /// Refuses the next times that are added.
    var refusal: String?
    private(set) var added: [[String: Any]] = []
    var isOffline = false
    /// Carries out the next change, but loses its reply.
    var losesReply = false
    /// Runs after an answer is ready and before it is sent.
    var beforeReply: (() -> Void)?
    private var declined = false
    private var picked: String?
    private let lock = NSLock()

    func pick(_ id: String) {
        picked = id
        going = Set(marks.filter { $0.value.contains(id) }.keys)
    }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        let answer = try lock.withLock { try answer(request) }
        beforeReply?()
        return answer
    }

    private func answer(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        let url = request.url!
        requests.append("\(request.httpMethod!) \(url.lastPathComponent)")
        if isOffline { throw URLError(.notConnectedToInternet) }
        if url.lastPathComponent == "plans" { return try reply(url, ["plans": isCancelled ? [] : [plan]]) }
        if isCancelled { return refuse(url, 404, "plan_not_found") }
        let body = request.httpMethod == "PUT" || request.httpMethod == "POST"
            ? try JSONSerialization.jsonObject(with: FakeImportServer.body(of: request)) as! [String: Any] : [:]
        switch "\(request.httpMethod!) \(url.lastPathComponent)" {
        case "PUT answer":
            if picked != nil { return refuse(url, 409, "time_picked") }
            marks["Ana"] = (body["timeIds"] as! [String])
            declined = body["notThisTime"] as! Bool
        case "PUT pick":
            pick(body["timeId"] as! String)
        case "PUT going":
            guard body["timeId"] as? String == picked else { return refuse(url, 409, "picked_time_changed") }
            if body["going"] as! Bool { going.insert("Ana") } else { going.remove("Ana") }
        case "POST times":
            if let refusal { return refuse(url, 409, refusal) }
            added += body["times"] as! [[String: Any]]
        case "DELETE p":
            isCancelled = true
        default:
            break
        }
        if losesReply, request.httpMethod != "GET" {
            losesReply = false
            throw URLError(.networkConnectionLost)
        }
        return try reply(url, ["plan": plan])
    }

    private var plan: [String: Any] {
        let times = [("t0", "2027-01-01T19:00", "AMC Riverside"), ("t1", "2027-01-02T14:10", "Malco Downtown")]
            + added.enumerated().map { ("a\($0)", $1["startsAt"] as! String, $1["theaterName"] as! String) }
        return [
            "id": "p", "circle": ["id": "c1", "name": "Friday Crew"],
            "movie": ["id": 1, "tmdbId": 603, "title": "The Matrix"], "credits": [], "canManage": true,
            "isOver": false, "pickedTimeId": picked ?? NSNull(),
            "people": ["Ana", "Sam", "Leo"].map { id -> [String: Any] in
                let answer = marks[id]?.isEmpty == false ? "times" : id == "Ana" && declined ? "not_this_time" : "none"
                return [
                    "id": id, "name": id, "isYou": id == "Ana", "answer": answer,
                    "going": picked == nil ? NSNull() : going.contains(id),
                ]
            },
            "times": times.map { id, startsAt, theater -> [String: Any] in
                [
                    "id": id, "theaterName": theater, "startsAt": startsAt, "isPast": false,
                    "format": id == "t0" ? "IMAX" : NSNull(),
                    "markedBy": marks.filter { $0.value.contains(id) }.keys.sorted(),
                ]
            },
        ]
    }

    private func reply(_ url: URL, _ body: [String: Any]) throws -> (HTTPURLResponse, Data) {
        (response(url, 200), try JSONSerialization.data(withJSONObject: body))
    }

    private func refuse(_ url: URL, _ status: Int, _ code: String) -> (HTTPURLResponse, Data) {
        (response(url, status), Data(#"{ "code": "\#(code)", "error": "No." }"#.utf8))
    }

    private func response(_ url: URL, _ status: Int) -> HTTPURLResponse {
        HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
    }
}
