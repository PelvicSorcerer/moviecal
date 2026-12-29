import XCTest
@testable import Moviecal

/// Plans of someone in two circles: Ana with Sam, and Mum with Jo and Sam. What
/// happens in one circle leaves the other as it was.
@MainActor
final class PlansInSeveralCirclesTests: XCTestCase {
    private let suite = "PlansInSeveralCirclesTests"
    private var defaults: UserDefaults!
    private var circles: FakeCircleServer!
    private var server: FakePlanServer!
    private var friends: FriendsViewModel!
    private var plans: MoviePlans { friends.plans }

    private let movie = Movie(id: 1, tmdbId: 603, title: "The Matrix", releaseDate: nil, posterPath: nil, overview: nil)
    private let crew = MovieCircle(id: "c1", name: "Friday Crew", friends: [.init(id: "id-Sam", name: "Sam")])
    private let family = MovieCircle(id: "c2", name: "Family", friends: [.init(id: "c2-Jo", name: "Jo")])

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        circles = FakeCircleServer()
        circles.circles = [
            .init(id: "c1", name: "Friday Crew", you: "Ana", members: ["Ana", "Sam"]),
            .init(id: "c2", name: "Family", you: "Mum", members: ["Mum", "Jo", "Sam"]),
        ]
        server = FakePlanServer()
        server.you = "id-Ana"
        friends = circles.makeViewModel(defaults: defaults)
        intercept()
        await friends.load()
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    /// Runs `meanwhile` once, when the answer to this request is on its way.
    private func intercept(_ wanted: String? = nil, _ meanwhile: @escaping @MainActor () -> Void = {}) {
        var isWaiting = true
        MockURLProtocol.requestHandler = { [circles, server] request in
            let path = request.url!.path
            let answer = path.contains("/friends/plans") || path.hasSuffix("/showtimes")
                ? try server!.handle(request) : try circles!.handle(request)
            if isWaiting, let wanted, "\(request.httpMethod!) \(path)".hasSuffix(wanted) {
                isWaiting = false
                DispatchQueue.main.sync { MainActor.assumeIsolated(meanwhile) }
            }
            return answer
        }
    }

    private func draft(_ circle: MovieCircle, at theater: String? = nil) -> PlanDraft {
        let draft = friends.draft(for: movie, with: circle)
        if let theater { draft.add(theater: theater, at: TheaterClock.read("2099-01-08T19:30")!) }
        return draft
    }

    /// Starts a plan in each circle.
    private func startBoth() async throws -> (crew: MoviePlan.ID, family: MoviePlan.ID) {
        for circle in [crew, family] { await draft(circle, at: "Paradiso").ask() }
        return (
            try XCTUnwrap(plans.plan(for: movie, in: "c1")).id, try XCTUnwrap(plans.plan(for: movie, in: "c2")).id
        )
    }

    /// Whose plans the phone has marks for.
    private var marked: [String] { (defaults.dictionary(forKey: "friends-plans-seen") ?? [:]).keys.sorted() }

    // MARK: - Starting

    func testADraftKeepsToItsCircle() async throws {
        let (first, second) = (draft(crew, at: "Paradiso"), draft(family))
        XCTAssertNotEqual(first.id, second.id)
        XCTAssertEqual(first.people.map(\.id), ["id-Sam"])
        XCTAssertEqual(second.people.map(\.id), ["c2-Jo", "c2-Sam"])
        XCTAssertEqual(second.askedPeople.map(\.id), ["c2-Jo"])
        XCTAssertEqual(second.chosen, [])

        // Opening them again mixes nothing up either.
        XCTAssertTrue(draft(crew) === first)
        XCTAssertTrue(draft(family) === second)
        XCTAssertEqual(first.people.map(\.id), ["id-Sam"])
        XCTAssertEqual(first.chosen.count, 1)

        await first.ask()
        XCTAssertEqual(plans.plan(for: movie, in: "c1")?.id, first.id)
        XCTAssertNil(plans.plan(for: movie, in: "c2"), "One can still be started there")
        XCTAssertTrue(draft(family, at: "Malco") === second)
        await second.ask()
        XCTAssertEqual(plans.plan(for: movie, in: "c2")?.id, second.id)
        XCTAssertEqual(server.starts.map { $0["memberIds"] as? [String] }, [["id-Sam"], ["c2-Jo"]])
        await plans.load()
        XCTAssertEqual(plans.plans?.count, 2)
    }

    func testALostReplyMakesNoSecondPlan() async {
        let other = draft(crew, at: "Paradiso")
        let lost = draft(family, at: "Malco")
        server.losesReply = true
        intercept("POST /api/v1/friends/plans")
        await lost.ask()
        XCTAssertEqual(server.plans.count, 1)
        XCTAssertEqual(plans.plan(for: movie, in: "c2")?.id, lost.id)
        XCTAssertNil(plans.plan(for: movie, in: "c1"))
        XCTAssertTrue(draft(crew) === other)
        XCTAssertEqual(other.chosen.count, 1)
    }

    func testAskingInACircleThePersonIsNoLongerIn() async {
        let draft = draft(family, at: "Malco")
        circles.circles.removeLast()
        server.refusals = [(404, "member_not_found")]
        await draft.ask()
        XCTAssertNil(draft.plan)
        XCTAssertEqual(draft.people, [], "Nobody from the other circle")
        XCTAssertEqual(draft.errorMessage, "There’s nobody left to ask in this circle.")
        XCTAssertFalse(draft.canAsk)
    }

    // MARK: - Running

