import AppIntents
import SwiftUI
import XCTest
@testable import Moviecal

/// Siri's questions about movie plans and the answers to them, with the API
/// stubbed. The person is Ana.
@MainActor
final class SiriPlanServiceTests: XCTestCase {
    private struct No: Error {}

    private var authClient: MockSupabaseAuthClient!
    private var service: SiriPlanService!
    private var navigator: AppNavigator!
    private var server: PlanServer!
    private var storeURL: URL!
    private var received: [MoviePlan] = []
    /// The questions that were asked.
    private var asked: [String] = []

    override func setUp() async throws {
        authClient = MockSupabaseAuthClient()
        let session = MockSupabaseAuthClient.makeSession()
        authClient.emit(.signedIn, session: session)
        authClient.sessionResult = .success(session)
        server = PlanServer()
        received = []
        asked = []
        storeURL = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
        let apiClient = APIClient(
            environment: APIEnvironment(baseURL: URL(string: "https://api.moviecal.test")!),
            tokenProvider: SupabaseAuthTokenProvider(authClient: authClient),
            session: MockURLProtocol.makeSession()
        )
        let watchlist = SiriWatchlistService(
            apiClient: apiClient, authClient: authClient, recentMovies: RecentMovieStore(fileURL: storeURL)
        )
        navigator = AppNavigator()
        service = SiriPlanService(
            apiClient: apiClient, watchlist: watchlist,
            friends: SiriFriendsService(apiClient: apiClient, watchlist: watchlist), navigator: navigator,
            onPlan: { [weak self] in self?.received.append($0) }
        )
        MockURLProtocol.requestHandler = server.handle
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        try? FileManager.default.removeItem(at: storeURL)
    }

    // MARK: - Helpers

    private func date(_ clock: String) -> Date { TheaterClock.read(clock)! }

    private typealias Wanted = SiriPlanService.WantedTime

    /// Friday, January 8 at 7:00 PM, unless told otherwise.
    private func friday(_ movie: String? = nil, theater: String? = nil) -> Wanted {
        Wanted(movieTitle: movie, day: date("2027-01-08T00:00"), time: date("2026-12-27T19:00"), theater: theater)
    }

    private func mark(_ wanted: Wanted) async throws -> SiriPlanService.Reply {
        try await service.mark(wanted) { self.asked.append($0.spoken) }
    }

    private func notThisTime(_ title: String? = nil) async throws -> SiriPlanService.Reply {
        try await service.notThisTime(movieTitled: title) { self.asked.append($0.spoken) }
    }

    private func spoken(_ reply: SiriPlanService.Reply) -> String {
        switch reply {
        case .answer(let answer): answer.spoken
        case .ask(let question, let choices): "\(question) \(choices)"
        }
    }

    private func assertThrows(
        _ expected: SiriError, file: StaticString = #filePath, line: UInt = #line, _ operation: () async throws -> Void
    ) async {
        do {
            try await operation()
            XCTFail("Expected \(expected)", file: file, line: line)
        } catch {
            XCTAssertEqual(error as? SiriError, expected, file: file, line: line)
        }
    }

    private let promise = "It’s not a promise. You can change your mind, even after a time is picked."

    // MARK: - When are we going

    func testAPickedPlanSaysWhenWhereAndWho() async throws {
        server.plans = [.dune(picked: "t0", going: ["Ana", "Sam"])]

        let answer = try await service.whenAreWeGoing(movieTitled: "dune part three")

        XCTAssertEqual(
            answer.spoken,
            "Dune: Part Three is set for Friday, January 8 at 7:00 PM at Malco, IMAX. You and Sam are going."
        )
        XCTAssertEqual(answer.lines, [
            .init(title: "Dune: Part Three", detail: "Fri, Jan 8, 7:00 PM, Malco, IMAX · Going: You, Sam"),
        ])
        XCTAssertEqual(answer.credits.map(\.name), ["API Cinéma"])
        XCTAssertEqual(server.requests, ["GET plans"], "Nothing searches for showtimes")
    }

