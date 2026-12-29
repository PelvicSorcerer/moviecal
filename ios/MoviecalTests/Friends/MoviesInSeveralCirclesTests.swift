import XCTest
@testable import Moviecal

/// Movies in common and lists that count, for someone in two circles. Sam is in
/// both, and nothing says so. "Ours" is a list the person shares.
@MainActor
final class MoviesInSeveralCirclesTests: XCTestCase {
    private let suite = "MoviesInSeveralCirclesTests"
    private var defaults: UserDefaults!
    private let server = FakeCircleServer()

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        server.circles = [
            .init(id: "c1", name: "Friday Crew", you: "Ana", members: ["Ana", "Sam", "Ben"]),
            .init(id: "c2", name: "Family", you: "Mum", members: ["Mum", "Jo", "Sam", "Lee"]),
        ]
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

    private func look(at viewModel: FriendsViewModel) {
        viewModel.shared.setLooking(true)
        viewModel.shared.setLooking(false)
    }

    private func rows(_ viewModel: FriendsViewModel) -> [MovieInCommonRow] {
        MovieInCommonRow.rows(for: viewModel.shared.movies ?? [], in: viewModel.circles, new: viewModel.shared.newIds)
    }

    /// Such as "1 Friday Crew: Sam".
    private func lines(_ viewModel: FriendsViewModel) -> [String] {
        rows(viewModel).flatMap { row in row.lines.map { "\(row.id) \($0.circle.name): \($0.names)" } }
    }

    private func isOn(_ viewModel: FriendsViewModel, _ circle: String) -> Bool? {
        guard let lists = viewModel.lists[circle] else { return nil }
        return lists.lists?.first { $0.name == "Ours" }.map(lists.isOn)
    }

    private func shareAList() {
        for id in ["c1", "c2"] { server.common[id, default: .init()].lists = [("Ours", false)] }
        server.common["c1"]?.listMovies = ["Ours": [7: ["Sam"]]]
        server.common["c2"]?.listMovies = ["Ours": [7: ["Sam"]]]
    }

    // MARK: - Lines

    func testEachMovieOnceWithALineForEachCircle() async {
        server.common["c1"] = .init(movies: [1: ["Sam", "Ben"], 2: ["Ben"]])
        server.common["c2"] = .init(movies: [1: ["Sam"], 3: ["Jo", "Lee"]])
        let viewModel = await launch()
        XCTAssertEqual(lines(viewModel), [
            "1 Friday Crew: Everyone", "1 Family: Sam", "2 Friday Crew: Ben", "3 Family: Jo and Lee",
        ])
        XCTAssertEqual(rows(viewModel).map(\.spoken), [
            "Movie 1, Release date TBA. Friday Crew: Everyone. Family: Sam",
            "Movie 2, Release date TBA. Friday Crew: Ben",
            "Movie 3, Release date TBA. Family: Jo and Lee",
        ])
    }

    func testOneCircleKeepsItsWords() async {
        server.circles.removeLast()
        server.movies = [1: ["Ben"]]
        let row = rows(await launch())[0]
        XCTAssertFalse(row.namesCircles)
        XCTAssertEqual(row.first.names, "You, Ben")
        XCTAssertEqual(row.spoken, "Movie 1, Release date TBA, you and Ben want to see it")
    }

    func testTheOnlyFriendInACircleIsNamed() async {
        server.circles[1].members = ["Mum", "Jo"]
        server.common["c2"] = .init(movies: [1: ["Jo"]])
        let viewModel = await launch()
        XCTAssertEqual(lines(viewModel), ["1 Family: Jo"])
    }

    func testWhatIsKnownInOneCircleLeavesOnlyItsLineOut() async {
        server.common["c1"] = .init(movies: [1: ["Sam"], 2: ["Sam"]], known: [1, 2])
        server.common["c2"] = .init(movies: [1: ["Jo"], 2: ["Jo"]], known: [2])
        let viewModel = await launch()
        XCTAssertEqual(lines(viewModel), ["1 Family: Jo"])
    }

    func testWhatWasKnownInACircleTheyLeftIsNotMentioned() async {
        server.common["c1"] = .init(movies: [1: ["Sam"]], known: [1])
        let viewModel = await launch()
        XCTAssertTrue(MovieInCommon.haveKnown(viewModel.shared.movies ?? [], in: viewModel.circles))
        await viewModel.leave("c1")
        XCTAssertEqual(viewModel.shared.movies?.map(\.movie.tmdbId), [1], "Still the answer from before")
        XCTAssertFalse(MovieInCommon.haveKnown(viewModel.shared.movies ?? [], in: viewModel.circles))
    }

