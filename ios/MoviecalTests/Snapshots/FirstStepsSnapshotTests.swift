import SwiftUI
import XCTest
@testable import Moviecal

/// The welcome and the calendar tip on the Watchlists page.
/// An extension, because `lane-ios-core` skips the screenshot tests by class name.
extension AppShellSnapshotTests {
    private var mine: WatchlistSummary {
        WatchlistSummary(id: "p", kind: .personal, name: "Personal", ownerUserId: "u", role: .owner, canEdit: true)
    }

    private var joined: WatchlistSummary {
        WatchlistSummary(
            id: "s", kind: .shared, name: "Family Movie Night", ownerUserId: "o", role: .editor, canEdit: true
        )
    }

    private var empty: WatchlistOverview {
        WatchlistOverview(movieCount: 0, toWatchCount: 0, upcomingReleases: [])
    }

    private func upcoming(_ count: Int) -> WatchlistOverview {
        WatchlistOverview(
            movieCount: count,
            toWatchCount: count,
            upcomingReleases: [.init(releaseDate: "2027-03-19", title: "Sonic the Hedgehog 4")]
        )
    }

    private func page(
        _ step: FirstSteps.Step, _ lists: [WatchlistSummary], _ overviews: [String: WatchlistOverview]
    ) -> some View {
        NavigationStack {
            WatchlistsContentView(
                state: .loaded(lists), overviews: overviews, today: "2026-12-26", firstStep: step, onRetry: {}
            )
            .mainTabTitle("Watchlists")
            .toolbar {
                AddListMenu(onCreate: {}, onImport: {}, onJoin: {})
                AccountButton()
            }
        }
    }

    func testWelcomeSnapshots() {
        let welcome = page(.welcome, [mine], ["p": empty])
        assertSnapshot(of: welcome, named: "Welcome")
        assertSnapshot(of: welcome.preferredColorScheme(.dark), named: "Welcome-Dark")
        assertSnapshot(
            of: welcome.dynamicTypeSize(.accessibility3), named: "Welcome-LargeText",
            size: CGSize(width: 390, height: 1500)
        )
    }

    func testCalendarTipSnapshots() {
        let first = page(.calendarTip, [mine], ["p": upcoming(1)])
        assertSnapshot(of: first, named: "CalendarTip")
        assertSnapshot(of: first.preferredColorScheme(.dark), named: "CalendarTip-Dark")
        assertSnapshot(
            of: first.dynamicTypeSize(.accessibility3), named: "CalendarTip-LargeText",
            size: CGSize(width: 390, height: 1200)
        )
        assertSnapshot(
            of: page(.calendarTip, [mine, joined], ["p": empty, "s": upcoming(6)]), named: "CalendarTip-Joined"
        )
    }
}