    func testNotGoingNotAnsweredAndNobodyGoingEachSaySo() async throws {
        server.plans = [.dune(marks: ["Ana": ["t1"]], picked: "t0", going: ["Sam"])]
        var spoken = try await service.whenAreWeGoing().spoken
        XCTAssertTrue(spoken.hasSuffix("Sam is going. You’re not going."), spoken)

        server.plans = [.dune(picked: "t0", going: ["Sam", "Leo"])]
        spoken = try await service.whenAreWeGoing().spoken
        XCTAssertTrue(spoken.hasSuffix("Sam and Leo are going. You haven’t answered."), spoken)

        server.plans = [.dune(marks: ["Ana": ["t1"]], picked: "t0", past: ["t0"])]
        spoken = try await service.whenAreWeGoing().spoken
        XCTAssertTrue(spoken.contains("was set for"), spoken)
        XCTAssertTrue(spoken.hasSuffix("Nobody was going. You’re not going."), spoken)
    }

    func testWithoutAPickedTimeItCountsTheAnswersLikeTheApp() async throws {
        server.plans = [.dune(marks: ["Ana": ["t0"], "Sam": ["t0"]])]

        let answer = try await service.whenAreWeGoing(movieTitled: "Dune")

        XCTAssertEqual(answer.spoken, "No time is picked for Dune: Part Three yet. 1 friend has answered.")
        XCTAssertTrue(answer.credits.isEmpty, "No showtime is shown")
    }

    func testWithoutAMovieTheNextPickedOneIsSaid() async throws {
        server.plans = [.heat(), .dune(picked: "t0", going: ["Ana"])]

        let answer = try await service.whenAreWeGoing()

        XCTAssertTrue(answer.spoken.hasPrefix("Dune: Part Three is set for"), answer.spoken)
        XCTAssertTrue(answer.spoken.hasSuffix("You are going. You have 1 more plan in MovieCal."), answer.spoken)
        XCTAssertEqual(answer.lines.map(\.title), ["Dune: Part Three", "Heat"])
    }

    func testAnExactTitleLeavesOutOnesLikeIt() async throws {
        server.plans = [.dune(), .heat(title: "Dune", released: "2021-09-15")]

        var spoken = try await service.whenAreWeGoing(movieTitled: "Dune").spoken
        XCTAssertEqual(spoken, "No time is picked for Dune yet. No answers yet.")
        spoken = try await service.whenAreWeGoing(movieTitled: "Part Three").spoken
        XCTAssertEqual(spoken, "No time is picked for Dune: Part Three yet. No answers yet.")
    }

    func testNoPlansAndNoneForTheMovieSaySo() async {
        await assertThrows(.noPlans) { _ = try await self.service.whenAreWeGoing() }
        server.plans = [.heat()]
        await assertThrows(.noPlanForMovie) { _ = try await self.service.whenAreWeGoing(movieTitled: "Dune") }
        await assertThrows(.noPlanForMovie) { _ = try await self.mark(self.friday("Dune")) }
        await assertThrows(.noPlanForMovie) { _ = try await self.notThisTime("Dune") }
        XCTAssertTrue(asked.isEmpty)
    }

    // MARK: - Marking a time

    func testMarkingAsksFirstAndKeepsEarlierMarks() async throws {
        server.plans = [.dune(marks: ["Ana": ["t2"]]), .heat()]

        let reply = try await mark(friday("Dune"))

        let which = "Friday, January 8 at 7:00 PM at Malco, IMAX"
        XCTAssertEqual(asked, [
            "Mark \(which) as a time that works for you, for Dune: Part Three? Friends in the plan will see it. \(promise)",
        ])
        XCTAssertEqual(spoken(reply), "I marked \(which) for Dune: Part Three. \(promise)")
        XCTAssertEqual(server.answers, [.init(timeIds: ["t0", "t2"], notThisTime: false)])
        XCTAssertEqual(received.map(\.yourAnswer.timeIds), [["t0", "t2"]], "The app shows it")
    }

