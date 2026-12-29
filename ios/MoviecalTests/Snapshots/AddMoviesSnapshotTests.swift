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
        _ state: SearchViewModel.SearchState, lists: [WatchlistSummary],
        offer: PlacingOffer? = nil, placedText: String? = nil
    ) -> some View {
        NavigationStack {
            SearchContentView(
                state: state,
                listsState: .loaded(lists),
                savedMovies: [2: ["s": "a", "p": "b"], 1: ["p": "c"]],
                target: movieNight,
                offer: offer,
                placedText: placedText,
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

    /// Eight movies, with all but the added one in the list order.
    private var ordered: WatchlistDetail {
        let titles = [
            "Paper Lanterns", "The Night Train", "Autumn Road", "Winter Lights", "Salt Road", "Harbor Lights",
            "The Long Way Back to Lisbon", "Sonic the Hedgehog 3"
        ]
        let items = titles.enumerated().map { index, title in
            WatchlistItem(
                id: "i\(index)", addedAt: "2026-12-0\(index + 1)T05:00:00.000Z",
                movie: Movie(id: index, tmdbId: index, title: title, releaseDate: nil, posterPath: nil, overview: nil),
                listPlace: index < 7 ? ListPlace(position: index) : nil
            )
        }
        return WatchlistDetail(watchlist: movieNight, items: items, canChangeOrder: true)
    }

    func testPlacingOfferSnapshots() throws {
        let offer = try XCTUnwrap(PlacingOffer(itemId: "i7", detail: ordered))
        let results = SearchViewModel.SearchState.loaded([
            MovieSearchResult(
                tmdbId: 2, title: "Sonic the Hedgehog 3", releaseDate: "2024-12-20", posterPath: nil, overview: nil
            ),
        ])
        let screen = addScreen(results, lists: [movieNight], offer: offer)
        assertSnapshot(of: screen, named: "Placing-Offer")
        assertSnapshot(of: screen.preferredColorScheme(.dark), named: "Placing-Offer-Dark")
        assertSnapshot(of: screen.dynamicTypeSize(.accessibility5), named: "Placing-Offer-LargeText")
        assertSnapshot(
            of: addScreen(
                results, lists: [movieNight], placedText: "“Sonic the Hedgehog 3” is now after “The Night Train”."
            ),
            named: "Placing-Placed"
        )
    }

    func testPlacingQuestionSnapshots() async throws {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        defer { MockURLProtocol.requestHandler = nil }
        let offer = try XCTUnwrap(PlacingOffer(itemId: "i7", detail: ordered))
        // Without a connection it asks from the list it already has.
        let helper = HelpMeOrder(
            placing: offer.item, in: offer.order, of: offer.detail, apiClient: FakeImportServer.makeClient()
        )
        await helper.task?.value
        assertSnapshot(of: HelpMeOrderView(helper: helper), named: "Placing-Question")
        assertSnapshot(
            of: HelpMeOrderView(helper: helper).dynamicTypeSize(.accessibility5), named: "Placing-Question-LargeText",
            size: CGSize(width: 390, height: 1750)
        )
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
