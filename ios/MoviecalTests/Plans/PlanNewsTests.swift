import XCTest
@testable import Moviecal

/// Adding times to a running plan, and which plans are worth a look. Each
/// `launch()` stands for a new start of the app.
@MainActor
final class PlanNewsTests: XCTestCase {
    private let suite = "PlanNewsTests"
    private var defaults: UserDefaults!
    private var server = AnswerServer()

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        server = AnswerServer()
        MockURLProtocol.requestHandler = server.handle
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private func launch(as membership: String = "Ana") async -> MoviePlans {
        let plans = MoviePlans(apiClient: FakeImportServer.makeClient(), defaults: defaults)
        plans.circlesChanged(to: ["c1": membership])
        await plans.firstLoad?.value
        return plans
    }

    private func news(_ plans: MoviePlans) -> PlanNews? { plans.plan("p").flatMap(plans.news) }

    private func addition(_ plans: MoviePlans) -> PlanDraft {
        plans.draft(addingTo: plans.plan("p")!, savedZip: SavedZipCode(defaults: defaults), today: "2026-12-26")
    }

    private func type(_ startsAt: String, _ theater: String = "Paradiso", in draft: PlanDraft) {
        draft.add(theater: theater, at: TheaterClock.read(startsAt)!)
    }

    // MARK: - What's new

    func testAPlanIsNewUntilItIsOpened() async {
        let plans = await launch()
        XCTAssertEqual(news(plans), .new)
        XCTAssertTrue(plans.hasNews)
        plans.looked(at: "p")
        XCTAssertFalse(plans.hasNews)
        let again = await launch()
        XCTAssertFalse(again.hasNews)
        let other = await launch(as: "Leo")
        XCTAssertEqual(news(other), .new)
    }

    func testOnlyWhatOthersDoIsNews() async {
        let plans = await launch()
        plans.looked(at: "p")
        server.marks["Ana"] = ["t1"]
        await plans.load()
        XCTAssertNil(news(plans), "Answered on another device")

        server.marks["Leo"] = ["t1"]
        await plans.load()
        XCTAssertEqual(news(plans), .updated)
        plans.looked(at: "p")
        XCTAssertNil(news(plans))

        server.pick("t1")
        let again = await launch()
        XCTAssertEqual(news(again), .updated)
        again.looked(at: "p")
        await again.setGoing(false, in: "p")
        XCTAssertNil(news(again))
    }

    func testAnOverPlanIsNoNews() async {
        let plans = await launch()
        var plan = plans.plan("p")!
        plan.isOver = true
        XCTAssertNil(plans.news(of: plan))
    }

    func testThePhoneKeepsNoNamesAndForgetsPlansThatAreGone() async {
        let plans = await launch(as: "m1")
        plans.looked(at: "p")
        let saved = "\(defaults.dictionary(forKey: "friends-plans-seen") ?? [:])"
        XCTAssertTrue(saved.contains("m1"))
        for word in ["Sam", "Leo", "Matrix", "AMC"] { XCTAssertFalse(saved.contains(word), word) }

        server.isCancelled = true
        await plans.load()
        server.isCancelled = false
        await plans.load()
        XCTAssertEqual(news(plans), .new)

        plans.looked(at: "p")
        plans.forget()
        XCTAssertNil(defaults.object(forKey: "friends-plans-seen"))
    }

    // MARK: - Adding times

    func testAddsTimesAlsoAfterOneIsPicked() async {
        server.pick("t0")
        let plans = await launch()
        plans.looked(at: "p")
        let draft = addition(plans)
        XCTAssertFalse(draft.canAsk)
        type("2099-01-08T19:30", in: draft)
        XCTAssertEqual(draft.askTitle, "Add 1 Time")
        XCTAssertTrue(draft.canAsk, "Nobody has to be chosen")
        await draft.ask()
        XCTAssertEqual(server.added.map { $0["theaterName"] as? String }, ["Paradiso"])
        XCTAssertEqual(plans.plan("p")?.times.count, 3)
        XCTAssertFalse(addition(plans) === draft)
    }

    func testATimeInThePlanCannotBeChosen() async {
        let plans = await launch()
        let draft = addition(plans)
        type("2027-01-02T14:10", "malco downtown", in: draft)
        XCTAssertEqual(draft.chosen, [])
        XCTAssertEqual(draft.errorMessage, "That time is already in the plan.")
        type("2027-01-02T14:10", "Paradiso", in: draft)
        XCTAssertEqual(draft.chosen.count, 1)
        XCTAssertNil(draft.errorMessage)
    }

    func testAFailureKeepsTheChoices() async {
        let plans = await launch()
        let draft = addition(plans)
        type("2099-01-08T19:30", in: draft)
        server.isOffline = true
        await draft.ask()
        XCTAssertNil(draft.plan)
        XCTAssertEqual(draft.errorMessage, "We couldn’t add the times. Your choices are still here, so try again.")
        XCTAssertTrue(addition(plans) === draft)
        XCTAssertEqual(draft.chosen.count, 1)

        server.isOffline = false
        for code in ["plan_not_found", "plan_over", "too_many_times"] {
            server.refusal = code
            await draft.ask()
            XCTAssertNotNil(draft.errorMessage, code)
            XCTAssertEqual(draft.chosen.count, 1, code)
        }
        server.refusal = nil
        await draft.ask()
        XCTAssertNotNil(draft.plan)
    }

    func testALostReplyAddsNothingTwice() async {
        let plans = await launch()
        let draft = addition(plans)
        type("2099-01-08T19:30", in: draft)
        server.losesReply = true
        await draft.ask()
        XCTAssertNotNil(draft.plan)
        XCTAssertEqual(server.added.count, 1)
        XCTAssertEqual(plans.plan("p")?.times.count, 3)
    }
}