    func testAMarkMadeInTheAppWhileAskingIsKept() async throws {
        server.plans = [.dune()]
        _ = try await service.mark(friday()) { _ in self.server.plans[0].marks["Ana"] = ["t1"] }
        XCTAssertEqual(server.answers.map(\.timeIds), [["t0", "t1"]])
    }

    func testSayingNoOrWalkingAwaySendsNothing() async {
        server.plans = [.dune()]
        do {
            _ = try await service.mark(friday()) { _ in throw No() }
            XCTFail("Expected the no to end it")
        } catch { XCTAssertTrue(error is No) }
        do {
            _ = try await service.notThisTime { _ in throw No() }
            XCTFail("Expected the no to end it")
        } catch { XCTAssertTrue(error is No) }
        XCTAssertEqual(server.requests, ["GET plans", "GET plans"])
        XCTAssertTrue(received.isEmpty)
    }

    func testTwoTheatersAtOneTimeBringUpAQuestion() async throws {
        server.plans = [.dune(extra: [("t9", "2027-01-08T19:00", "AMC Riverside", nil)])]

        var reply = try await mark(friday())
        XCTAssertEqual(reply, .ask("Which time? Some showtimes by API Cinéma.", among: [
            "Friday, January 8 at 7:00 PM, Malco, IMAX", "Friday, January 8 at 7:00 PM, AMC Riverside",
        ]))
        XCTAssertTrue(asked.isEmpty)
        XCTAssertTrue(server.answers.isEmpty)

        // Picking one runs the action again with it.
        var again = friday()
        again.choice = "Friday, January 8 at 7:00 PM, AMC Riverside"
        reply = try await mark(again)
        XCTAssertEqual(asked.count, 1)
        XCTAssertEqual(server.answers.map(\.timeIds), [["t9"]])

        // So does saying the theater, or the format.
        for (theater, id) in [("AMC", "t9"), ("imax", "t0")] {
            server.plans[0].marks = [:]
            _ = try await mark(friday(theater: theater))
            XCTAssertEqual(server.answers.last?.timeIds, [id])
        }
    }

    func testPartOfATimeAsksWhenSeveralFitAndNamesTheMovies() async throws {
        server.plans = [.dune(), .heat()]

        let reply = try await mark(Wanted(day: date("2027-01-08T00:00")))

        XCTAssertEqual(reply, .ask("Which time? Some showtimes by API Cinéma.", among: [
            "Dune: Part Three, Friday, January 8 at 7:00 PM, Malco, IMAX",
            "Dune: Part Three, Friday, January 8 at 9:30 PM, Malco",
            "Heat, Friday, January 8 at 8:00 PM, Malco",
        ]))
        _ = try await mark(Wanted(choice: "Heat, Friday, January 8 at 8:00 PM, Malco"))
        XCTAssertEqual(server.answeredPlans, ["heat"])
    }

    func testOnlySoManyTimesAreOffered() async throws {
        server.plans = [.dune(extra: (10...20).map { ("x\($0)", "2027-02-\($0)T19:00", "Malco", nil) })]
        guard case .ask(let question, let choices) = try await mark(Wanted()) else { return XCTFail("Expected a question") }
        XCTAssertEqual(choices.count, SiriWatchlistService.matchLimit)
        XCTAssertTrue(question.hasPrefix("Which time? These are the first 10 of 14."), question)
    }

    func testTheSameTimeInTwoPlansForOneMovieCannotBeToldApart() async {
        server.plans = [.dune(), .dune(id: "other")]
        await assertThrows(.plansLookAlike) { _ = try await self.mark(self.friday()) }
        await assertThrows(.plansLookAlike) { _ = try await self.notThisTime("Dune") }
        XCTAssertTrue(asked.isEmpty)
    }

