import XCTest
@testable import Moviecal

@MainActor
final class OrderMovieInfoTests: XCTestCase {
    private let server = FakeMovieServer()

    override func setUp() {
        super.setUp()
        server.start()
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func info(_ movie: Movie = FakeMovieServer.row) -> OrderMovieInfo {
        OrderMovieInfo(movie: movie, apiClient: FakeImportServer.makeClient())
    }

    func testShowsWhatTheListKnewThenTheRest() async {
        let info = info()
        XCTAssertEqual(info.movie, FakeMovieServer.row)
        XCTAssertEqual(info.movie.facts(with: info.details).map(\.shown), ["Mar 31, 1999"])

        await info.load()

        XCTAssertFalse(info.isLoading)
        XCTAssertFalse(info.loadFailed)
        XCTAssertEqual(info.movie.overview?.hasPrefix("A computer hacker"), true)
        XCTAssertEqual(
            info.movie.facts(with: info.details).map(\.shown), ["Mar 31, 1999", "2h 16m", "Action, Science Fiction"]
        )
        XCTAssertEqual(info.details?.directors, ["Lana Wachowski", "Lilly Wachowski"])
        XCTAssertEqual(server.changes, [], "Reading about a movie changes nothing")
    }

    func testAFailedLoadKeepsTheOverviewAndCanBeTriedAgain() async {
        server.detailsStatus = 503
        let info = info()
        await info.load()
        XCTAssertTrue(info.loadFailed)
        XCTAssertEqual(info.movie, FakeMovieServer.row)

        server.detailsStatus = 200
        await info.load()
        XCTAssertFalse(info.loadFailed)
        XCTAssertNotNil(info.details)
    }

    func testDetailsWithoutAnOverviewKeepTheListsOwn() async {
        server.movie = FakeMovieServer.bare
        let info = info()
        await info.load()
        XCTAssertFalse(info.loadFailed)
        XCTAssertEqual(info.movie.overview, "A hacker discovers the truth.")
    }

    func testReadingAboutAMovieLeavesTheQuestionAsItWas() async throws {
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        let list = WatchlistSummary(id: "l", kind: .personal, name: "L", ownerUserId: "u", role: .owner, canEdit: true)
        let items = (0..<4).map { index in
            WatchlistItem(
                id: "i\(index)", addedAt: "",
                movie: Movie(id: index, tmdbId: 603, title: "\(index)", releaseDate: nil, posterPath: nil, overview: nil),
                listPlace: index < 3 ? ListPlace(position: index) : nil
            )
        }
        let helper = HelpMeOrder(
            placing: items[3], in: .list, of: WatchlistDetail(watchlist: list, items: items, canChangeOrder: true),
            apiClient: FakeImportServer.makeClient()
        )
        await helper.task?.value
        helper.answer(.movie)
        let step = helper.step
        guard case .asking(let questions) = step else { return XCTFail("\(step)") }

        server.start()
        await helper.info(about: questions.movie.movie).load()

        XCTAssertEqual(helper.step, step)
        XCTAssertEqual(server.changes, [])
    }
}
