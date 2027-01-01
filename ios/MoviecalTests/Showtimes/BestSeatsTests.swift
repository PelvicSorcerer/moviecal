import XCTest
@testable import Moviecal

@MainActor
final class BestSeatsTests: XCTestCase {
    private var replies: [(status: Int, body: String)] = []
    private var requests: [(method: String, path: String, body: [String: String])] = []
    private var bestSeats: BestSeats!

    override func setUp() async throws {
        replies = []
        requests = []
        MockURLProtocol.requestHandler = { request in
            let data = request.httpMethod == "GET" ? Data() : FakeImportServer.body(of: request)
            let body = (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
            self.requests.append((request.httpMethod!, request.url!.path, body))
            guard !self.replies.isEmpty else { throw URLError(.notConnectedToInternet) }
            let (status, text) = self.replies.removeFirst()
            return (
                HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!,
                Data(text.utf8)
            )
        }
        bestSeats = BestSeats(apiClient: FakeImportServer.makeClient())
        bestSeats.accountChanged(to: UUID())
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
    }

    private func load(_ body: String = SeatNoteFixtures.answer) async {
        replies.append((200, body))
        await bestSeats.load()
    }

    func testTheSameAuditorium() {
        for (left, right) in [("Auditorium 11", "11"), ("  auditorium  11 ", "11"), ("11 AUDITORIUM", "11"), ("Imax", "IMAX")] {
            XCTAssertTrue(Auditorium.isSame(left, right), "\(left), \(right)")
        }
        for (left, right) in [("1", "11"), ("", ""), ("Auditorium", "Auditorium"), ("Auditoriums 1", "1")] {
            XCTAssertFalse(Auditorium.isSame(left, right), "\(left), \(right)")
        }
    }

    func testRowsText() {
        func text(_ rows: String, _ best: String?) -> String {
            SeatNote(id: "1", auditorium: "1", layout: nil, rows: rows, bestRow: best).rowsText
        }
        XCTAssertEqual(text("F, G", "F"), "Rows F, G (best F)")
        XCTAssertEqual(text("F", nil), "Row F")
        XCTAssertEqual(text("rows F to H", nil), "rows F to H")
    }

    func testAShowingGetsOnlyTheNoteOfItsOwnAuditorium() async {
        await load()
        XCTAssertEqual(bestSeats.note(for: "Auditorium 11", at: "malco")?.rows, "F, G")
        XCTAssertNil(bestSeats.note(for: "Auditorium 1", at: "malco"))
        XCTAssertNil(bestSeats.note(for: "Auditorium 11", at: "amc"))
        XCTAssertNil(bestSeats.note(for: nil, at: "malco"))
        XCTAssertEqual(bestSeats.notes(at: "malco").map(\.auditorium), ["11", "2"], "Layouts come first")
        XCTAssertEqual(
            bestSeats.withoutNote(["Auditorium 12", "Auditorium 11", "3", "12", ""], at: "malco"), ["3", "12"]
        )
    }

    func testAShowingsAuditoriumIsRead() throws {
        func showing(_ auditorium: String) throws -> TheaterShowtimes.Showing {
            try JSONDecoder().decode(TheaterShowtimes.Showing.self, from: Data("""
                {"id":"1","startsAt":"2026-12-26T19:00","format":null,"bookingUrl":null,"soldOut":false\(auditorium)}
                """.utf8))
        }
        XCTAssertEqual(try showing(#","auditorium":"Auditorium 11""#).auditorium, "Auditorium 11")
        XCTAssertNil(try showing(#","auditorium":null"#).auditorium)
        XCTAssertNil(try showing("").auditorium)
    }

    private func planTime(_ auditorium: String?, at theater: String = "MALCO Cinema Grill") -> MoviePlan.Time {
        MoviePlan.Time(
            id: "t", theaterName: theater, startsAt: "2027-01-08T19:00", format: nil, markedBy: [], auditorium: auditorium
        )
    }

    func testAPlansTimeGetsTheRowsOfItsAuditorium() async {
        XCTAssertNil(bestSeats.forPlan(planTime("Auditorium 11")), "Nothing before they are loaded")
        await load()
        XCTAssertEqual(bestSeats.forPlan(planTime("Auditorium 11")), bestSeats.note(for: "11", at: "malco").map { .rows($0) })
        XCTAssertNil(bestSeats.forPlan(planTime("Auditorium 1")), "No note for that one")
        XCTAssertNil(bestSeats.forPlan(planTime("Auditorium 11", at: "AMC Fiesta Square")))
    }

    func testAPlansTimeWithoutAnAuditoriumOffersTheTheatersNotes() async {
        await load()
        for unknown in [nil, "", "Auditorium"] {
            XCTAssertEqual(bestSeats.forPlan(planTime(unknown)), .choices(bestSeats.theaters[0]))
        }
        XCTAssertNil(bestSeats.forPlan(planTime(nil, at: "AMC Fiesta Square")))
    }

    func testTwoTheatersWithOneNameAreNotToldApart() async {
        let notes = #"[{"id":"n","auditorium":"11","layout":null,"rows":"F","bestRow":null}]"#
        await load(#"{"theaters":[{"id":"a","name":"Paradiso","notes":\#(notes)},{"id":"b","name":"PARADISO","notes":\#(notes)}]}"#)
        XCTAssertNil(bestSeats.forPlan(planTime("11", at: "Paradiso")))
        XCTAssertNil(bestSeats.forPlan(planTime(nil, at: "Paradiso")))
    }

    func testAPlansAuditoriumIsReadAndOldPlansHaveNone() throws {
        func time(_ auditorium: String) throws -> MoviePlan.Time {
            try JSONDecoder().decode(MoviePlan.Time.self, from: Data("""
                {"id":"t","theaterName":"Malco","startsAt":"2027-01-08T19:00","format":null,"markedBy":[],"isPast":false\(auditorium)}
                """.utf8))
        }
        XCTAssertEqual(try time(#","auditorium":"Auditorium 11""#).auditorium, "Auditorium 11")
        XCTAssertNil(try time(#","auditorium":null"#).auditorium)
        XCTAssertNil(try time("").auditorium)
    }

    func testAddingChangingAndDeletingShowsAtOnce() async throws {
        await load(#"{"theaters":[]}"#)
        var draft = SeatNoteDraft(auditorium: "Auditorium 7")
        XCTAssertFalse(draft.isComplete)
        draft.rows = "E"
        XCTAssertTrue(draft.isComplete)

        replies = [(201, #"{"note":{"id":"n7","auditorium":"7","layout":null,"rows":"E","bestRow":null}}"#)]
        var problem = await bestSeats.save(draft, replacing: nil, at: "malco", named: "Malco")
        XCTAssertNil(problem)
        XCTAssertEqual(requests.last?.method, "POST")
        XCTAssertEqual(requests.last?.body, [
            "theaterId": "malco", "theaterName": "Malco", "auditorium": "Auditorium 7", "rows": "E", "layout": "", "bestRow": "",
        ])
        let added = try XCTUnwrap(bestSeats.note(for: "7", at: "malco"))

        replies = [(200, #"{"note":{"id":"n7","auditorium":"8","layout":null,"rows":"D","bestRow":"D"}}"#)]
        problem = await bestSeats.save(SeatNoteDraft(added), replacing: added.id, at: "malco", named: "Malco")
        XCTAssertNil(problem)
        XCTAssertEqual(requests.last?.method, "PUT")
        XCTAssertEqual(requests.last?.path, "/api/v1/seat-notes/n7")
        XCTAssertEqual(requests.last?.body, ["auditorium": "7", "rows": "E", "layout": "", "bestRow": ""])
        XCTAssertEqual(bestSeats.theaters.map { $0.notes.map(\.rows) }, [["D"]])

        replies = [(204, "")]
        problem = await bestSeats.delete(added)
        XCTAssertNil(problem)
        XCTAssertEqual(requests.last?.method, "DELETE")
        XCTAssertEqual(bestSeats.theaters, [])
    }

    func testTheSameAuditoriumTwiceSaysSoAndShowsTheOneThere() async {
        await load(#"{"theaters":[]}"#)
        replies = [
            (409, #"{"error":"You already have a note for this auditorium.","code":"duplicate_seat_note"}"#),
            (200, SeatNoteFixtures.answer),
        ]
        let problem = await bestSeats.save(SeatNoteDraft(auditorium: "11"), replacing: nil, at: "malco", named: "Malco")
        XCTAssertEqual(problem, "You already have a note for this auditorium.")
        XCTAssertEqual(bestSeats.notes(at: "malco").count, 2)
    }

    func testFailuresKeepWhatWasThere() async {
        await bestSeats.load()
        XCTAssertEqual(bestSeats.loadError, "We couldn’t load your best seats.")
        XCTAssertFalse(bestSeats.isLoaded)
        await load()
        XCTAssertNil(bestSeats.loadError)
        let before = bestSeats.theaters

        var problem = await bestSeats.save(SeatNoteDraft(auditorium: "3"), replacing: nil, at: "malco", named: "Malco")
        XCTAssertEqual(problem, "We couldn’t save your best seats. Try again.")
        replies = [(400, #"{"error":"Enter the rows to buy in."}"#)]
        problem = await bestSeats.save(SeatNoteDraft(auditorium: "3"), replacing: nil, at: "malco", named: "Malco")
        XCTAssertEqual(problem, "Enter the rows to buy in.")
        replies = [(401, "{}")]
        problem = await bestSeats.delete(before[0].notes[0])
        XCTAssertEqual(problem, "Your session expired. Sign in again to continue.")
        problem = await bestSeats.delete(before[0].notes[0])
        XCTAssertEqual(problem, "We couldn’t delete these best seats. Try again.")
        await bestSeats.load()
        XCTAssertEqual(bestSeats.loadError, "We couldn’t check your best seats for changes.")
        XCTAssertEqual(bestSeats.theaters, before)
    }

    func testSigningOutClearsThemAndDropsALateReply() async {
        await load()
        bestSeats.accountChanged(to: nil)
        XCTAssertEqual(bestSeats.theaters, [])
        XCTAssertFalse(bestSeats.isLoaded)

        let token = HeldToken()
        bestSeats = BestSeats(apiClient: APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: token, session: MockURLProtocol.makeSession()
        ))
        bestSeats.accountChanged(to: UUID())
        token.onAsk = { [bestSeats] in bestSeats?.accountChanged(to: nil) }
        await load()
        XCTAssertEqual(requests.count, 2, "The answer did come")
        XCTAssertEqual(bestSeats.theaters, [])
        XCTAssertFalse(bestSeats.isLoaded)
    }
}

/// Runs something while a request is on its way.
private final class HeldToken: AuthTokenProviding, @unchecked Sendable {
    var onAsk: () async -> Void = {}

    func currentAccessToken() async throws -> String {
        await onAsk()
        return "token"
    }
}

enum SeatNoteFixtures {
    static let answer = """
    {"theaters":[{"id":"malco","name":"Malco Cinema Grill","notes":[
      {"id":"n2","auditorium":"2","layout":null,"rows":"D","bestRow":null},
      {"id":"n11","auditorium":"11","layout":"Two aisles, four seats on each side","rows":"F, G","bestRow":"F"}
    ]}]}
    """
}