    func testATimeThatIsNotInThePlanSaysSoAndListsThatDay() async throws {
        server.plans = [.dune()]
        var wanted = friday()
        wanted.time = date("2026-12-27T07:00")

        var reply = try await mark(wanted)
        XCTAssertEqual(
            spoken(reply),
            "That time isn’t in the plan for Dune: Part Three, so nothing changed. The times there: "
                + "Friday, January 8 at 7:00 PM, Malco, IMAX; Friday, January 8 at 9:30 PM, Malco."
        )
        wanted.day = date("2027-01-15T00:00")
        reply = try await mark(wanted)
        XCTAssertTrue(spoken(reply).contains("Saturday, January 9 at 2:10 PM"), spoken(reply))
        XCTAssertTrue(asked.isEmpty)
        XCTAssertTrue(server.answers.isEmpty)
    }

    func testATimeAlreadyMarkedOrStartedIsNotSent() async throws {
        server.plans = [.dune(marks: ["Ana": ["t0"]])]
        let reply = try await mark(friday())
        XCTAssertTrue(spoken(reply).hasPrefix("You already marked Friday, January 8"), spoken(reply))

        server.plans = [.dune(past: ["t0"])]
        await assertThrows(.planTimePast) { _ = try await self.mark(self.friday()) }
        XCTAssertTrue(asked.isEmpty)
        XCTAssertTrue(server.answers.isEmpty)
    }

    func testMarkingAfterNotThisTimeSaysItReplacesIt() async throws {
        server.plans = [.dune(declined: true)]
        _ = try await mark(friday())
        XCTAssertTrue(asked[0].contains("It replaces your Not This Time."), asked[0])
        XCTAssertEqual(server.answers, [.init(timeIds: ["t0"], notThisTime: false)])
    }

    // MARK: - Not this time

    func testNotThisTimeSaysWhichMarksItTakesOff() async throws {
        server.plans = [.dune(marks: ["Ana": ["t0", "t2"]])]

        var reply = try await notThisTime("Dune")

        XCTAssertEqual(asked, [
            "Say not this time to Dune: Part Three? Friends in the plan will see it. "
                + "It takes off the 2 times you marked. You can change your mind later.",
        ])
        XCTAssertEqual(server.answers, [.init(timeIds: [], notThisTime: true)])
        reply = try await notThisTime("Dune")
        XCTAssertTrue(spoken(reply).hasPrefix("You already said not this time"), spoken(reply))
        XCTAssertEqual(server.answers.count, 1)
    }

    func testNotThisTimeLeavesAMarkItDidNotName() async {
        server.plans = [.dune()]
        await assertThrows(.planChanged) {
            _ = try await self.service.notThisTime { _ in self.server.plans[0].marks["Ana"] = ["t1"] }
        }
        XCTAssertTrue(server.answers.isEmpty)
    }

    func testNotThisTimeAsksWhichMovie() async throws {
        server.plans = [.dune(), .heat()]
        let reply = try await notThisTime()
        XCTAssertEqual(reply, .ask("Which movie?", among: ["Dune: Part Three (2026)", "Heat (1995)"]))
        _ = try await notThisTime("Heat (1995)")
        XCTAssertEqual(server.answeredPlans, ["heat"])
    }

    // MARK: - One movie in two circles

    /// A plan for the same movie and times with the person's second circle.
    private func family(
        _ name: String = "Family", marks: [String: [String]] = [:], picked: String? = nil, going: [String] = []
    ) -> PlanServer.Plan {
        .dune(id: "dune2", family: name, marks: marks, picked: picked, going: going)
    }

