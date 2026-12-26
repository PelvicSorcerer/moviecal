import SwiftUI
import XCTest
@testable import Moviecal

/// The members sheet, with made-up people. An extension, so the lane without
/// a simulator skips these.
extension AppShellSnapshotTests {
    private var sampleMembers: [WatchlistMember] {
        [
            WatchlistMember(id: "owner:u1", role: .owner, email: "owner@example.com", acceptedAt: nil),
            WatchlistMember(id: "m1", role: .editor, email: "pat@example.com", acceptedAt: "2026-12-03T17:00:00Z"),
            WatchlistMember(
                id: "m2", role: .editor, email: "someone.with.a.rather.long.address@example.com",
                acceptedAt: "2026-11-20T17:00:00Z"
            ),
        ]
    }

    private func members(
        _ state: ListMembersViewModel.LoadState,
        removingId: String? = nil, notice: String? = nil, errorMessage: String? = nil
    ) -> some View {
        NavigationStack {
            ListMembersContentView(
                state: state,
                listName: "Movie Night",
                removingId: removingId,
                notice: notice,
                errorMessage: errorMessage,
                timeZone: TimeZone(identifier: "UTC")!,
                onRetry: {},
                onRemove: { _ in }
            )
            .navigationTitle("Members")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testListMembersSnapshots() {
        let everyone = ListMembersViewModel.LoadState.loaded(sampleMembers)
        assertSnapshot(of: members(everyone), named: "Members")
        assertSnapshot(of: members(everyone).dynamicTypeSize(.accessibility3), named: "Members-LargeText")
        assertSnapshot(
            of: members(
                .loaded([sampleMembers[0], sampleMembers[2]]),
                notice: "Removed pat@example.com from Movie Night."
            ),
            named: "Members-Removed"
        )
        assertSnapshot(
            of: members(everyone, errorMessage: "We couldn’t remove pat@example.com. Try again."),
            named: "Members-Error"
        )
        assertSnapshot(of: members(.unavailable), named: "Members-Unavailable")
    }
}
