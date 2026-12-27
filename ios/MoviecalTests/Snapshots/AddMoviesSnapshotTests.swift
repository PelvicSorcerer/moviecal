import SwiftUI
import XCTest
@testable import Moviecal

/// The add screen a list opens, and the empty list that offers it.
/// An extension, because `lane-ios-core` skips the screenshot tests by class name.
extension AppShellSnapshotTests {
    private var movieNight: WatchlistSummary {
        WatchlistSummary(
            id: "s", kind: .shared, name: "Family Movie Night", ownerUserId: "u", role: .owner, canEdit: true
        )
    }

    private func addScreen(
        _ state: SearchViewModel.SearchState, lists: [WatchlistSummary]
    ) -> some View {
        NavigationStack {
            SearchContentView(
                state: state,
                listsState: .loaded(lists),
                savedMovies: [2: ["s": "a", "p": "b"], 1: ["p": "c"]],
                target: movieNight,
                onRetry: {}
            )
            .navigationTitle("Add Movies")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    func testAddMoviesSnapshots() {
        let results = SearchViewModel.SearchState.loaded([
            MovieSearchResult(
                tmdbId: 1, title: "Sonic the Hedgehog 4", releaseDate: "2027-03-19", posterPath: nil, overview: nil
            ),
            MovieSearchResult(
                tmdbId: 2, title: "Sonic the Hedgehog 3", releaseDate: "2024-12-20", posterPath: nil, overview: nil
            ),
        ])
        assertSnapshot(of: addScreen(.idle, lists: [movieNight]), named: "AddMovies-Idle")
        assertSnapshot(of: addScreen(results, lists: [movieNight]), named: "AddMovies-Results")
        assertSnapshot(
            of: addScreen(results, lists: [movieNight]).dynamicTypeSize(.accessibility3),
            named: "AddMovies-Results-LargeText"
        )
        assertSnapshot(of: addScreen(results, lists: []), named: "AddMovies-LostList")
    }

    func testEmptyListOffersAddingSnapshot() {
        assertSnapshot(
            of: WatchlistDetailContentView(
                state: .loaded(WatchlistDetail(watchlist: movieNight, items: [])), onRetry: {}, onAdd: {}
            ),
            named: "WatchlistDetail-Empty-CanAdd"
        )
    }
}
