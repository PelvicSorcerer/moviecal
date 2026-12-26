import XCTest
@testable import Moviecal

final class MovieRowTests: XCTestCase {
    private let mine = WatchlistSummary(
        id: "p", kind: .personal, name: "My Watchlist", ownerUserId: "u", role: .owner, canEdit: true
    )
    private let shared = WatchlistSummary(
        id: "s", kind: .shared, name: "Movie Night", ownerUserId: "u", role: .owner, canEdit: true
    )

    private func standing(
        _ lists: [WatchlistSummary], on listIds: Set<String> = [], saving: Set<String> = []
    ) -> SearchRowStanding {
        SearchRowStanding(title: "Arrival", lists: lists, listIds: listIds, savingIds: saving)
    }

    func testSearchRowNamesOneListAndCountsSeveral() {
        XCTAssertNil(standing([mine, shared]).status)
        XCTAssertEqual(standing([mine, shared], on: ["s"]).status, "On Movie Night")
        XCTAssertEqual(standing([mine, shared], on: ["p", "s"]).status, "On 2 lists")
    }

    func testSearchButtonIsACheckOnlyOnAListThePersonCanChange() {
        XCTAssertFalse(standing([mine, shared]).isOnAList)
        XCTAssertTrue(standing([mine, shared], on: ["s"]).isOnAList)

        let elsewhere = standing([mine], on: ["other"])
        XCTAssertFalse(elsewhere.isOnAList)
        XCTAssertNil(elsewhere.status)
    }

    func testSearchButtonNamesTheMovie() {
        XCTAssertEqual(standing([mine]).buttonLabel, "Add Arrival to My Watchlist")
        XCTAssertEqual(standing([mine], on: ["p"]).buttonLabel, "Remove Arrival from My Watchlist")
        XCTAssertEqual(standing([mine, shared]).buttonLabel, "Add Arrival to a list")
        XCTAssertEqual(standing([mine, shared], on: ["s"]).buttonLabel, "Change lists for Arrival")
    }

    func testSearchRowSaysWhatIsSaving() {
        XCTAssertEqual(standing([mine], saving: ["p"]).status, "Adding…")
        XCTAssertEqual(standing([mine], on: ["p"], saving: ["p"]).status, "Removing…")
        XCTAssertEqual(standing([mine, shared], on: ["s"], saving: ["p"]).status, "Saving…")
    }

    func testCircleNamesTheMovieAndWhatItDoes() {
        let movie = Movie(id: 1, tmdbId: 1, title: "Arrival", releaseDate: nil, posterPath: nil, overview: nil)
        XCTAssertEqual(WatchlistMovieRow.watchedLabel(movie, isWatched: false), "Mark Arrival as watched")
        XCTAssertEqual(WatchlistMovieRow.watchedLabel(movie, isWatched: true), "Mark Arrival as unwatched")
    }
}