    func testEachPlanSaysItsCircle() async throws {
        server.plans = [.dune(picked: "t0", going: ["Ana", "Sam"]), family(marks: ["Sam": ["t1"]]), .heat()]

        var answer = try await service.whenAreWeGoing(movieTitled: "Dune")
        XCTAssertEqual(
            answer.spoken,
            "Dune: Part Three with Friday Crew is set for Friday, January 8 at 7:00 PM at Malco, IMAX. You and Sam are going. "
                + "No time is picked for Dune: Part Three with Family yet. 1 friend has answered."
        )
        XCTAssertEqual(answer.lines, [
            .init(title: "Dune: Part Three", detail: "Friday Crew · Fri, Jan 8, 7:00 PM, Malco, IMAX · Going: You, Sam"),
            .init(title: "Dune: Part Three", detail: "Family · 1 friend has answered"),
        ])
        answer = try await service.whenAreWeGoing()
        XCTAssertTrue(answer.spoken.hasPrefix("Dune: Part Three with Friday Crew is set for"), answer.spoken)
        XCTAssertEqual(answer.lines.last?.detail, "No answers yet", "Heat has only one plan")
        answer = try await service.whenAreWeGoing(movieTitled: "Dune: Part Three with Family")
        XCTAssertEqual(answer.spoken, "No time is picked for Dune: Part Three with Family yet. 1 friend has answered.")
    }

    func testMarkingAsksWhichCircleAndChangesOnlyThatPlan() async throws {
        server.plans = [.dune(), family()]

        let reply = try await mark(friday("Dune"))
        let time = "Friday, January 8 at 7:00 PM, Malco, IMAX"
        XCTAssertEqual(reply, .ask("Which time? Some showtimes by API Cinéma.", among: [
            "\(time), with Friday Crew", "\(time), with Family",
        ]))
        XCTAssertTrue(asked.isEmpty)

        var again = friday("Dune")
        again.choice = "\(time), with Family"
        _ = try await mark(again)
        XCTAssertEqual(asked.count, 1)
        XCTAssertTrue(asked[0].contains("for Dune: Part Three with Family?"), asked[0])
        XCTAssertEqual(server.answeredPlans, ["dune2"])
        XCTAssertEqual(received.map(\.id), ["dune2"])
        XCTAssertEqual(server.plans[0].marks, [:])

        // The other plan was cancelled before the answer, or came only then.
        server.plans = [family()]
        _ = try await mark(again)
        XCTAssertEqual(server.answeredPlans, ["dune2", "dune2"])
        server.plans = [.dune()]
        let gone = try await mark(again)
        XCTAssertTrue(spoken(gone).contains("so nothing changed"), spoken(gone))
        server.plans = [.dune(), family()]
        again.choice = time
        guard case .ask = try await mark(again) else { return XCTFail("Expected the question again") }
        XCTAssertEqual(server.answeredPlans.count, 2)
    }

    func testATimeInOnlyOneOfThePlansStillNamesTheCircle() async throws {
        server.plans = [.dune(picked: "t0"), family()]
        _ = try await mark(friday("Dune"))
        XCTAssertTrue(asked[0].contains("for Dune: Part Three with Family?"), asked[0])
        XCTAssertEqual(server.answeredPlans, ["dune2"])
    }

    func testNotThisTimeAsksWhichPlanAndChangesOnlyThatOne() async throws {
        server.plans = [.dune(marks: ["Ana": ["t0"]]), family()]

        var reply = try await notThisTime("Dune")
        let names = ["Dune: Part Three (2026) with Friday Crew", "Dune: Part Three (2026) with Family"]
        XCTAssertEqual(reply, .ask("Which plan?", among: names))
        XCTAssertTrue(asked.isEmpty)
        reply = try await notThisTime(names[1])
        XCTAssertTrue(asked[0].hasPrefix("Say not this time to Dune: Part Three with Family?"), asked[0])
        XCTAssertEqual(server.answeredPlans, ["dune2"])
        XCTAssertEqual(server.plans[0].marks, ["Ana": ["t0"]])

        server.plans = [.dune(), family(), .heat()]
        reply = try await notThisTime()
        XCTAssertEqual(reply, .ask("Which movie?", among: names + ["Heat (1995)"]))
        server.plans = [.dune(picked: "t0"), family()]
        _ = try await notThisTime("Dune")
        XCTAssertTrue(asked.last!.contains("with Family?"), "Only one takes an answer, and it is named")
    }

