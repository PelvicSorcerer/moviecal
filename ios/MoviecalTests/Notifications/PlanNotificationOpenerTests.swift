import XCTest
@testable import Moviecal

/// Where a tapped notification leads, and what one that arrives does. The
/// person is Ana, whose circle has at most one plan.
@MainActor
final class PlanNotificationOpenerTests: XCTestCase {
    private nonisolated static let planId = "11111111-1111-4111-8111-aaaaaaaaaaaa"
    private let suite = "PlanNotificationOpenerTests"
    private var defaults: UserDefaults!
    private var server: FakeCircleServer!
    private var friends: FriendsViewModel!
    private var votes: TonightsVotes!
    private var navigator: AppNavigator!
    /// Who the phone last got notifications for.
    private var recipient: UUID?
    private var opener: PlanNotificationOpener!
    /// A form is open, with something typed in it.
    private var isCovered = false

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        server = FakeCircleServer(members: ["Ana", "Sam"])
        friends = server.makeViewModel(defaults: defaults)
        navigator = AppNavigator()
        votes = TonightsVotes(apiClient: FakeImportServer.makeClient())
        opener = PlanNotificationOpener(
            friends: friends, votes: votes, navigator: navigator, recipient: { [unowned self] in recipient },
            isCovered: { [unowned self] in isCovered }
        )
        serve(title: "Heat")
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    private var circle = #"{ "id": "c1", "name": "Friday Crew" }"#
    private var you = "id-Ana"

