import SwiftUI
import XCTest
@testable import Moviecal

/// The movie page. An extension, so the lane without a simulator skips these
/// with the other snapshots.
extension AppShellSnapshotTests {
    private func moviePage(
        today: String = "2026-12-26",
        opening: MovieOpening = MovieOpening(movie: FakeMovieServer.row),
        circles: [FriendCircle] = [],
        hasPlan: @escaping (FriendCircle.ID) -> Bool = { _ in false },
        savedZip: SavedZipCode = SavedZipCode(),
        _ configure: (FakeMovieServer) -> Void = { _ in }
    ) async -> some View {
        let server = FakeMovieServer()
        configure(server)
        server.start()
        let viewModel = server.page(opening, today: today, savedZip: savedZip)
        await viewModel.load()
        MockURLProtocol.requestHandler = nil
        return NavigationStack {
            MoviePageContentView(
                viewModel: viewModel, websiteURL: FakeMovieServer.website, circles: circles, hasPlan: hasPlan
            )
        }
    }

    private var tall: CGSize { CGSize(width: 390, height: 1070) }

    func testMoviePageInTheatersSnapshots() async {
        let page = await moviePage(today: "1999-04-10") { $0.items = ["p1": "a", "s1": "b"] }
        assertSnapshot(of: page, named: "MoviePage-InTheaters", size: tall)
        assertSnapshot(of: page.environment(\.colorScheme, .dark), named: "MoviePage-InTheaters-Dark", size: tall)
        assertSnapshot(
            of: page.dynamicTypeSize(.accessibility5),
            named: "MoviePage-LargeText",
            size: CGSize(width: 390, height: 2700)
        )
        assertSnapshot(
            of: page.environment(\.horizontalSizeClass, .regular),
            named: "MoviePage-Wide",
            size: CGSize(width: 951, height: 669)
        )
    }

    func testMoviePageFriendsSnapshots() async {
        let circle = FriendCircle(id: "c1", name: "Friday Crew", isInCharge: true, members: ["Adam", "Sam", "Priya", "Leo", "Nina"].map {
            .init(id: $0, name: $0, isYou: $0 == "Adam")
        })
        let page = await moviePage(today: "1999-04-10", circles: [circle]) {
            $0.items = ["p1": "a"]
            $0.friendCircles = Self.fridayCrew
        }
        assertSnapshot(of: page, named: "MoviePage-Friends", size: tall)
        assertSnapshot(
            of: page.dynamicTypeSize(.accessibility5), named: "MoviePage-Friends-LargeText",
            size: CGSize(width: 390, height: 1700)
        )
    }

    private static let fridayCrew = #"[{"id":"c1","name":"Friday Crew","friends":[{"id":"Sam","name":"Sam"},{"id":"Priya","name":"Priya"},{"id":"Nina","name":"Nina"}]}]"#

    func testMoviePageTwoCirclesSnapshots() async {
        let circles = ["c1": "Friday Crew", "c2": "Family"].sorted { $0.key < $1.key }.map {
            FriendCircle(id: $0.key, name: $0.value, isInCharge: true, members: [])
        }
        let page = await moviePage(today: "1999-04-10", circles: circles, hasPlan: { $0 == "c1" }) {
            $0.items = ["p1": "a"]
            $0.friendCircles = Self.fridayCrew.dropLast() + #",{"id":"c2","name":"Family","friends":[{"id":"Jo","name":"Jo"}]}]"#
        }
        assertSnapshot(of: page, named: "MoviePage-TwoCircles", size: tall)
        assertSnapshot(
            of: page.dynamicTypeSize(.accessibility5), named: "MoviePage-TwoCircles-LargeText",
            size: CGSize(width: 390, height: 2300)
        )
    }

    func testMoviePageOnNoListSnapshots() async {
        assertSnapshot(of: await moviePage(), named: "MoviePage-OnNoList", size: tall)
        assertSnapshot(of: await moviePage(today: "1999-04-10"), named: "MoviePage-OnNoList-InTheaters", size: tall)
    }

    func testMoviePageNotNearHomeSnapshots() async {
        let suite = "MoviePageSnapshotTests"
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let page = await moviePage(savedZip: SavedZipCode(defaults: defaults)) {
            $0.items = ["p1": "a"]
            $0.homeZip = "72712"
            $0.plays(nearHome: "no", checkedOn: "2026-12-24")
        }
        assertSnapshot(of: page, named: "MoviePage-NotNearHome", size: tall)
        assertSnapshot(
            of: page.dynamicTypeSize(.accessibility5), named: "MoviePage-NotNearHome-LargeText",
            size: CGSize(width: 390, height: 1700)
        )
    }

    func testMoviePageWatchedSnapshot() async {
        let page = await moviePage {
            $0.items = ["p1": "a"]
            $0.watchedAt = "2026-12-23T18:00:00.000Z"
        }
        assertSnapshot(of: page, named: "MoviePage-Watched", size: tall)
    }

    func testMoviePageMissingDetailsSnapshot() async {
        let row = Movie(id: 1, tmdbId: 603, title: "Untitled", releaseDate: nil, posterPath: nil, overview: nil)
        let page = await moviePage(opening: MovieOpening(movie: row)) { $0.movie = FakeMovieServer.bare }
        assertSnapshot(of: page, named: "MoviePage-MissingDetails")
    }

    func testMoviePageFailedSnapshot() async {
        let placement = MoviePlacement(watchlistId: "p1", name: "My Watchlist", itemId: "a")
        let opening = MovieOpening(movie: FakeMovieServer.row, placements: [placement], watched: .known(at: nil))
        let page = await moviePage(opening: opening) { $0.detailsStatus = 503 }
        assertSnapshot(of: page, named: "MoviePage-Failed")
    }
}
