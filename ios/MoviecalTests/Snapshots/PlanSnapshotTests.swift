import SwiftUI
import XCTest
@testable import Moviecal

/// Movie plans. An extension, so the lane without a simulator skips
/// these with the other snapshots.
extension AppShellSnapshotTests {
    private typealias Make = ShowtimesFixtures

    private static let planCircle = FriendCircle(
        name: "Friday Crew", isInCharge: true,
        members: ["Adam", "Sam", "Priya", "Leo", "Nina"].map { .init(id: $0, name: $0, isYou: $0 == "Adam") }
    )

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
