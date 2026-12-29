import SwiftUI
import XCTest
@testable import Moviecal

/// Starting a movie plan. An extension, so the lane without a simulator skips
/// these with the other snapshots.
extension AppShellSnapshotTests {
    private typealias Make = ShowtimesFixtures

    private static let planCircle = FriendCircle(
        id: "c1", name: "Friday Crew", isInCharge: true,
        members: ["Adam", "Sam", "Priya", "Leo", "Nina"].map { .init(id: $0, name: $0, isYou: $0 == "Adam") }
    )

    /// The picker after its first day has loaded, with a time chosen on two days.
    private func picker(
        _ showtimes: Data, releaseDate: String = "2026-12-18", choosing: Bool = false
    ) async -> some View {
        let suite = "PlanSnapshotTests"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        SavedZipCode(defaults: defaults).save("38017")
        let server = FakePlanServer()
        server.showtimes = showtimes
        server.start()
        defer { MockURLProtocol.requestHandler = nil }
        let draft = PlanDraft(
            movie: Movie(id: 1, tmdbId: 603, title: "The Matrix", releaseDate: releaseDate, posterPath: nil, overview: nil,
                         showtimesDates: Make.dates(releaseDate)),
            circleId: "c1", people: ["Sam", "Priya", "Leo", "Nina"].map { MovieFriend(id: $0, name: $0) },
            wanting: ["Sam", "Priya"],
            apiClient: FakeImportServer.makeClient(), savedZip: SavedZipCode(defaults: defaults), today: "2026-12-26",
            now: { TheaterClock.read("2026-12-26T12:00")! }
        )
        await draft.showtimes?.load()
        if choosing, case .loaded(let response) = draft.showtimes?.state, let theater = response.shownTheaters.first {
            draft.toggle(draft.time(for: theater.showings[0], at: theater))
            draft.add(theater: "Paradiso", at: TheaterClock.read("2026-12-27T19:30")!)
        }
        return NavigationStack {
            PlanTimesContentView(draft: draft, circle: Self.planCircle)
                .navigationTitle("Plan a Time")
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testPlanPickerSnapshots() async {
        let picker = await picker(Make.answerJSON, choosing: true)
        assertSnapshot(of: picker, named: "Plan-Picker", size: CGSize(width: 390, height: 1300))
        assertSnapshot(
            of: picker.dynamicTypeSize(.accessibility5), named: "Plan-Picker-LargeText",
            size: CGSize(width: 390, height: 2700)
        )
    }

    func testPlanWithoutShowtimesSnapshots() async {
        let usedUp = Data(#"{"radiusMiles":30,"sources":[{"source":"a","name":"A","credit":null,"status":"limit-reached","resetsAt":"2027-01-04T00:00:00.000Z","theaters":[]}]}"#.utf8)
        await Make.inCentralTime {
            assertSnapshot(of: await picker(usedUp), named: "Plan-LimitReached")
        }
        assertSnapshot(of: await picker(usedUp, releaseDate: "2027-03-19"), named: "Plan-NotOutYet")
    }

    func testAddingTimesSnapshot() {
        let draft = PlanDraft(
            movie: Movie(id: 1, tmdbId: 603, title: "The Matrix", releaseDate: "2027-03-19", posterPath: nil, overview: nil,
                         showtimesDates: Make.dates("2027-03-19")),
            circleId: "c1", people: [], wanting: [], addingTo: Self.plan, apiClient: FakeImportServer.makeClient(),
            today: "2026-12-26", now: { TheaterClock.read("2026-12-26T12:00")! }
        )
        draft.add(theater: "Paradiso", at: TheaterClock.read("2027-03-20T19:30")!)
        let adding = NavigationStack { PlanTimesView(draft: draft, friends: FriendsViewModel(apiClient: FakeImportServer.makeClient())) }
        assertSnapshot(of: adding, named: "Plan-AddTimes")
    }

    func testPlanTypeTimeSnapshots() {
        // Far off, so that the date is never past.
        let form = NavigationStack { TypeTimeView(date: TheaterClock.read("2050-01-08T19:00")!) { _, _ in } }
        assertSnapshot(of: form, named: "Plan-TypeTime")
        assertSnapshot(of: form.dynamicTypeSize(.accessibility5), named: "Plan-TypeTime-LargeText")
    }

    private static let plan = MoviePlan(
        id: "p", circle: .init(id: "c1", name: "Friday Crew"), movie: Make.movie,
        people: zip(
            ["Adam", "Sam", "Priya", "Leo", "Nina"],
            [.none, .times, .times, .none, .notThisTime] as [MoviePlan.Person.Answer]
        ).map { MoviePlan.Person(id: $0, name: $0, isYou: $0 == "Adam", answer: $1) },
        times: [
            .init(id: "1", theaterName: "AMC Riverside", startsAt: "2027-01-01T19:00", format: "IMAX", markedBy: ["Sam", "Priya"],
                  bookingUrl: "https://tickets.example.test/1"),
            .init(id: "2", theaterName: "Malco Downtown", startsAt: "2027-01-01T19:45", format: nil, markedBy: []),
            .init(id: "3", theaterName: "Malco Downtown", startsAt: "2027-01-02T14:10", format: nil, markedBy: ["Priya"]),
        ],
        credits: [Make.credit], canManage: true
    )

    /// Picked, with those who marked it going.
    private static func picked(_ answer: PlanAnswer) -> MoviePlan {
        var plan = plan.answered(answer)
        plan.pickedTimeId = "1"
        for index in plan.people.indices {
            plan.people[index].going = plan.times[0].markedBy.contains(plan.people[index].id)
        }
        return plan
    }

    private func screen(_ plan: MoviePlan, problem: String? = nil, hasCalendar: Bool = false) -> some View {
        PlanContentView(plan: plan, circle: Self.planCircle, problem: problem, hasCalendar: hasCalendar)
    }

    func testPlansSnapshots() {
        let tab = NavigationStack {
            FriendsContentView(
                state: .inCircles([Self.planCircle]), shared: [], plans: [Self.plan], planNews: { _ in .new }, today: "2026-12-26"
            )
                .mainTabTitle("Friends")
        }
        assertSnapshot(of: tab, named: "Friends-Plans")
        assertSnapshot(of: tab.dynamicTypeSize(.accessibility5), named: "Friends-Plans-LargeText", size: CGSize(width: 390, height: 1500))
    }

    /// For someone in two circles, every plan says which one it is with.
    func testPlansInTwoCirclesSnapshots() {
        let family = FriendCircle(id: "c2", name: "Family", isInCharge: false, members: [
            .init(id: "Jo", name: "Jo", isYou: false), .init(id: "Me", name: "Adam", isYou: true),
        ])
        var going = Self.picked(PlanAnswer(timeIds: ["1"]))
        going = MoviePlan(
            id: "p2", circle: .init(id: "c2", name: "Family"), movie: going.movie, people: going.people, times: going.times,
            credits: [], canManage: true, pickedTimeId: "1"
        )
        let tab = NavigationStack {
            FriendsContentView(
                state: .inCircles([Self.planCircle, family]), shared: [], plans: [Self.plan, going],
                planNews: { $0.id == "p" ? .new : nil }, today: "2026-12-26"
            )
                .mainTabTitle("Friends")
        }
        assertSnapshot(of: tab, named: "Friends-Plans-TwoCircles")
        assertSnapshot(
            of: tab.dynamicTypeSize(.accessibility5), named: "Friends-Plans-TwoCircles-LargeText",
            size: CGSize(width: 390, height: 2500)
        )
        let named = PlanContentView(plan: Self.plan, circle: Self.planCircle, namesCircle: true)
        assertSnapshot(of: named, named: "Plan-Answers-NamesCircle")
    }

    func testPlanAnsweringSnapshots() {
        let marked = screen(Self.plan.answered(PlanAnswer(timeIds: ["1"])))
        assertSnapshot(of: marked, named: "Plan-Answers")
        assertSnapshot(of: marked.dynamicTypeSize(.accessibility5), named: "Plan-Answers-LargeText", size: CGSize(width: 390, height: 2700))
        var asked = Self.plan.answered(PlanAnswer(notThisTime: true))
        asked.canManage = false
        assertSnapshot(of: screen(asked, problem: "We couldn’t save that. Try again."), named: "Plan-NotThisTime")
    }

    func testPlanPickingSnapshots() {
        let picking = PickTimeContentView(
            plan: Self.plan, circle: Self.planCircle, chosen: .constant("1"), onPick: {}
        )
        assertSnapshot(of: picking, named: "Plan-Pick")
        assertSnapshot(of: picking.dynamicTypeSize(.accessibility5), named: "Plan-Pick-LargeText", size: CGSize(width: 390, height: 2300))
    }

    func testPlanPickedSnapshots() {
        let going = screen(Self.picked(PlanAnswer(timeIds: ["1"])))
        assertSnapshot(of: going, named: "Plan-Going")
        assertSnapshot(of: going.dynamicTypeSize(.accessibility5), named: "Plan-Going-LargeText", size: CGSize(width: 390, height: 2300))
        assertSnapshot(of: screen(Self.picked(PlanAnswer(timeIds: ["1"])), hasCalendar: true), named: "Plan-Going-Calendar")
        assertSnapshot(of: screen(Self.picked(PlanAnswer(notThisTime: true))), named: "Plan-NotGoing")
    }

    func testPlanGoneSnapshot() async {
        let friends = FriendsViewModel(apiClient: FakeImportServer.makeClient())
        FakePlanServer().start()
        defer { MockURLProtocol.requestHandler = nil }
        friends.plans.circlesChanged(to: ["c1": "Ana"])
        await friends.plans.firstLoad?.value
        assertSnapshot(of: NavigationStack { PlanScreen(id: "p", friends: friends) }, named: "Plan-Gone")
    }
}