    func testTheOrderIsTheSameWhicheverCircleHasTheMovie() {
        func movie(_ id: Int, _ date: String?, in circle: String) -> MovieInCommon {
            MovieInCommon(
                movie: Movie(id: id, tmdbId: id, title: "Movie \(id)", releaseDate: date, posterPath: nil, overview: nil,
                             showtimesDates: ShowtimesFixtures.dates(date),
                             theaterStatus: ShowtimesFixtures.status(date, today: "2026-12-26")),
                circles: [.init(circleId: circle, memberIds: ["s"], alreadyKnown: false)]
            )
        }
        let circles = ["a", "b"].map {
            FriendCircle(id: $0, name: $0, isInCharge: false, members: [
                .init(id: "s", name: "Sam", isYou: false), .init(id: "me", name: "Ana", isYou: true),
            ])
        }
        let movies = [
            movie(1, "1999-03-31", in: "a"), movie(2, "2026-12-26", in: "b"), movie(3, "2027-03-19", in: "a"),
            movie(4, "2026-12-27", in: "b"), movie(5, nil, in: "a"),
        ]
        let rows = MovieInCommonRow.rows(for: movies, in: circles, today: "2026-12-26")
        XCTAssertEqual(rows.map(\.id), [2, 4, 3, 1, 5])
    }

    func testAFailedLoadLeavesTheCirclesAndPlans() async {
        server.refusals["GET /movies-by-circle"] = (500, "{}")
        let viewModel = await launch()
        XCTAssertTrue(viewModel.shared.loadFailed)
        XCTAssertEqual(viewModel.circles.count, 2)
        XCTAssertEqual(viewModel.plans.plans, [])
        XCTAssertFalse(viewModel.plans.loadFailed)
        XCTAssertNil(viewModel.errorMessage)
    }

    // MARK: - What is new

    /// Builds up to 17 kept the first circle's under the same id.
    func testAnUpdateMarksNothing() async {
        defaults.set(["id-Ana": [1, 2]], forKey: "friends-movies-seen")
        server.common["c1"] = .init(movies: [1: ["Sam"], 2: ["Ben"]])
        server.common["c2"] = .init(movies: [1: ["Jo"], 3: ["Jo"]])
        let viewModel = await launch()
        XCTAssertFalse(viewModel.shared.hasNew)
        viewModel.shared.setLooking(true)
        XCTAssertEqual(viewModel.shared.newIds, [])
    }

    func testAMovieIsNewWhenItIsNewInAnyCircle() async {
        server.common["c1"] = .init(movies: [1: ["Sam"]])
        server.common["c2"] = .init()
        look(at: await launch())

        server.common["c2"]?.movies = [1: ["Jo"]]
        let viewModel = await launch()
        XCTAssertTrue(viewModel.shared.hasNew)
        viewModel.shared.setLooking(true)
        XCTAssertEqual(viewModel.shared.newIds, [1])
        XCTAssertEqual(rows(viewModel).map(\.spoken), ["New: Movie 1, Release date TBA. Friday Crew: Sam. Family: Jo"])
    }

    func testLeavingOneCircleForgetsOnlyItsMarks() async {
        server.common["c1"] = .init(movies: [1: ["Sam"]])
        server.common["c2"] = .init(movies: [2: ["Jo"]])
        let viewModel = await launch()
        look(at: viewModel)
        server.common["c1"]?.movies[3] = ["Ben"]
        server.common["c2"]?.movies[4] = ["Lee"]
        await viewModel.load()
        viewModel.shared.setLooking(true)
        XCTAssertEqual(viewModel.shared.newIds, [3, 4])

        await viewModel.leave("c1")
        XCTAssertEqual(viewModel.shared.newIds, [4])
        XCTAssertEqual(rows(viewModel).map(\.id), [2, 4], "The other circle's stay on screen")
        let seen = defaults.dictionary(forKey: "friends-movies-seen") as? [String: [Int]]
        XCTAssertEqual(seen, ["c2-Mum": [2, 4]])
    }

    func testTheDotGoesWithTheCircleItWasAbout() async {
        server.common["c1"] = .init(movies: [1: ["Sam"]])
        look(at: await launch())
        server.movies[2] = ["Ben"]
        let viewModel = await launch()
        XCTAssertTrue(viewModel.shared.hasNew)
        await viewModel.leave("c1")
        XCTAssertFalse(viewModel.shared.hasNew)
    }

    /// The person is on the tab when another circle comes along.
    func testJoiningAnotherCircleMarksNothing() async {
        let family = server.circles.removeLast()
        server.common["c1"] = .init(movies: [1: ["Sam"]])
        server.common["c2"] = .init(movies: [2: ["Jo"]])
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        server.circles.append(family)
        await viewModel.load()
        XCTAssertEqual(rows(viewModel).map(\.id), [1, 2])
        XCTAssertEqual(viewModel.shared.newIds, [])
    }

    // MARK: - Lists that count

