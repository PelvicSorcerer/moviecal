import SwiftUI
import XCTest
@testable import Moviecal

/// The Friends tab and its screens. An extension, so the lane without a
/// simulator skips these with the other snapshots.
extension AppShellSnapshotTests {
    private static let names = ["Adam", "Sam", "Priya", "Leo", "Nina"]
    /// Tall enough for the largest text, so that anything cut off shows.
    private static let tall = CGSize(width: 390, height: 2400)

    private func circle(you: String) -> FriendCircle {
        FriendCircle(name: "Friday Crew", isInCharge: you == Self.names[0], members: Self.names.map {
            .init(id: $0, name: $0, isYou: $0 == you)
        })
    }

    private func tab(_ state: FriendsViewModel.State, notice: String? = nil) -> some View {
        NavigationStack {
            FriendsContentView(state: state, notice: notice)
                .mainTabTitle("Friends")
                .toolbar { AccountButton() }
        }
    }

    private func screen(you: String, hasLink: Bool = false) -> some View {
        NavigationStack {
            CircleContentView(
                circle: circle(you: you),
                // Midday, so that the date is the same in every time zone.
                invite: hasLink
                    ? CircleInvite(inviteUrl: URL(string: "https://example.test/")!, expiresAt: "2027-01-03T12:00:00.000Z")
                    : nil
            )
            .navigationTitle("Friday Crew")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testFriendsTabSnapshots() {
        assertSnapshot(of: tab(.noCircle), named: "Friends-NoCircle")
        assertSnapshot(of: tab(.noCircle, notice: "You’re no longer in Friday Crew."), named: "Friends-Removed")
        assertSnapshot(of: tab(.inCircle(circle(you: "Adam"))), named: "Friends-InCircle")
        assertSnapshot(
            of: tab(.inCircle(circle(you: "Adam"))).dynamicTypeSize(.accessibility5), named: "Friends-InCircle-LargeText"
        )
    }

    func testCircleSnapshots() {
        assertSnapshot(of: screen(you: "Adam", hasLink: true), named: "Circle-InCharge", size: CGSize(width: 390, height: 1080))
        assertSnapshot(of: screen(you: "Priya"), named: "Circle-Member")
        assertSnapshot(
            of: screen(you: "Adam", hasLink: true).dynamicTypeSize(.accessibility5),
            named: "Circle-InCharge-LargeText", size: Self.tall
        )
    }

    func testJoinAndStartCircleSnapshots() async {
        let server = FakeCircleServer()
        let viewModel = JoinCircleViewModel(friends: server.makeViewModel())
        defer { MockURLProtocol.requestHandler = nil }
        viewModel.text = FakeCircleServer.link
        await viewModel.check()
        let join = NavigationStack {
            JoinCircleContentView(viewModel: viewModel, onClose: {})
                .navigationTitle("Join a Circle")
                .navigationBarTitleDisplayMode(.inline)
        }
        assertSnapshot(of: join, named: "Circle-Join", size: CGSize(width: 390, height: 1000))
        assertSnapshot(of: join.dynamicTypeSize(.accessibility5), named: "Circle-Join-LargeText", size: Self.tall)
        assertSnapshot(
            of: StartCircleView(onStart: { _, _ in nil }), named: "Circle-Start", size: CGSize(width: 390, height: 1000)
        )
    }
}
