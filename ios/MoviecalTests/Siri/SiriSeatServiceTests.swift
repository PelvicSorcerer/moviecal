import XCTest
@testable import Moviecal

/// Siri's question about the person's best seats, against a pretend server.
@MainActor
final class SiriSeatServiceTests: XCTestCase {
    private var authClient: MockSupabaseAuthClient!
    private var service: SiriSeatService!
    private var requests: [String] = []
    private var status = 200
    private var body = ""
    private var isOffline = false
    /// Runs before a request is answered.
    private var onRequest: () -> Void = {}

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        let apiClient = FakeImportServer.makeClient()
        service = SiriSeatService(
            apiClient: apiClient, watchlist: SiriWatchlistService(apiClient: apiClient, authClient: authClient)
        )
        requests = []
        status = 200
        isOffline = false
        onRequest = {}
        save([malco, amc])
        MockURLProtocol.requestHandler = { [unowned self] request in
            requests.append("\(request.httpMethod!) \(request.url!.path)")
            onRequest()
            if isOffline { throw URLError(.notConnectedToInternet) }
            return (
                HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, Data(body.utf8)
            )
        }
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
    }

    private typealias Note = (auditorium: String, layout: String?, rows: String, best: String?)
    private typealias Theater = (id: String, name: String, notes: [Note])

    private let malco: Theater = ("m", "Malco Rogers Towne Cinema", [
        ("2", nil, "D", nil), ("11", "Two aisles", "F, G", "F"),
    ])
    private let amc: Theater = ("a", "AMC Fiesta Square 12", [("IMAX", nil, "Rows H to J", "H")])

    private func save(_ theaters: [Theater]) {
        func text(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }
        let all = theaters.map { theater in
            let notes = theater.notes.map {
                #"{"id":"\#(theater.id)-\#($0.auditorium)","auditorium":"\#($0.auditorium)","layout":\#(text($0.layout)),"rows":"\#($0.rows)","bestRow":\#(text($0.best))}"#
            }
            return #"{"id":"\#(theater.id)","name":"\#(theater.name)","notes":[\#(notes.joined(separator: ","))]}"#
        }
        body = #"{"theaters":[\#(all.joined(separator: ","))]}"#
    }

    private func answer(
        _ theater: String? = nil, _ auditorium: String? = nil, file: StaticString = #filePath, line: UInt = #line
    ) async throws -> SiriAnswer {
        let reply = try await service.bestSeats(at: theater, auditorium: auditorium)
        guard case .answer(let answer) = reply else {
            XCTFail("Asked instead: \(reply)", file: file, line: line)
            return SiriAnswer(spoken: "", heading: "")
        }
        return answer
    }

    private func assertThrows(
        _ expected: SiriError, at theater: String? = nil, file: StaticString = #filePath, line: UInt = #line
    ) async {
        do {
            _ = try await service.bestSeats(at: theater)
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? SiriError, expected, file: file, line: line)
        }
    }

    // MARK: - One theater

    func testSeveralAuditoriumsAreCountedAndShownWithLayoutsFirst() async throws {
        let answer = try await answer("Rogers Towne")
        XCTAssertEqual(answer.spoken, "You’ve saved best seats for 2 auditoriums at Malco Rogers Towne Cinema.")
        XCTAssertEqual(answer.heading, "Malco Rogers Towne Cinema")
        XCTAssertEqual(answer.lines, [
            .init(title: "Auditorium 11 · Rows F, G (best F)", details: ["Two aisles"]),
            .init(title: "Auditorium 2 · Row D", details: []),
        ])
        XCTAssertEqual(requests, ["GET /api/v1/seat-notes"], "No showtimes are looked up, and nothing changes")
    }

    func testTheOnlyAuditoriumGivesItsRows() async throws {
        let answer = try await answer("Fiesta Square")
        XCTAssertEqual(
            answer.spoken,
            "Your best seats in auditorium IMAX at AMC Fiesta Square 12 are in rows H to J. The best one is H."
        )
        XCTAssertEqual(answer.lines, [.init(title: "Auditorium IMAX · Rows H to J (best H)", details: [])])
    }

    func testManyAuditoriumsStandInOrderWithoutLayouts() async throws {
        save([("m", "Malco", (1...14).map { ("\($0)", "Two aisles", "F", nil) })])
        let answer = try await answer("Malco")
        XCTAssertEqual(answer.spoken, "You’ve saved best seats for 14 auditoriums at Malco.")
        XCTAssertEqual(answer.lines.map(\.title), (1...12).map { "Auditorium \($0) · Row F" })
        XCTAssertTrue(answer.lines.allSatisfy(\.details.isEmpty))
        XCTAssertEqual(answer.hidden, 2)
    }

    // MARK: - One auditorium

    func testANumberGivesThatAuditoriumsRowsAndTheBestOne() async throws {
        for said in ["11", "Auditorium 11", " auditorium 11 "] {
            let answer = try await answer("Rogers Towne", said)
            XCTAssertEqual(
                answer.spoken,
                "Your best seats in auditorium 11 at Malco Rogers Towne Cinema are in rows F, G. The best one is F."
            )
            XCTAssertEqual(answer.lines, [.init(title: "Auditorium 11 · Rows F, G (best F)", details: ["Two aisles"])])
        }
        let other = try await answer("Rogers Towne", "2")
        XCTAssertEqual(other.spoken, "Your best seats in auditorium 2 at Malco Rogers Towne Cinema are in row D.")
    }

    func testANumberWithoutANoteSaysSoAndShowsTheOthers() async throws {
        let answer = try await answer("Rogers Towne", "1")
        XCTAssertEqual(answer.spoken, "You haven’t saved best seats for auditorium 1 at Malco Rogers Towne Cinema.")
        XCTAssertEqual(answer.lines.count, 2)
    }

    func testABlankNumberIsNone() async throws {
        let answer = try await answer("Rogers Towne", " ")
        XCTAssertEqual(answer.lines.count, 2)
    }

    // MARK: - Which theater

    func testANameIsFoundTheWayPeopleSayIt() async throws {
        for said in ["rogers town", "the Rogers Towne theater", "Malco", "Malco Rogers Towne Cinema"] {
            let answer = try await answer(said)
            XCTAssertEqual(answer.heading, "Malco Rogers Towne Cinema", said)
        }
    }

    func testSeveralThatFitAreAskedAboutAndTheAnswerWorks() async throws {
        save([malco, ("r", "Malco Razorback Cinema", [("3", nil, "E", nil)]), amc])
        let reply = try await service.bestSeats(at: "Malco", auditorium: "3")
        XCTAssertEqual(
            reply, .ask(among: ["Malco Rogers Towne Cinema", "Malco Razorback Cinema"]),
            "Only one has a 3, but the person may mean the other"
        )
        let answer = try await answer("Malco Razorback Cinema", "3")
        XCTAssertEqual(answer.spoken, "Your best seats in auditorium 3 at Malco Razorback Cinema are in row E.")
    }

    func testWithoutANameItAsksOnlyWhenThereAreSeveral() async throws {
        for said in [nil, "", "the movie theater"] {
            let reply = try await service.bestSeats(at: said)
            XCTAssertEqual(reply, .ask(among: ["Malco Rogers Towne Cinema", "AMC Fiesta Square 12"]))
        }
        save([malco])
        let answer = try await answer()
        XCTAssertEqual(answer.heading, "Malco Rogers Towne Cinema")
    }

    func testTheatersWithOneNameCannotBeToldApart() async {
        save([("1", "Regal", malco.notes), ("2", "Regal", amc.notes)])
        await assertThrows(.theatersShareName, at: "Regal")
    }

    func testATheaterWithoutNotesSaysSoAndNamesTheOthers() async throws {
        let answer = try await answer("Skylight Cinema")
        XCTAssertEqual(
            answer.spoken,
            "I couldn’t find best seats for that theater. You’ve saved them for Malco Rogers Towne Cinema and AMC Fiesta Square 12."
        )
        XCTAssertTrue(answer.lines.isEmpty)
    }

    func testOnlyTheatersWithNotesAreOffered() async throws {
        save([malco, ("e", "Empty", []), amc])
        let names = try await service.theaterNames()
        XCTAssertEqual(names, ["Malco Rogers Towne Cinema", "AMC Fiesta Square 12"])
    }

    // MARK: - No answer

    func testWithoutAnyNotesItSaysHowToAddOne() async {
        save([])
        await assertThrows(.noSeatNotes, at: "Malco")
    }

    func testSignedOutAsksToSignInAndReadsNothing() async {
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut)
        XCTAssertEqual(requests, [])
    }

    func testAFailedReadIsNeverAnAnswer() async {
        isOffline = true
        await assertThrows(.offline)
        isOffline = false
        status = 500
        await assertThrows(.serverTrouble)
    }

    func testAnotherAccountNeverHearsTheAnswer() async {
        onRequest = { [unowned self] in
            authClient.emit(.signedIn, session: MockSupabaseAuthClient.makeSession())
        }
        await assertThrows(.serverTrouble)
    }

    func testItNeedsAnUnlockedPhone() {
        XCTAssertEqual(BestSeatsIntent.authenticationPolicy, .requiresLocalDeviceAuthentication)
        XCTAssertFalse(BestSeatsIntent.openAppWhenRun)
    }
}