    func testAListCountsOnlyInTheCircleItWasTurnedOnIn() async {
        shareAList()
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        await viewModel.setCounts(true, for: "id-Ours", in: "c2")
        XCTAssertEqual(isOn(viewModel, "c2"), true)
        XCTAssertEqual(isOn(viewModel, "c1"), false)
        XCTAssertEqual(lines(viewModel), ["7 Family: Sam"])
        XCTAssertEqual(viewModel.shared.newIds, [])
        XCTAssertEqual(server.requests.filter { $0.hasPrefix("PUT") }, ["PUT /circles/c2/lists/id-Ours"])
    }

    func testAFriendsDoingInAnotherCircleIsStillNew() async {
        shareAList()
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        server.common["c1"]?.movies = [8: ["Ben"]]
        await viewModel.setCounts(true, for: "id-Ours", in: "c2")
        XCTAssertEqual(viewModel.shared.newIds, [8])
    }

    func testAFailedSaveSaysSoInItsCircleOnly() async {
        shareAList()
        let viewModel = await launch()
        server.refusals["PUT /circles/c2/lists/id-Ours"] = (503, FakeCircleServer.refusal("try_again"))
        await viewModel.setCounts(true, for: "id-Ours", in: "c2")
        XCTAssertEqual(isOn(viewModel, "c2"), false)
        XCTAssertEqual(viewModel.lists["c2"]?.errorMessage, CountedLists.saveFailedMessage)
        XCTAssertNil(viewModel.lists["c1"]?.errorMessage)

        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(isOn(viewModel, "c1"), true)
        XCTAssertEqual(isOn(viewModel, "c2"), false)
    }

    func testBeingOutOfOneCircleKeepsTheOthersLists() async {
        shareAList()
        let viewModel = await launch()
        server.refusals["PUT /circles/c2/lists/id-Ours"] = (403, FakeCircleServer.refusal("access_denied"))
        server.circles.removeLast()
        await viewModel.setCounts(true, for: "id-Ours", in: "c2")
        XCTAssertNil(viewModel.lists["c2"])
        XCTAssertEqual(isOn(viewModel, "c1"), false)
    }

    // MARK: - The question

    func testAsksForOneCircleAtATimeInTheirOrder() async {
        shareAList()
        var viewModel = await launch()
        XCTAssertEqual(viewModel.circleToAskAboutLists?.name, "Friday Crew")
        XCTAssertEqual(viewModel.circlesWithListsOff, [])
        XCTAssertFalse(viewModel.hasAskedAboutLists)

        viewModel.lists["c1"]?.answer()
        XCTAssertEqual(viewModel.circleToAskAboutLists?.name, "Family")
        XCTAssertEqual(viewModel.circlesWithListsOff, ["c1"])
        XCTAssertFalse(viewModel.hasAskedAboutLists, "Notifications still wait")
        viewModel = await launch()
        XCTAssertEqual(viewModel.circleToAskAboutLists?.name, "Family")

        await viewModel.setCounts(true, for: "id-Ours", in: "c2")
        XCTAssertNil(viewModel.circleToAskAboutLists)
        XCTAssertTrue(viewModel.hasAskedAboutLists)
        XCTAssertEqual(viewModel.circlesWithListsOff, ["c1"])
    }

    func testAnUpdateDoesNotAskAgainInTheFirstCircle() async {
        defaults.set(["id-Ana"], forKey: "friends-lists-answered")
        shareAList()
        let viewModel = await launch()
        XCTAssertEqual(viewModel.circleToAskAboutLists?.name, "Family")
    }

    func testLeavingOneCircleForgetsOnlyItsAnswer() async {
        shareAList()
        let viewModel = await launch()
        viewModel.lists["c1"]?.answer()
        viewModel.lists["c2"]?.answer()
        await viewModel.leave("c1")
        XCTAssertEqual(defaults.stringArray(forKey: "friends-lists-answered"), ["c2-Mum"])
        XCTAssertNil(viewModel.circleToAskAboutLists)
    }

    func testListsThatCannotBeReadInOneCircleDoNotHoldUpTheOther() async {
        shareAList()
        server.refusals["GET /circles/c1/lists"] = (500, "{}")
        let viewModel = await launch()
        XCTAssertEqual(viewModel.lists["c1"]?.loadFailed, true)
        XCTAssertEqual(viewModel.circleToAskAboutLists?.name, "Family")
    }

    func testDeletingTheAccountForgetsEverything() async {
        shareAList()
        let viewModel = await launch()
        look(at: viewModel)
        viewModel.lists["c1"]?.answer()
        viewModel.clear()
        viewModel.forget()
        XCTAssertNil(defaults.object(forKey: "friends-movies-seen"))
        XCTAssertNil(defaults.object(forKey: "friends-lists-answered"))
    }
}
