import SwiftUI
import XCTest
@testable import Moviecal

/// The rows of a list and of Search, side by side with each thing they can show.
/// An extension, because `lane-ios-core` skips the screenshot tests by class name.
extension AppShellSnapshotTests {
    private var rowLists: [WatchlistSummary] {
        [
            WatchlistSummary(
                id: "p", kind: .personal, name: "My Watchlist", ownerUserId: "u", role: .owner, canEdit: true
            ),
            WatchlistSummary(
                id: "s", kind: .shared, name: "Family Movie Night", ownerUserId: "u", role: .owner, canEdit: true
            ),
        ]
    }

    private func listRows(_ show: WatchlistShow = .toWatch) -> some View {
        func item(_ id: Int, _ title: String, _ releaseDate: String, watchedAt: String? = nil) -> WatchlistItem {
            WatchlistItem(
                id: "\(id)",
                addedAt: "2026-12-0\(9 - id)T05:00:00.000Z",
                movie: Movie(
                    id: id, tmdbId: id, title: title, releaseDate: releaseDate, posterPath: nil,
                    overview: "Only on the movie's page.", showtimesDates: ShowtimesFixtures.dates(releaseDate)
                ),
                watchedAt: watchedAt
            )
        }
        let items = [
            item(1, "Dune: Part Three", "2026-12-18"),
            item(2, "Sonic the Hedgehog 4", "2027-03-19"),
            item(3, "Dr. Strangelove or: How I Learned to Stop Worrying and Love the Bomb", "1964-01-29"),
            item(4, "Arrival", "2016-11-11", watchedAt: "2026-12-20T05:00:00.000Z"),
        ]
        return NavigationStack {
            WatchlistDetailContentView(
                state: .loaded(WatchlistDetail(watchlist: rowLists[0], items: items)),
                onRetry: {},
                show: show,
                arrangement: WatchlistArrangement(sort: .addedNewest),
                today: "2026-12-26"
            )
            .navigationTitle("My Watchlist")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    /// Two movies playing in the US, the second not near the person's home.
    private var nearHomeRows: some View {
        func item(_ id: Int, _ title: String, _ near: NearHome.Status) -> WatchlistItem {
            WatchlistItem(
                id: "\(id)", addedAt: "2026-12-0\(9 - id)T05:00:00.000Z",
                movie: Movie(
                    id: id, tmdbId: id, title: title, releaseDate: "2026-12-18", posterPath: nil, overview: nil,
                    theaterStatus: .playing, nearHome: NearHome(status: near, checkedOn: "2026-12-24")
                )
            )
        }
        let items = [item(1, "Dune: Part Three", .yes), item(2, "Ray Gunn", .no)]
        return NavigationStack {
            WatchlistDetailContentView(
                state: .loaded(WatchlistDetail(watchlist: rowLists[0], items: items)), onRetry: {},
                arrangement: WatchlistArrangement(sort: .addedNewest), today: "2026-12-26"
            )
            .navigationTitle("My Watchlist")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var searchRows: some View {
        func result(_ id: Int, _ title: String, _ releaseDate: String) -> MovieSearchResult {
            MovieSearchResult(
                tmdbId: id, title: title, releaseDate: releaseDate, posterPath: nil,
                overview: "Only on the movie's page."
            )
        }
        return NavigationStack {
            SearchContentView(
                state: .loaded([
                    result(4, "Sonic the Hedgehog 4", "2027-03-19"),
                    result(3, "Sonic the Hedgehog 3", "2024-12-20"),
                    result(2, "Sonic the Hedgehog 2", "2022-04-08"),
                    result(1, "Sonic the Hedgehog", "2020-02-14"),
                    result(5, "Sonic Drone Home", "2022-11-15"),
                ]),
                listsState: .loaded(rowLists),
                savedMovies: [3: ["s": "a"], 2: ["p": "b", "s": "c"]],
                saving: [SearchViewModel.Placement(tmdbId: 1, listId: "p")],
                changeErrors: [5: "Couldn't add to Family Movie Night. Try again."],
                onRetry: {}
            )
            .navigationTitle("Search")
        }
    }

    func testListRowSnapshots() {
        assertSnapshot(of: listRows(), named: "Rows-List")
        assertSnapshot(of: listRows().preferredColorScheme(.dark), named: "Rows-List-Dark")
        assertSnapshot(of: listRows(.watched), named: "Rows-List-Watched")
        assertSnapshot(
            of: listRows().dynamicTypeSize(.accessibility3),
            named: "Rows-List-LargeText",
            size: CGSize(width: 390, height: 2000)
        )
    }

    func testListRowNotNearHomeSnapshot() {
        assertSnapshot(of: nearHomeRows, named: "Rows-List-NotNearHome")
    }

    func testSearchRowSnapshots() {
        assertSnapshot(of: searchRows, named: "Rows-Search")
        assertSnapshot(of: searchRows.preferredColorScheme(.dark), named: "Rows-Search-Dark")
        assertSnapshot(
            of: searchRows.dynamicTypeSize(.accessibility3),
            named: "Rows-Search-LargeText",
            size: CGSize(width: 390, height: 2200)
        )
    }
}
