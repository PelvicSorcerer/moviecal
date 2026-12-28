import XCTest
@testable import Moviecal

/// Tapping Search while it's showing asks for its search field (MOV-670).
@MainActor
final class SearchTabTapTests: XCTestCase {
    private let navigator = AppNavigator()

    func testOnlyTheSecondTapAsksForTheField() {
        navigator.tap(.search)
        XCTAssertEqual(navigator.tab, .search)
        XCTAssertEqual(navigator.searchFieldRequests, 0)

        navigator.tap(.search)
        XCTAssertEqual(navigator.tab, .search)
        XCTAssertEqual(navigator.searchFieldRequests, 1)

        navigator.tap(.search)
        XCTAssertEqual(navigator.searchFieldRequests, 2, "The keyboard may have been put away")
    }

    func testAMoviesPageGoesBackFirst() {
        let movie = MovieSearchResult(tmdbId: 1, title: "Heat", releaseDate: nil, posterPath: nil, overview: nil)
        navigator.open(movie)

        navigator.tap(.search)
        XCTAssertEqual(navigator.searchFieldRequests, 0)

        navigator.searchPath = []
        navigator.tap(.search)
        XCTAssertEqual(navigator.searchFieldRequests, 1)
    }

    func testOtherTabsNeverAsk() {
        for tab in [AppNavigator.Tab.watchlist, .friends] {
            navigator.tap(tab)
            navigator.tap(tab)
            XCTAssertEqual(navigator.tab, tab)
        }
        XCTAssertEqual(navigator.searchFieldRequests, 0)
    }
}
