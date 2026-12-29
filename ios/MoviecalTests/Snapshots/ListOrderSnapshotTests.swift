import SwiftUI
import XCTest
@testable import Moviecal

/// A list in its own order, and while it is being arranged. An extension, so the
/// lane without a simulator skips these with the other snapshots.
extension AppShellSnapshotTests {
    private func orderedList(
        _ kind: WatchlistSummary.Kind = .personal, placed: Int = 3, canChange: Bool = true,
        filter: WatchlistFilter = .all, isArranging: Bool = false, sort: WatchlistSort = .custom,
        ownPlaced: Int = 0
    ) -> some View {
        let movies = [
            ("Paper Lanterns", "2027-02-05"), ("Autumn Road", "2026-10-02"), ("The Night Train", "2026-12-18"),
            ("Harbor Lights", "2027-01-22"), ("Winter Lights", "2026-12-25"),
        ]
        let items = movies.enumerated().map { index, movie in
            WatchlistItem(
                id: "i\(index)", addedAt: "2026-12-0\(index + 1)T05:00:00.000Z",
                movie: Movie(
                    id: index, tmdbId: index, title: movie.0, releaseDate: movie.1, posterPath: nil, overview: nil
                ),
                listPlace: index < placed ? ListPlace(position: index) : nil,
                // The other way round, so that the orders look different.
                ownPlace: index < ownPlaced ? ListPlace(position: -index) : nil,
                everyonesPlace: index < 4 ? 4 - index : nil
            )
        }
        let list = WatchlistSummary(
            id: "l", kind: kind, name: "Movie Night", ownerUserId: "u", role: .owner, canEdit: canChange
        )
        return NavigationStack {
            WatchlistDetailContentView(
                state: .loaded(WatchlistDetail(
                    watchlist: list, items: items, canChangeOrder: canChange, canChangeOwnOrder: kind == .shared,
                    everyonesOrder: EveryonesOrder(orderCount: 2, peopleCount: 3)
                )),
                onRetry: {},
                arrangement: WatchlistArrangement(sort: sort, filter: filter),
                isArranging: isArranging,
                today: "2026-12-28"
            )
            .navigationTitle(kind == .shared ? "Movie Night" : "My Watchlist")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testListOrderSnapshots() {
        assertSnapshot(of: orderedList(), named: "Order-Custom")
        assertSnapshot(of: orderedList(.shared, canChange: false), named: "Order-Shared-ReadOnly")
        assertSnapshot(of: orderedList(filter: .upcoming), named: "Order-Filtered")
        assertSnapshot(
            of: orderedList(.shared).dynamicTypeSize(.accessibility5), named: "Order-Custom-LargeText",
            size: CGSize(width: 390, height: 2400)
        )
    }

    func testArrangingSnapshots() {
        assertSnapshot(of: orderedList(isArranging: true), named: "Order-Arranging")
        assertSnapshot(of: orderedList(isArranging: true).preferredColorScheme(.dark), named: "Order-Arranging-Dark")
        assertSnapshot(of: orderedList(placed: 0, isArranging: true), named: "Order-Arranging-NothingPlaced")
        assertSnapshot(
            of: orderedList(placed: 0, isArranging: true).dynamicTypeSize(.accessibility5),
            named: "Order-Arranging-LargeText", size: CGSize(width: 390, height: 2400)
        )
    }

    func testMyOrderAndEveryonesOrderSnapshots() {
        assertSnapshot(of: orderedList(.shared, ownPlaced: 2), named: "Order-Shared-WithMine")
        assertSnapshot(of: orderedList(.shared, sort: .own, ownPlaced: 2), named: "Order-Mine")
        assertSnapshot(of: orderedList(.shared, isArranging: true, sort: .own, ownPlaced: 2), named: "Order-Mine-Arranging")
        assertSnapshot(of: orderedList(.shared, sort: .everyones), named: "Order-Everyones")
        assertSnapshot(
            of: orderedList(.shared, sort: .own, ownPlaced: 2).dynamicTypeSize(.accessibility5),
            named: "Order-Mine-LargeText", size: CGSize(width: 390, height: 2400)
        )
    }

    func testWhoIsThisOrderForSnapshots() {
        assertSnapshot(of: OrderAudienceView { _ in }, named: "Order-Question", size: CGSize(width: 390, height: 422))
        assertSnapshot(
            of: OrderAudienceView { _ in }.dynamicTypeSize(.accessibility5),
            named: "Order-Question-LargeText", size: CGSize(width: 390, height: 1100)
        )
    }
}