    /// Such as when it was cancelled just before the answer, or in a saved shortcut.
    func testAnotherCirclesPlanIsNamedWhenTheOneSaidIsGone() async throws {
        for title in ["Dune: Part Three (2026) with Family", "Dune: Part Three with Family"] {
            server.plans = [.dune()]
            _ = try await notThisTime(title)
            XCTAssertTrue(asked.last!.hasPrefix("Say not this time to Dune: Part Three with Friday Crew?"), asked.last!)
            server.plans = [.dune()]
            _ = try await mark(friday(title))
            XCTAssertTrue(asked.last!.contains("for Dune: Part Three with Friday Crew?"), asked.last!)
        }
    }

    func testCirclesWithOneNameCannotBeToldApart() async {
        for name in ["Friday Crew", "friday crew!"] {
            server.plans = [.dune(), family(name)]
            await assertThrows(.plansLookAlike) { _ = try await self.mark(self.friday()) }
            await assertThrows(.plansLookAlike) { _ = try await self.notThisTime("Dune") }
        }
        XCTAssertTrue(asked.isEmpty)
        XCTAssertTrue(server.answers.isEmpty)
    }

    func testOpensThePlanOfTheCircleThatWasSaid() async throws {
        server.plans = [.dune(), family()]
        var said = try await service.open(movieTitled: "Dune")
        XCTAssertEqual(said, "More than one plan fits. Here are your plans.")
        said = try await service.open(movieTitled: "Dune: Part Three with Family")
        XCTAssertEqual(said, "Opening the plan for Dune: Part Three with Family.")
        XCTAssertEqual(navigator.planToOpen, "dune2")
    }

    // MARK: - Plans that take no answer, and trouble

    func testAPickedPlanGetsAPlainAnswer() async throws {
        server.plans = [.dune(picked: "t0", going: ["Sam"])]
        for reply in [try await mark(friday()), try await notThisTime()] {
            XCTAssertTrue(spoken(reply).hasPrefix("A time is already picked. Dune: Part Three is set for"), spoken(reply))
        }
        server.plans = [.dune(isAsked: false)]
        let reply = try await mark(friday())
        XCTAssertEqual(spoken(reply), "You weren’t asked to the plan for Dune: Part Three, so you can’t answer it.")
        XCTAssertTrue(asked.isEmpty)
        XCTAssertTrue(server.answers.isEmpty)
    }

    func testAPlanThatChangedWhileAskingSaysSo() async {
        server.plans = [.dune()]
        await assertThrows(.planTimePicked) {
            _ = try await self.service.mark(self.friday()) { _ in self.server.plans[0].picked = "t1" }
        }
        server.plans = [.dune()]
        await assertThrows(.planGone) {
            _ = try await self.service.mark(self.friday()) { _ in self.server.plans = [] }
        }
        for (code, error) in [("time_picked", SiriError.planTimePicked), ("time_past", .planTimePast), ("plan_over", .planGone)] {
            server.plans = [.dune()]
            server.refusal = code
            await assertThrows(error) { _ = try await self.mark(self.friday()) }
        }
        XCTAssertTrue(received.isEmpty)
    }

    func testALostReplyThatWorkedIsNoFailure() async throws {
        server.plans = [.dune()]
        server.losesReply = true
        let reply = try await mark(friday())
        XCTAssertTrue(spoken(reply).hasPrefix("I marked"), spoken(reply))
        XCTAssertEqual(received.count, 1)
    }

    func testSomeoneElseSigningInWhileAskingChangesNothing() async {
        server.plans = [.dune()]
        await assertThrows(.serverTrouble) {
            _ = try await self.service.mark(self.friday()) { _ in
                self.authClient.emit(.signedIn, session: MockSupabaseAuthClient.makeSession())
            }
        }
        XCTAssertEqual(server.requests, ["GET plans"])
    }

    func testOfflineAndSignedOutSaySo() async {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await assertThrows(.offline) { _ = try await self.service.whenAreWeGoing() }
        MockURLProtocol.requestHandler = server.handle
        authClient.emit(.signedOut, session: nil)
        await assertThrows(.signedOut) { _ = try await self.service.whenAreWeGoing() }
        await assertThrows(.signedOut) { _ = try await self.mark(self.friday()) }
        XCTAssertTrue(server.requests.isEmpty)
    }