    /// What the server has: a plan for this movie, or none.
    private func serve(title: String?) {
        let plan = title.map {
            """
            { "id": "\(Self.planId)", "circle": \(circle), "canManage": false, "isOver": false, "credits": [],
              "times": [],
              "movie": { "id": 1, "tmdbId": 1, "title": "\($0)" },
              "people": [{ "id": "\(you)", "name": "Ana", "isYou": true, "answer": "none" }] }
            """
        }
        server.refusals["GET /plans"] = (200, #"{ "plans": [\#(plan ?? "")] }"#)
        server.refusals["GET /plans/\(Self.planId)"] = plan.map { (200, #"{ "plan": \#($0) }"#) }
            ?? (404, FakeCircleServer.refusal("plan_not_found"))
    }

    private func notice(_ kind: String = "picked", planId: Any? = planId) -> PlanNotice {
        var payload: [AnyHashable: Any] = ["aps": ["alert": ["title": "Sam", "body": "Heat"]], "kind": kind]
        payload["planId"] = planId
        return PlanNotice(payload)
    }

    /// The app, open for a while with Ana signed in.
    private func signIn() async {
        opener.accountChanged(to: UUID())
        await friends.load()
    }

    private func tap(_ notice: PlanNotice) async {
        opener.tapped(notice)
        await opener.lastRead?.value
    }

    private var shownTitle: String? { friends.plans.plan(Self.planId)?.movie.title }

    // MARK: - Reading a payload

    func testTakesOnlyAWellFormedPlanID() {
        XCTAssertEqual(notice().planId, Self.planId)
        XCTAssertEqual(notice(planId: Self.planId.uppercased()).planId, Self.planId)
        XCTAssertEqual(notice("something-new").planId, Self.planId)
        let malformed: [Any?] = [nil, "", "heat", "../me", "\(Self.planId)/cancel", " \(Self.planId)", 7, [Self.planId]]
        for id in malformed { XCTAssertNil(notice(planId: id).planId, "\(String(describing: id))") }
        XCTAssertNil(PlanNotice([:]).planId)
    }

    func testTakesOnlyWellFormedIDsOfAVote() {
        let (vote, list) = (UUID().uuidString, UUID().uuidString)
        func notice(_ payload: [AnyHashable: Any]) -> VoteNotice? { PlanNotice(payload).vote }
        for kind in ["vote-started", "vote-more", "vote-finished", "something-new"] {
            XCTAssertEqual(
                notice(["kind": kind, "voteId": vote, "watchlistId": list]),
                VoteNotice(voteId: vote.lowercased(), listId: list.lowercased())
            )
        }
        XCTAssertNil(notice(["voteId": vote]))
        XCTAssertNil(notice(["voteId": vote, "watchlistId": "../me"]))
        XCTAssertNil(notice(["voteId": 7, "watchlistId": list]))
        XCTAssertNil(notice(["voteId": vote, "watchlistId": list, "planId": Self.planId]), "About a plan")
        XCTAssertNil(self.notice().vote)
    }

    // MARK: - Votes

    private var voteNotice: PlanNotice {
        PlanNotice(["kind": "vote-started", "voteId": UUID().uuidString, "watchlistId": UUID().uuidString])
    }

    func testATapOnAVoteOpensItOnTheWatchlistsTab() async {
        await signIn()
        navigator.tab = .search
        opener.tapped(voteNotice)
        XCTAssertEqual(navigator.tab, .watchlist)
        XCTAssertEqual(navigator.watchlistPath.count, 1)
        XCTAssertEqual(navigator.friendsOpenings, 0)
    }

    func testATapOnAVoteThatStartsTheAppWaitsForTheAccount() {
        opener.tapped(voteNotice)
        XCTAssertEqual(navigator.watchlistPath.count, 0)
        opener.accountChanged(to: UUID())
        XCTAssertEqual(navigator.watchlistPath.count, 1)
    }

    func testATapOnAVoteWhileSignedOutOpensItOnlyForTheSamePerson() {
        let ana = UUID()
        for (last, isStarting, opens) in [(ana, true, true), (ana, false, true), (UUID(), true, false), (nil, false, false)] {
            opener = PlanNotificationOpener(
                friends: friends, votes: votes, navigator: navigator, recipient: { last }, isCovered: { false }
            )
            navigator.reset()
            if isStarting { opener.tapped(voteNotice) }
            opener.accountChanged(to: nil)
            if !isStarting { opener.tapped(voteNotice) }
            opener.accountChanged(to: ana)
            XCTAssertEqual(navigator.watchlistPath.count, opens ? 1 : 0)

            // It's gone after that, whoever comes next.
            navigator.reset()
            opener.accountChanged(to: nil)
            opener.accountChanged(to: ana)
            XCTAssertEqual(navigator.watchlistPath.count, 0)
        }
    }

    func testAVoteThatArrivesUpdatesItsScreenAndShowsOnlyElsewhere() async {
        await signIn()
        let server = FakeVoteServer()
        server.start()
        let list = WatchlistSummary(id: server.listId, kind: .shared, name: "s", ownerUserId: "u", role: .owner, canEdit: true)
        let arriving = PlanNotice(["voteId": UUID().uuidString, "watchlistId": server.listId])
        XCTAssertTrue(opener.arrived(arriving), "No screen has used it")
        await opener.lastRead?.value

        let tonight = votes.vote(on: list)!
        await tonight.load()
        XCTAssertEqual(tonight.step, .setUp)
        tonight.appeared()
        server.open()
        XCTAssertFalse(opener.arrived(arriving))
        await opener.lastRead?.value
        XCTAssertEqual(tonight.vote?.id, "v1", "Who’s watching? gave way to the vote")

        tonight.appeared()
        tonight.disappeared()
        XCTAssertFalse(opener.arrived(arriving))
        tonight.disappeared()
        XCTAssertTrue(opener.arrived(arriving))
        await opener.lastRead?.value

        // Passing this phone around is another vote.
        server.end()
        await tonight.load()
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: true)
        tonight.appeared()
        XCTAssertTrue(opener.arrived(arriving))
        await opener.lastRead?.value
        XCTAssertNotNil(tonight.onePhone)
        XCTAssertEqual(navigator.watchlistPath.count, 0)
    }

    // MARK: - Tapping

    func testATapShowsThePlanAsItIsNow() async {
        await signIn()
        serve(title: "Heat 2")
        opener.tapped(notice())
        XCTAssertEqual(navigator.tab, .friends)
        XCTAssertEqual(navigator.planToOpen, Self.planId)
        while friends.planRead == nil { await Task.yield() }
        XCTAssertEqual(friends.planRead, .reading(Self.planId))
        await opener.lastRead?.value
        XCTAssertEqual(shownTitle, "Heat 2")
        XCTAssertNil(friends.planRead)
    }

    func testATapOnACancelledPlanFindsNone() async {
        await signIn()
        XCTAssertEqual(shownTitle, "Heat")
        serve(title: nil)
        await tap(notice("cancelled"))
        XCTAssertEqual(navigator.planToOpen, Self.planId)
        XCTAssertNil(shownTitle)
        XCTAssertNotNil(friends.plans.plans)
        XCTAssertNil(friends.planRead, "The plan's page says that it isn't available")
    }

    func testATapFindsAPlanInACircleJoinedOnAnotherPhone() async {
        server.members = nil
        await signIn()
        server.members = ["Sam", "Ana"]
        await tap(notice("started"))
        XCTAssertEqual(shownTitle, "Heat")
    }

    /// A tap that starts the app, before any circle is known.
    func testATapFindsAPlanInTheSecondCircle() async {
        server.circles.append(.init(id: "c2", name: "Family", you: "Mum", members: ["Mum", "Jo"]))
        (circle, you) = (#"{ "id": "c2", "name": "Family" }"#, "c2-Mum")
        serve(title: "Heat")
        opener.tapped(notice("started"))
        opener.accountChanged(to: UUID())
        await opener.lastRead?.value
        XCTAssertEqual(navigator.planToOpen, Self.planId)
        XCTAssertEqual(friends.plans.plan(Self.planId)?.circle.name, "Family")
        XCTAssertNil(friends.planRead)
    }

    func testOneThatArrivesFromACircleJoinedOnAnotherPhoneShowsItsPlan() async {
        await signIn()
        server.circles.append(.init(id: "c2", name: "Family", you: "Mum", members: ["Mum", "Jo"]))
        (circle, you) = (#"{ "id": "c2", "name": "Family" }"#, "c2-Mum")
        serve(title: "Heat 2")
        XCTAssertTrue(opener.arrived(notice("started")))
        await opener.lastRead?.value
        XCTAssertEqual(shownTitle, "Heat 2")
        XCTAssertEqual(friends.circles.count, 2)
    }

    func testATapThatCannotReadThePlanSaysSoUnlessItIsKnown() async {
        await signIn()
        server.refusals["GET /plans/\(Self.planId)"] = (500, "{}")
        await tap(notice())
        XCTAssertEqual(friends.planRead, .failed(Self.planId))
        XCTAssertEqual(shownTitle, "Heat", "Still there to show")

        serve(title: "Heat 2")
        await friends.read(plan: Self.planId)
        XCTAssertNil(friends.planRead)
        XCTAssertEqual(shownTitle, "Heat 2")
    }

    func testAPlanAlreadyOnScreenStaysWhileItIsRead() async {
        await signIn()
        friends.plans.appeared(Self.planId)
        serve(title: "Heat 2")
        server.onRequest = { [friends] _ in
            DispatchQueue.main.async { XCTAssertNil(friends!.planRead) }
        }
        await tap(notice())
        XCTAssertEqual(shownTitle, "Heat 2")
    }

    func testATapWithoutAUsablePlanOpensTheFriendsTab() async {
        await signIn()
        await tap(notice(planId: "../me"))
        XCTAssertEqual(navigator.tab, .friends)
        XCTAssertNil(navigator.planToOpen)
        XCTAssertEqual(navigator.friendsOpenings, 1)
        XCTAssertFalse(server.requests.contains { $0.hasPrefix("GET /plans/") })
    }

    func testAPlanWaitsForAFormToClose() async {
        await signIn()
        isCovered = true
        opener.tapped(notice(planId: UUID().uuidString))
        opener.tapped(notice())
        XCTAssertEqual(navigator.invites, 2, "Forms with nothing in them close")
        XCTAssertEqual(navigator.friendsOpenings, 0, "Changing tabs would empty the form")
        isCovered = false
        await opener.opening?.value
        await opener.lastRead?.value
        XCTAssertEqual(navigator.friendsOpenings, 1, "Only the last one tapped")
        XCTAssertEqual(navigator.planToOpen, Self.planId)
    }

    func testAWaitingPlanDoesNotOpenForSomeoneElse() async {
        await signIn()
        isCovered = true
        opener.tapped(notice())
        opener.accountChanged(to: nil)
        opener.accountChanged(to: UUID())
        isCovered = false
        await opener.opening?.value
        XCTAssertEqual(navigator.friendsOpenings, 0)
    }

    // MARK: - Accounts

    func testATapThatStartsTheAppWaitsForTheAccount() async {
        opener.tapped(notice())
        XCTAssertNil(navigator.planToOpen)
        opener.accountChanged(to: UUID())
        await opener.lastRead?.value
        XCTAssertEqual(navigator.planToOpen, Self.planId)
        XCTAssertEqual(shownTitle, "Heat")

        // Such as when the session is renewed.
        opener.accountChanged(to: UUID())
        XCTAssertEqual(navigator.friendsOpenings, 1)
    }

    func testATapWhileSignedOutOpensNothingForWhoeverSignsIn() async {
        opener.tapped(notice())
        opener.accountChanged(to: nil)
        opener.tapped(notice())
        opener.accountChanged(to: UUID())
        XCTAssertEqual(navigator.friendsOpenings, 0)
        XCTAssertNil(opener.lastRead)
        XCTAssertTrue(server.requests.isEmpty)
    }

    func testSigningOutWhileThePlanIsReadLeavesNothing() async {
        await signIn()
        opener.tapped(notice())
        while friends.planRead == nil { await Task.yield() }
        opener.accountChanged(to: nil)
        friends.clear()
        await opener.lastRead?.value
        XCTAssertNil(friends.planRead)
        XCTAssertNil(friends.plans.plans)
    }

    // MARK: - Arriving while the app is open

    func testOneThatArrivesReloadsThePlansAndShowsUnlessItsPlanIsOnScreen() async {
        await signIn()
        serve(title: "Heat 2")
        XCTAssertTrue(opener.arrived(notice()))
        await opener.lastRead?.value
        XCTAssertEqual(shownTitle, "Heat 2")
        XCTAssertEqual(navigator.friendsOpenings, 0)

        friends.plans.appeared(Self.planId)
        serve(title: "Heat 3")
        XCTAssertFalse(opener.arrived(notice()))
        await opener.lastRead?.value
        XCTAssertEqual(shownTitle, "Heat 3")
        XCTAssertTrue(opener.arrived(notice(planId: UUID().uuidString)), "Another plan")
        XCTAssertTrue(opener.arrived(notice(planId: nil)))

        // A page that replaces it can appear first.
        friends.plans.appeared(Self.planId)
        friends.plans.disappeared(Self.planId)
        XCTAssertFalse(opener.arrived(notice()))
        friends.plans.disappeared(Self.planId)
        XCTAssertTrue(opener.arrived(notice()))
        await opener.lastRead?.value
    }

    func testNothingShowsWhileSignedOut() {
        XCTAssertFalse(opener.arrived(notice()))
        opener.accountChanged(to: nil)
        XCTAssertFalse(opener.arrived(notice()))
        XCTAssertNil(opener.lastRead)
    }
}
