import SwiftUI
import XCTest
@testable import Moviecal

/// Starting a movie plan. An extension, so the lane without a simulator skips
/// these with the other snapshots.
extension AppShellSnapshotTests {
    private typealias Make = ShowtimesFixtures

    private static let planCircle = FriendCircle(
        name: "Friday Crew", isInCharge: true,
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
            movie: Movie(id: 1, tmdbId: 603, title: "The Matrix", releaseDate: releaseDate, posterPath: nil, overview: nil),
            people: ["Sam", "Priya", "Leo", "Nina"].map { MovieFriend(id: $0, name: $0) }, wanting: ["Sam", "Priya"],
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
        let usedUp = Data(#"{"radiusMiles":30,"sources":[{"source":"a","name":"A","credit":null,"status":"limit-reached","theaters":[]}]}"#.utf8)
        assertSnapshot(of: await picker(usedUp), named: "Plan-LimitReached")
        assertSnapshot(of: await picker(usedUp, releaseDate: "2027-03-19"), named: "Plan-NotOutYet")
    }

    func testPlanTypeTimeSnapshots() {
        // Far off, so that the date is never past.
        let form = NavigationStack { TypeTimeView(date: TheaterClock.read("2050-01-08T19:00")!) { _, _ in } }
        assertSnapshot(of: form, named: "Plan-TypeTime")
        assertSnapshot(of: form.dynamicTypeSize(.accessibility5), named: "Plan-TypeTime-LargeText")
    }

    func testPlansSnapshots() {
        let people = zip(["Adam", "Sam", "Priya", "Leo", "Nina"], [.none, .times, .times, .none, .notThisTime] as [MoviePlan.Person.Answer])
            .map { MoviePlan.Person(id: $0, name: $0, isYou: $0 == "Adam", answer: $1) }
        let plan = MoviePlan(id: "p", movie: Make.movie, people: people, times: [
            .init(id: "1", theaterName: "AMC Riverside", startsAt: "2027-01-01T19:00", format: "IMAX", markedBy: ["Sam", "Priya"]),
            .init(id: "2", theaterName: "Malco Downtown", startsAt: "2027-01-01T19:45", format: nil, markedBy: []),
            .init(id: "3", theaterName: "Malco Downtown", startsAt: "2027-01-02T14:10", format: nil, markedBy: ["Priya"]),
        ], credits: [Make.credit])
        let tab = NavigationStack {
            FriendsContentView(state: .inCircle(Self.planCircle), shared: [], plans: [plan], today: "2026-12-26")
                .mainTabTitle("Friends")
        }
        assertSnapshot(of: tab, named: "Friends-Plans")
        assertSnapshot(of: tab.dynamicTypeSize(.accessibility5), named: "Friends-Plans-LargeText", size: CGSize(width: 390, height: 1500))
        assertSnapshot(of: PlanContentView(plan: plan, circle: Self.planCircle), named: "Plan-Answers")
    }
}