    // MARK: - Opening

    func testOpensOnePlanOrTheTabWhenSeveralFit() async throws {
        server.plans = [.dune(), .heat()]
        var said = try await service.open(movieTitled: "Heat")
        XCTAssertEqual(said, "Opening the plan for Heat.")
        XCTAssertEqual(navigator.tab, .friends)
        XCTAssertEqual(navigator.planToOpen, "heat")
        XCTAssertEqual(received.map(\.id), ["heat"])

        said = try await service.open()
        XCTAssertEqual(said, "Here are your plans.")
        XCTAssertNil(navigator.planToOpen)
        XCTAssertEqual(navigator.arrivals, 2)
        navigator.openFriends(plan: "heat")
        navigator.reset()
        XCTAssertNil(navigator.planToOpen, "Not for the next person")
    }

    /// What Siri changed is in the app's list, so the next tap there can't undo it.
    func testTheAppTakesInWhatSiriChanged() async throws {
        server.plans = [.dune()]
        let plans = MoviePlans(apiClient: FakeImportServer.makeClient())
        let changed = try PlanServer.decode(.dune(marks: ["Ana": ["t0"]]))
        plans.received(changed)
        XCTAssertNil(plans.plans, "In no circle")

        plans.circlesChanged(to: ["c1": "Ana"])
        await plans.firstLoad?.value
        XCTAssertEqual(plans.plan("dune")?.yourAnswer.timeIds, [])
        plans.received(changed)
        XCTAssertEqual(plans.plan("dune")?.yourAnswer.timeIds, ["t0"])

        plans.circlesChanged(to: ["c1": "Leo"])
        await plans.firstLoad?.value
        plans.received(changed)
        XCTAssertEqual(plans.plan("dune")?.yourAnswer.timeIds, [], "It was read for someone else")
    }

    // MARK: - The actions

    func testEveryActionNeedsAnUnlockedPhone() {
        let actions: [any AppIntent.Type] = [
            WhenAreWeSeeingMovieIntent.self, MarkPlanTimeIntent.self, SayNotThisTimeIntent.self, OpenMoviePlanIntent.self,
        ]
        for action in actions { XCTAssertEqual(action.authenticationPolicy, .requiresLocalDeviceAuthentication) }
    }

    /// Apple's limit for a view in Siri is 400 points, at the normal text size.
    func testTheCardIsShortEnoughForSiri() throws {
        let line = SiriAnswer.Line(
            title: "The Lord of the Rings: The Fellowship of the Ring",
            detail: Array(repeating: "Bartholomew", count: 19).joined(separator: ", ")
        )
        let card = AnswerCard(answer: SiriAnswer(
            spoken: "", heading: "Movie plans", lines: Array(repeating: line, count: SiriPlanService.cardLimit),
            hidden: 12, putsDetailsBelow: true, credits: [.init(name: "API Cinéma", url: "https://api-cinema.com")]
        )).frame(width: 340)

        XCTAssertLessThanOrEqual(try XCTUnwrap(ImageRenderer(content: card).uiImage).size.height, 400)
    }
}

/// Holds the plans of Ana, Sam and Leo, and takes Ana's answers.
private final class PlanServer {
    struct Plan {
        var id: String
        var title: String
        var released: String
        var times: [(id: String, startsAt: String, theater: String, format: String?)]
        var marks: [String: [String]] = [:]
        var declined = false
        var picked: String?
        var going: [String] = []
        var past: [String] = []
        var isAsked = true
        var circle = (id: "c1", name: "Friday Crew")

