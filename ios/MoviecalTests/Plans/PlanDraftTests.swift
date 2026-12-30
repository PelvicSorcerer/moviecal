import XCTest
@testable import Moviecal

@MainActor
final class PlanDraftTests: XCTestCase {
    private let suite = "PlanDraftTests"
    private var defaults: UserDefaults!
    private let server = FakePlanServer()
    private var clock = TheaterClock.read("2026-12-26T12:00")!

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        SavedZipCode(defaults: defaults).save("38017")
        server.start()
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private func movie(_ releaseDate: String?, isStreaming: Bool = false, _ status: TheaterStatus? = nil) -> Movie {
        Movie(
            id: 1, tmdbId: 603, title: "The Matrix", releaseDate: releaseDate, posterPath: nil, overview: nil,
            showtimesDates: isStreaming ? nil : ShowtimesFixtures.dates(releaseDate), theaterStatus: status
        )
    }

    private func makeDraft(
        releaseDate: String? = "2026-12-18", isStreaming: Bool = false, _ status: TheaterStatus? = nil
    ) -> PlanDraft {
        PlanDraft(
            movie: movie(releaseDate, isStreaming: isStreaming, status), circleId: "c1", people: FakePlanServer.friends,
            wanting: ["Sam", "Priya"], apiClient: FakeImportServer.makeClient(), savedZip: SavedZipCode(defaults: defaults),
            today: "2026-12-26", now: { self.clock }
        )
    }

    /// The showings of the day being looked at, as times to offer.
    private func times(_ draft: PlanDraft) -> [NewPlanTime] {
        guard case .loaded(let response) = draft.showtimes?.state, let theater = response.shownTheaters.first
        else { return [] }
        return theater.showings.map { draft.time(for: $0, at: theater) }
    }

    private func type(_ startsAt: String, _ theater: String = "Paradiso", in draft: PlanDraft) {
        draft.add(theater: theater, at: TheaterClock.read(startsAt)!)
    }

    // MARK: - Choosing times

    func testLooksUpADayOnceAndKeepsChoicesBetweenDays() async throws {
        let draft = makeDraft()
        let showtimes = try XCTUnwrap(draft.showtimes)
        XCTAssertEqual(server.requests, [])
        await showtimes.load()
        XCTAssertEqual(server.lookups, ["GET /api/v1/showtimes?tmdb_id=603&zip=38017&date=2026-12-26"])

        let late = times(draft)[1]
        draft.toggle(late)
        XCTAssertEqual(late.showing, .init(source: "api-cinema", id: "s2", zip: "38017", date: "2026-12-26"))
        showtimes.changeDate("2026-12-27")
        await showtimes.load()
        type("2026-12-27T19:30", " Paradiso ", in: draft)
        XCTAssertEqual(server.lookups.count, 2)

        showtimes.changeDate("2026-12-26")
        XCTAssertNotEqual(showtimes.state, .loading, "Already seen")
        await showtimes.load()
        XCTAssertEqual(server.lookups.count, 2)
        XCTAssertTrue(draft.isChosen(times(draft)[1]))
        XCTAssertEqual(draft.count(on: "2026-12-26"), 1, "A showing after midnight counts for the day it's listed on")
        XCTAssertEqual(draft.chosen.map(\.place), ["Malco Cinema Grill, IMAX", "Paradiso"])
        XCTAssertEqual(draft.askTitle, "Ask About 2 Times")

        draft.toggle(late)
        XCTAssertEqual(draft.chosen.map(\.startsAt), ["2026-12-27T19:30"])
    }

    func testOpeningItAgainStartsWhereTheHomeZipCodeIsAndAsksForNoDayTwice() async throws {
        let draft = makeDraft()
        let showtimes = try XCTUnwrap(draft.showtimes)
        await showtimes.load()
        let time = times(draft)[0]
        draft.toggle(time)
        showtimes.editZip()

        draft.reopen(people: FakePlanServer.friends)
        XCTAssertNil(showtimes.search)
        await showtimes.load()
        XCTAssertEqual(showtimes.search?.zip, "38017")
        XCTAssertFalse(showtimes.isEditingZip)
        XCTAssertNotEqual(showtimes.state, .loading)
        XCTAssertEqual(draft.chosen, [time])
        XCTAssertEqual(server.lookups.count, 1)
    }

    func testAFailedDayCanBeAskedForAgain() async throws {
        let showtimes = try XCTUnwrap(makeDraft().showtimes)
        server.isOffline = true
        await showtimes.load()
        XCTAssertEqual(showtimes.state, .failed)
        server.isOffline = false
        showtimes.changeDate("2026-12-27")
        showtimes.changeDate("2026-12-26")
        await showtimes.load()
        XCTAssertNotEqual(showtimes.state, .failed)
    }