    func testAnsweringPickingChangingAndCancellingInEither() async throws {
        let ids = try await startBoth()
        for (id, other) in [(ids.family, ids.crew), (ids.crew, ids.family)] {
            let before = plans.plan(other)
            await plans.answer(id, PlanAnswer(timeIds: ["t0"]))
            XCTAssertEqual(plans.plan(id)?.yourAnswer.timeIds, ["t0"])
            let picked = await plans.pick("t0", in: id)
            XCTAssertTrue(picked)
            XCTAssertEqual(plans.plan(id)?.pickedTimeId, "t0")
            XCTAssertEqual(plans.plan(other), before)
        }
        let isGone = await plans.cancel(ids.family)
        XCTAssertTrue(isGone)
        XCTAssertEqual(plans.plans?.map(\.id), [ids.crew])
    }

    func testNewsIsKeptForEachCircle() async throws {
        let ids = try await startBoth()
        XCTAssertFalse(plans.hasNews, "The person started both")
        XCTAssertEqual(marked, ["c2-Mum", "id-Ana"])
        await plans.load()
        XCTAssertFalse(plans.hasNews)

        plans.forget()
        XCTAssertTrue(plans.hasNews)
        plans.looked(at: ids.crew)
        XCTAssertTrue(plans.hasNews)
        plans.looked(at: ids.family)
        XCTAssertFalse(plans.hasNews)
    }

    // MARK: - Joining and leaving

    func testLeavingOneKeepsThePlansAndDraftsOfTheOther() async throws {
        let ids = try await startBoth()
        let (kept, dropped) = (draft(crew, at: "Malco"), draft(family, at: "Malco"))
        let added = plans.draft(addingTo: try XCTUnwrap(plans.plan(ids.crew)))
        await friends.leave("c2")

        XCTAssertEqual(plans.plans?.map(\.id), [ids.crew])
        XCTAssertEqual(marked, ["id-Ana"])
        XCTAssertTrue(draft(crew) === kept)
        XCTAssertEqual(kept.chosen.count, 1)
        XCTAssertTrue(plans.draft(addingTo: try XCTUnwrap(plans.plan(ids.crew))) === added)
        XCTAssertFalse(draft(family) === dropped)
    }

    func testLeavingTheFirstKeepsTheSecond() async throws {
        let ids = try await startBoth()
        let kept = draft(family, at: "Malco")
        await friends.leave("c1")
        XCTAssertEqual(plans.plans?.map(\.id), [ids.family])
        XCTAssertEqual(marked, ["c2-Mum"])
        XCTAssertFalse(plans.hasNews)
        XCTAssertTrue(draft(family) === kept)
    }

    func testLeavingWhileAnAnswerIsSent() async throws {
        let ids = try await startBoth()
        intercept("/answer") { [plans] in plans.circlesChanged(to: ["c1": "id-Ana"]) }
        await plans.answer(ids.crew, PlanAnswer(timeIds: ["t0"]))
        XCTAssertEqual(plans.plans?.map(\.id), [ids.crew])
        XCTAssertEqual(plans.plan(ids.crew)?.yourAnswer.timeIds, ["t0"])
        XCTAssertTrue(plans.activity.isEmpty)
    }

    func testAnAnswerThatWasForTheCircleTheyLeftIsIgnored() async throws {
        let ids = try await startBoth()
        intercept("/answer") { [plans] in plans.circlesChanged(to: ["c1": "id-Ana"]) }
        await plans.answer(ids.family, PlanAnswer(timeIds: ["t0"]))
        XCTAssertEqual(plans.plans?.map(\.id), [ids.crew])
        XCTAssertTrue(plans.activity.isEmpty)
        XCTAssertTrue(plans.problems.isEmpty)
    }

    func testAskingWhileLeavingBringsNothingBack() async {
        let draft = draft(family, at: "Malco")
        intercept("POST /api/v1/friends/plans") { [plans] in plans.circlesChanged(to: ["c1": "id-Ana"]) }
        await draft.ask()
        XCTAssertEqual(plans.plans, [])
    }

    func testALoadFromBeforeLeavingBringsNothingBack() async throws {
        let ids = try await startBoth()
        intercept("GET /api/v1/friends/plans") { [plans] in plans.circlesChanged(to: ["c1": "id-Ana"]) }
        await plans.load()
        XCTAssertEqual(plans.plans?.map(\.id), [ids.crew])
        intercept("GET /api/v1/friends/plans/\(ids.crew)") { [plans] in plans.circlesChanged(to: ["c2": "c2-Mum"]) }
        let isRead = await plans.read(ids.crew)
        XCTAssertTrue(isRead, "The plan is gone, so there is nothing to try again")
        XCTAssertNil(plans.plan(ids.crew))
    }

    func testJoiningOneAgainStartsAfresh() async throws {
        _ = try await startBoth()
        let (kept, old) = (draft(crew), draft(family, at: "Malco"))
        plans.circlesChanged(to: ["c1": "id-Ana", "c2": "c2-Again"])
        XCTAssertEqual(marked, ["id-Ana"])
        XCTAssertEqual(plans.plans?.map(\.circle.id), ["c1"])
        XCTAssertFalse(draft(family) === old)
        XCTAssertTrue(draft(crew) === kept)
        await plans.firstLoad?.value
    }

    func testANewCircleBringsItsPlans() async throws {
        let ids = try await startBoth()
        await friends.leave("c2")
        XCTAssertEqual(plans.plans?.count, 1)
        circles.circles.append(.init(id: "c2", name: "Family", you: "Mum", members: ["Mum", "Jo"]))
        let requests = server.requests.count
        await friends.load()
        XCTAssertEqual(Set(plans.plans?.map(\.id) ?? []), [ids.crew, ids.family])
        XCTAssertEqual(server.requests.count, requests + 1, "Read once")
    }
}