        static func dune(
            id: String = "dune", family: String? = nil, marks: [String: [String]] = [:], declined: Bool = false, picked: String? = nil,
            going: [String] = [], past: [String] = [], isAsked: Bool = true,
            extra: [(String, String, String, String?)] = []
        ) -> Plan {
            Plan(
                id: id, title: "Dune: Part Three", released: "2026-12-18",
                times: [
                    ("t0", "2027-01-08T19:00", "Malco", "IMAX"), ("t1", "2027-01-08T21:30", "Malco", nil),
                    ("t2", "2027-01-09T14:10", "Malco", nil),
                ] + extra,
                marks: marks, declined: declined, picked: picked, going: going, past: past, isAsked: isAsked,
                circle: family.map { ("c2", $0) } ?? ("c1", "Friday Crew")
            )
        }

        static func heat(title: String = "Heat", released: String = "1995-12-15") -> Plan {
            Plan(id: "heat", title: title, released: released, times: [("h0", "2027-01-08T20:00", "Malco", nil)])
        }

        var json: [String: Any] {
            [
                "id": id, "circle": ["id": circle.id, "name": circle.name], "canManage": !isAsked,
                "isOver": false, "pickedTimeId": picked ?? NSNull(),
                "movie": ["id": title.count, "tmdbId": title.count, "title": title, "releaseDate": released],
                "credits": [["name": "API Cinéma", "url": "https://api-cinema.com"]],
                "people": (isAsked ? ["Ana", "Sam", "Leo"] : ["Sam", "Leo"]).map { name -> [String: Any] in
                    let hasMarks = marks[name]?.isEmpty == false
                    return [
                        "id": name, "name": name, "isYou": name == "Ana",
                        "answer": hasMarks ? "times" : name == "Ana" && declined ? "not_this_time" : "none",
                        "going": picked == nil ? NSNull() : going.contains(name),
                    ]
                },
                "times": times.map { time -> [String: Any] in
                    [
                        "id": time.id, "theaterName": time.theater, "startsAt": time.startsAt,
                        "format": time.format ?? NSNull(), "isPast": past.contains(time.id),
                        "markedBy": marks.filter { $0.value.contains(time.id) }.keys.sorted(),
                    ]
                },
            ]
        }
    }

    struct Answer: Equatable {
        let timeIds: [String]
        let notThisTime: Bool
    }

    var plans: [Plan] = []
    /// Refuses the next answers with this code.
    var refusal: String?
    /// Carries out the next answer, but loses its reply.
    var losesReply = false
    private(set) var requests: [String] = []
    private(set) var answers: [Answer] = []
    private(set) var answeredPlans: [String] = []

    static func decode(_ plan: Plan) throws -> MoviePlan {
        try JSONDecoder().decode(MoviePlan.self, from: JSONSerialization.data(withJSONObject: plan.json))
    }

    func handle(_ request: URLRequest) throws -> (HTTPURLResponse, Data) {
        let url = request.url!
        requests.append("\(request.httpMethod!) \(url.lastPathComponent)")
        if url.lastPathComponent == "plans" { return try reply(url, 200, ["plans": plans.map(\.json)]) }
        let isAnswer = url.lastPathComponent == "answer"
        let id = isAnswer ? url.deletingLastPathComponent().lastPathComponent : url.lastPathComponent
        guard let index = plans.firstIndex(where: { $0.id == id }) else {
            return try reply(url, 404, ["code": "plan_not_found", "error": "No."])
        }
        if isAnswer {
            if let refusal { return try reply(url, 409, ["code": refusal, "error": "No."]) }
            let body = try JSONSerialization.jsonObject(with: FakeImportServer.body(of: request)) as! [String: Any]
            let answer = Answer(timeIds: body["timeIds"] as! [String], notThisTime: body["notThisTime"] as! Bool)
            answers.append(answer)
            answeredPlans.append(id)
            plans[index].marks["Ana"] = answer.timeIds
            plans[index].declined = answer.notThisTime
            if losesReply {
                losesReply = false
                throw URLError(.networkConnectionLost)
            }
        }
        return try reply(url, 200, ["plan": plans[index].json])
    }

    private func reply(_ url: URL, _ status: Int, _ body: [String: Any]) throws -> (HTTPURLResponse, Data) {
        (
            HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!,
            try JSONSerialization.data(withJSONObject: body)
        )
    }
}
