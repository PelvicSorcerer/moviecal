import XCTest
@testable import Moviecal

@MainActor
final class SharedMoviesTests: XCTestCase {
    private let suite = "SharedMoviesTests"
    private var defaults: UserDefaults!
    private let server = FakeCircleServer(members: ["Ana", "Sam", "Priya"])

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
    }

    override func tearDown() async throws {
        MockURLProtocol.requestHandler = nil
        defaults.removePersistentDomain(forName: suite)
    }

    /// A new start of the app.
    private func launch() async -> FriendsViewModel {
        let viewModel = server.makeViewModel(defaults: defaults)
        await viewModel.load()
        return viewModel
    }

    private func rows(_ viewModel: FriendsViewModel) -> [SharedMovieRow] {
        MovieInCommonRow.rows(for: viewModel.shared.movies ?? [], in: viewModel.circles).map(\.first)
    }

    // MARK: - Rows

    private let circle = FriendCircle(id: "c1", name: "Crew", isInCharge: false, members: [
        .init(id: "s", name: "Sam", isYou: false), .init(id: "a", name: "Ana", isYou: true),
        .init(id: "p", name: "Priya", isYou: false),
    ])

    private func movie(_ id: Int, _ date: String?, _ friends: [String] = ["s"], isStreaming: Bool = false) -> SharedMovie {
        SharedMovie(
            movie: Movie(
                id: id, tmdbId: id, title: "Movie \(id)", releaseDate: date, posterPath: nil, overview: nil,
                showtimesDates: isStreaming ? nil : ShowtimesFixtures.dates(date)
            ),
            memberIds: friends
        )
    }

    func testInTheatersThenComingByDateThenTheRestNewestFirst() {
        let shared = [
            movie(1, "1999-03-31"), movie(2, "2026-11-10"), movie(3, "2026-11-11"), movie(4, "2026-12-26"),
            movie(5, "2026-12-27"), movie(6, "2027-03-19"), movie(7, nil),
        ]
        let rows = SharedMovieRow.rows(for: shared, in: circle, today: "2026-12-26")
        XCTAssertEqual(rows.map(\.id), [4, 3, 5, 6, 2, 1, 7])
        XCTAssertEqual(rows.filter(\.isInTheaters).map(\.id), [4, 3])
        XCTAssertEqual(rows.map(\.date), [
            "In theaters now", "In theaters now", "Dec 27, 2026", "Mar 19, 2027", "Nov 10, 2026", "Mar 31, 1999",
            "Release date TBA",
        ])
    }

    func testAStreamingMovieIsNotCalledInTheaters() {
        let over = SharedMovie(
            movie: Movie(
                id: 3, tmdbId: 3, title: "Movie 3", releaseDate: "2026-12-04", posterPath: nil, overview: nil,
                showtimesDates: ShowtimesDates(from: "2026-11-04", until: "2026-12-17")
            ),
            memberIds: ["s"]
        )
        let shared = [movie(1, "2026-12-20", isStreaming: true), movie(2, "2026-12-18"), over]
        let rows = SharedMovieRow.rows(for: shared, in: circle, today: "2026-12-26")
        XCTAssertEqual(rows.map(\.id), [2, 1, 3])
        XCTAssertEqual(rows.map(\.date), ["In theaters now", "Dec 20, 2026", "Dec 4, 2026"])
    }

    func testNamesAndWhatVoiceOverSays() {
        let shared = [movie(1, "2026-12-18", ["p", "s"]), movie(2, "2027-03-19", ["p"]), movie(3, nil, ["gone"])]
        let rows = SharedMovieRow.rows(for: shared, in: circle, new: [2], today: "2026-12-26")
        XCTAssertEqual(rows.map(\.names), ["Everyone", "You, Priya"], "Someone who left isn't shown, nor their movie")
        XCTAssertEqual(rows.map(\.spoken), [
            "Movie 1, in theaters now, everyone wants to see it",
            "New: Movie 2, Mar 19, 2027, you and Priya want to see it",
        ])
        XCTAssertEqual(rows[0].people.map(\.name), ["Ana", "Sam", "Priya"])
    }

    // MARK: - Loading

    func testFollowsChangesInListsAndInTheCircle() async {
        server.movies = [1: ["Sam"], 2: ["Priya"]]
        let viewModel = await launch()
        XCTAssertEqual(rows(viewModel).map(\.names), ["You, Sam", "You, Priya"])

        server.movies[1] = nil
        await viewModel.load()
        XCTAssertEqual(rows(viewModel).map(\.id), [2])

        await viewModel.remove(.init(id: "id-Priya", name: "Priya", isYou: false), from: "c1")
        XCTAssertEqual(rows(viewModel), [], "Gone at once, before the next load")

        await viewModel.leave("c1")
        XCTAssertNil(viewModel.shared.movies)
    }

    func testAFailedLoadOffersRetryAndKeepsTheCircle() async {
        server.movies = [1: ["Sam"]]
        server.refusals["GET /movies-by-circle"] = (500, "{}")
        let viewModel = await launch()
        XCTAssertTrue(viewModel.shared.loadFailed)
        XCTAssertNotNil(viewModel.circle)
        XCTAssertNil(viewModel.errorMessage)

        server.refusals = [:]
        await viewModel.load()
        XCTAssertFalse(viewModel.shared.loadFailed)
        XCTAssertEqual(rows(viewModel).map(\.id), [1])
    }

    // MARK: - What is new

    func testAMovieIsMarkedOnceAndTheFirstLookMarksNothing() async {
        server.movies = [1: ["Sam"]]
        var viewModel = await launch()
        XCTAssertFalse(viewModel.shared.hasNew, "Never looked yet")
        viewModel.shared.setLooking(true)
        XCTAssertEqual(viewModel.shared.newIds, [])
        viewModel.shared.setLooking(false)

        server.movies[2] = ["Priya"]
        viewModel = await launch()
        XCTAssertTrue(viewModel.shared.hasNew)
        viewModel.shared.setLooking(true)
        XCTAssertFalse(viewModel.shared.hasNew)
        XCTAssertEqual(viewModel.shared.newIds, [2])

        server.movies[3] = ["Sam"]
        await viewModel.load()
        XCTAssertEqual(viewModel.shared.newIds, [2, 3], "Still marked while the person is looking")
        viewModel.shared.setLooking(false)
        viewModel.shared.setLooking(true)
        XCTAssertEqual(viewModel.shared.newIds, [])
        viewModel = await launch()
        XCTAssertFalse(viewModel.shared.hasNew)
    }

    func testMarksBelongToOneAccountInOneCircle() async {
        server.movies = [1: ["Sam"]]
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        viewModel.shared.setLooking(false)

        // Another account, which has never looked.
        viewModel.clear()
        XCTAssertNil(viewModel.shared.movies)
        server.you = "Sam"
        server.movies = [5: ["Ana"]]
        await viewModel.load()
        XCTAssertFalse(viewModel.shared.hasNew)

        // The first one again, with what they saw still known.
        viewModel.clear()
        server.you = "Ana"
        await viewModel.load()
        XCTAssertTrue(viewModel.shared.hasNew)

        viewModel.shared.forget()
        await viewModel.load()
        XCTAssertFalse(viewModel.shared.hasNew)
    }
}