    func testWithTheWeeklyLimitUsedUpATimeCanStillBeTypedIn() async throws {
        let draft = makeDraft()
        await draft.showtimes?.load()
        XCTAssertNil(draft.noShowtimesText)

        server.showtimes = Data(#"{"radiusMiles":30,"sources":[{"name":"A","credit":null,"status":"limit-reached","theaters":[]}]}"#.utf8)
        let limited = makeDraft()
        await limited.showtimes?.load()
        XCTAssertEqual(limited.noShowtimesText, "You can still type in a time to ask about.")
        limited.showtimes?.editZip()
        XCTAssertNil(limited.noShowtimesText)
    }

    func testNothingIsLookedUpFarFromTheRelease() {
        let coming = makeDraft(releaseDate: "2027-03-19")
        XCTAssertNil(coming.showtimes)
        XCTAssertEqual(coming.noShowtimesText, "Showtimes aren’t out yet. Type in a time to ask about.")
        XCTAssertEqual(TheaterClock.write(coming.suggestedTime), "2027-03-19T19:00")
        XCTAssertEqual(makeDraft(releaseDate: nil).noShowtimesText, coming.noShowtimesText)
        let gone = "This movie doesn’t seem to be in theaters. Type in a time to ask about."
        XCTAssertEqual(makeDraft(releaseDate: "1999-03-31").noShowtimesText, gone)
        for date in ["2026-12-18", "2027-01-08"] {
            let streaming = makeDraft(releaseDate: date, isStreaming: true)
            XCTAssertNil(streaming.showtimes, date)
            XCTAssertEqual(streaming.noShowtimesText, gone, date)
        }
        XCTAssertNil(makeDraft().noShowtimesText)

        // What the server found decides, whatever the dates.
        XCTAssertNotNil(makeDraft(releaseDate: "1999-03-31", .playing).showtimes)
        XCTAssertEqual(makeDraft(.left).noShowtimesText, gone)
        let soon = makeDraft(releaseDate: "2027-01-08", .upcoming)
        XCTAssertNil(soon.showtimes)
        XCTAssertEqual(soon.noShowtimesText, coming.noShowtimesText)
        XCTAssertEqual(makeDraft(releaseDate: "2027-01-08", isStreaming: true, .upcoming).noShowtimesText, gone)
    }

    func testTheSuggestedTimeIsNeverPast() {
        let draft = makeDraft()
        XCTAssertEqual(TheaterClock.write(draft.suggestedTime), "2026-12-26T19:00")
        clock = TheaterClock.read("2026-12-26T21:00")!
        XCTAssertEqual(TheaterClock.write(draft.suggestedTime), "2026-12-27T19:00")
    }

    func testTheSameTimeCountsOnceAndThereIsALimit() {
        let draft = makeDraft()
        type("2026-12-27T19:30", in: draft)
        type("2026-12-27T19:30", in: draft)
        XCTAssertEqual(draft.chosen.count, 1)
        for minute in 0..<PlanDraft.mostTimes { type("2026-12-28T19:\(10 + minute)", in: draft) }
        XCTAssertEqual(draft.chosen.count, PlanDraft.mostTimes)
        XCTAssertNotNil(draft.errorMessage)
    }

    // MARK: - Who is asked

    func testStartsWithThoseWhoWantToSeeItAndAnyoneCanBeAdded() {
        let draft = makeDraft()
        XCTAssertEqual(draft.askingText, "Asking Sam and Priya")
        draft.setAsked(FakePlanServer.friends[2], true)
        XCTAssertEqual(draft.askingText, "Asking all 3")
        type("2026-12-27T19:30", in: draft)
        XCTAssertTrue(draft.canAsk)
        FakePlanServer.friends.forEach { draft.setAsked($0, false) }
        XCTAssertFalse(draft.canAsk)
    }

    // MARK: - Asking

    func testAsksWithEveryChoice() async throws {
        let draft = makeDraft()
        await draft.showtimes?.load()
        draft.toggle(times(draft)[0])
        type("2026-12-27T19:30", in: draft)
        await draft.ask()

        XCTAssertEqual(draft.plan?.friends.map(\.name), ["Sam", "Priya"])
        let body = try XCTUnwrap(server.starts.first)
        XCTAssertEqual(body["tmdbId"] as? Int, 603)
        XCTAssertEqual(body["timeZone"] as? String, TimeZone.current.identifier)
        let sent = try XCTUnwrap(body["times"] as? [[String: Any]])
        XCTAssertEqual(sent[0]["showing"] as? [String: String], [
            "source": "api-cinema", "id": "s1", "zip": "38017", "date": "2026-12-26",
        ])
        XCTAssertEqual(sent[1] as? [String: String], ["theaterName": "Paradiso", "startsAt": "2026-12-27T19:30"])
    }

    func testOfflineKeepsTheChoicesAndTheSamePlan() async {
        let draft = makeDraft()
        type("2026-12-27T19:30", in: draft)
        server.isOffline = true
        await draft.ask()
        XCTAssertNil(draft.plan)
        XCTAssertNotNil(draft.errorMessage)
        XCTAssertEqual(draft.chosen.count, 1)

        server.isOffline = false
        await draft.ask()
        XCTAssertEqual(draft.plan?.id, draft.id)
        XCTAssertNil(draft.errorMessage)
    }

    func testALostReplyFindsThePlan() async {
        let draft = makeDraft()
        type("2026-12-27T19:30", in: draft)
        server.losesReply = true
        await draft.ask()
        XCTAssertEqual(draft.plan?.id, draft.id)
        XCTAssertEqual(server.starts.count, 1)
        XCTAssertEqual(server.plans.count, 1)
    }

    /// The reply was lost, and a retry is refused although the plan exists.
    func testARefusedRepeatShowsThePlanThatExists() async throws {
        for code in ["time_past", "member_not_found"] {
            let draft = makeDraft()
            type("2026-12-27T19:30", in: draft)
            try await FakeImportServer.makeClient().startPlan(NewPlanRequest(
                id: draft.id, tmdbId: 603, memberIds: ["Sam"], timeZone: "UTC", times: draft.chosen
            ))
            server.refusals = [(code == "time_past" ? 409 : 404, code)]
            await draft.ask()
            XCTAssertEqual(draft.plan?.id, draft.id, code)
            XCTAssertNil(draft.errorMessage, code)
        }
    }

    /// Times chosen after the lost try still reach the plan.
    func testARefusedRepeatAddsTheTimesThatAreMissing() async throws {
        let draft = makeDraft()
        type("2026-12-26T13:00", in: draft)
        try await FakeImportServer.makeClient().startPlan(NewPlanRequest(
            id: draft.id, tmdbId: 603, memberIds: ["Sam"], timeZone: "UTC", times: draft.chosen
        ))
        type("2026-12-27T19:30", in: draft)
        clock = TheaterClock.read("2026-12-26T14:00")!
        server.refusals = [(409, "time_past")]
        await draft.ask()
        XCTAssertEqual(draft.plan?.times.map(\.startsAt), ["2026-12-26T13:00", "2026-12-27T19:30"])
        XCTAssertEqual(server.plans.count, 1)
    }

    func testATimeThatHasStartedIsTakenOut() async {
        let draft = makeDraft()
        type("2026-12-26T13:00", in: draft)
        type("2026-12-27T19:30", in: draft)
        clock = TheaterClock.read("2026-12-26T14:00")!
        server.refusals = [(409, "time_past")]
        await draft.ask()
        XCTAssertNil(draft.plan)
        XCTAssertEqual(draft.chosen.map(\.startsAt), ["2026-12-27T19:30"])
        XCTAssertEqual(draft.errorMessage?.contains("already started"), true)
    }

    func testTooManyLookupsKeepsTheChoicesAndSaysToWait() async {
        let draft = makeDraft()
        draft.add(theater: "Malco", at: TheaterClock.read("2050-01-08T19:00")!)
        server.refusals = [(503, "rate_limited")]
        await draft.ask()
        XCTAssertEqual(
            draft.errorMessage,
            "We couldn’t ask your friends. Your choices are still here. Too many movie lookups are happening right now. Wait a minute, then try again."
        )
        XCTAssertEqual(draft.chosen.count, 1)
        await draft.ask()
        XCTAssertNotNil(draft.plan)
    }

    func testSomeoneWhoLeftIsNoLongerAsked() async {
        let draft = makeDraft()
        type("2026-12-27T19:30", in: draft)
        draft.refreshPeople = { Array(FakePlanServer.friends.dropFirst()) }
        server.refusals = [(404, "member_not_found")]
        await draft.ask()
        XCTAssertEqual(draft.askedPeople.map(\.name), ["Priya"])
        XCTAssertEqual(draft.errorMessage?.contains("no longer in your circle"), true)
    }

    // MARK: - The person's plans

    private func reopen(_ plans: MoviePlans, today: String = "2026-12-26") -> PlanDraft {
        plans.draft(
            for: movie("2027-03-19"), in: "c1", people: FakePlanServer.friends, wanting: ["Sam"],
            savedZip: SavedZipCode(defaults: defaults), today: today, refreshPeople: { nil }
        )
    }

    func testClosingTheScreenKeepsTheChoicesUntilTheyAreAskedAbout() async {
        let plans = MoviePlans(apiClient: FakeImportServer.makeClient())
        plans.circlesChanged(to: ["c1": "Ana"])
        await plans.firstLoad?.value
        XCTAssertEqual(plans.plans, [])

        let draft = reopen(plans)
        type("2099-01-01T19:30", in: draft)
        XCTAssertTrue(reopen(plans) === draft)
        XCTAssertFalse(reopen(plans, today: "2026-12-27") === draft, "Yesterday's showtimes are of no use")

        let tried = reopen(plans, today: "2026-12-27")
        type("2099-01-01T19:30", in: tried)
        server.isOffline = true
        await tried.ask()
        XCTAssertTrue(reopen(plans, today: "2026-12-28") === tried, "It may exist, so its id is kept")

        server.isOffline = false
        await tried.ask()
        XCTAssertEqual(plans.plan(for: movie(nil), in: "c1")?.id, tried.id)
        XCTAssertFalse(reopen(plans, today: "2026-12-28") === tried)

        await plans.load()
        XCTAssertEqual(plans.plans?.count, 1)
        plans.circlesChanged(to: [:])
        XCTAssertNil(plans.plans)
    }
}
