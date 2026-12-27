import XCTest
@testable import Moviecal

/// Choosing which shared lists count, and what that does to the Friends tab.
/// The person is Ana. "Ours" is the list they share.
@MainActor
final class CountedListsTests: XCTestCase {
    private let suite = "CountedListsTests"
    private var defaults: UserDefaults!
    private let server = FakeCircleServer(members: ["Ana", "Sam", "Priya"])

    override func setUp() async throws {
        defaults = UserDefaults(suiteName: suite)
        defaults.removePersistentDomain(forName: suite)
        server.lists = [("Horror", false), ("Ours", false)]
        server.movies = [1: ["Sam"]]
        server.listMovies = ["Ours": [2: ["Priya"]]]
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

    private func isOn(_ viewModel: FriendsViewModel, _ name: String = "Ours") -> Bool? {
        viewModel.lists.lists?.first { $0.name == name }.map(viewModel.lists.isOn)
    }

    private func ids(_ viewModel: FriendsViewModel) -> [Int]? { viewModel.shared.movies?.map(\.movie.tmdbId) }

    // MARK: - Asking once

    func testAsksUntilTheyAnswerAndThenNeverAgain() async {
        var viewModel = await launch()
        XCTAssertTrue(viewModel.lists.shouldAsk)
        viewModel = await launch()
        XCTAssertTrue(viewModel.lists.shouldAsk, "Not answered yet")

        viewModel.lists.answer()
        XCTAssertFalse(viewModel.lists.shouldAsk)
        XCTAssertTrue(viewModel.lists.hasListsOff)
        viewModel = await launch()
        XCTAssertFalse(viewModel.lists.shouldAsk)
    }

    func testTurningAListOnAndOffAgainIsAnAnswer() async {
        var viewModel = await launch()
        await viewModel.setCounts(true, for: "id-Ours")
        await viewModel.setCounts(false, for: "id-Ours")
        XCTAssertFalse(viewModel.lists.shouldAsk)
        viewModel = await launch()
        XCTAssertFalse(viewModel.lists.shouldAsk)
    }

    func testDoesNotAskWithoutSharedListsWithOneOnOrWhenTheyAreNotKnown() async {
        server.lists = []
        var viewModel = await launch()
        XCTAssertFalse(viewModel.lists.shouldAsk)
        XCTAssertFalse(viewModel.lists.hasListsOff)

        server.lists = [("Ours", true)]
        viewModel = await launch()
        XCTAssertFalse(viewModel.lists.shouldAsk)

        viewModel.lists.forget()
        server.lists = [("Ours", false)]
        server.refusals["GET /lists"] = (500, "{}")
        viewModel = await launch()
        XCTAssertFalse(viewModel.lists.shouldAsk)
        XCTAssertNil(viewModel.errorMessage, "The rest of the tab still works")
        XCTAssertEqual(ids(viewModel), [1])
    }

    func testAnotherAccountAndAnotherCircleAskAgain() async {
        let viewModel = await launch()
        viewModel.lists.answer()

        viewModel.clear()
        XCTAssertNil(viewModel.lists.lists)
        server.you = "Sam"
        await viewModel.load()
        XCTAssertTrue(viewModel.lists.shouldAsk)

        viewModel.clear()
        server.you = "Ana"
        await viewModel.load()
        XCTAssertFalse(viewModel.lists.shouldAsk, "They answered before signing out")

        await viewModel.leave()
        XCTAssertNil(viewModel.lists.lists)
        server.members = ["Ana", "Sam"]
        await viewModel.load()
        XCTAssertTrue(viewModel.lists.shouldAsk, "Leaving forgets the answer")
    }

    // MARK: - Turning a list on and off

    func testMoviesFollowTheSwitchWithoutBeingMarkedNew() async {
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(server.bodies.first { $0["counts"] != nil }, ["counts": "true"])
        XCTAssertEqual(isOn(viewModel), true)
        XCTAssertEqual(isOn(viewModel, "Horror"), false)
        XCTAssertEqual(ids(viewModel), [1, 2])
        XCTAssertEqual(viewModel.shared.newIds, [])

        server.movies[3] = ["Sam"]
        await viewModel.load()
        XCTAssertEqual(viewModel.shared.newIds, [3], "A friend’s doing is still new")

        await viewModel.setCounts(false, for: "id-Ours")
        XCTAssertEqual(ids(viewModel), [1, 3])
        viewModel.shared.setLooking(false)
        XCTAssertFalse(viewModel.shared.hasNew)
    }

    func testMoviesAreNotNewWhenTheyOnlyLoadLater() async {
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        server.refusals["GET /movies"] = (500, "{}")
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(isOn(viewModel), true)

        server.refusals = [:]
        await viewModel.load()
        XCTAssertEqual(ids(viewModel), [1, 2])
        XCTAssertEqual(viewModel.shared.newIds, [])
    }

    func testAFailedSaveGoesBackAndSaysSo() async {
        let viewModel = await launch()
        server.refusals["PUT /lists/id-Ours"] = (503, FakeCircleServer.refusal("try_again"))
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertEqual(viewModel.lists.errorMessage, CountedLists.saveFailedMessage)
        XCTAssertTrue(viewModel.lists.shouldAsk, "Nothing was chosen")

        server.refusals = [:]
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(isOn(viewModel), true)
        XCTAssertNil(viewModel.lists.errorMessage)
    }

    func testOfflineGoesBackEvenWhenNothingCanBeRead() async {
        let viewModel = await launch()
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertEqual(viewModel.lists.errorMessage, CountedLists.saveFailedMessage)
    }

    func testALostReplyShowsWhatTheServerHas() async {
        let viewModel = await launch()
        server.lostReplies = ["PUT /lists/id-Ours"]
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(isOn(viewModel), true, "It worked after all")
        XCTAssertNil(viewModel.lists.errorMessage)

        server.refusals["GET /lists"] = (500, "{}")
        await viewModel.setCounts(false, for: "id-Ours")
        XCTAssertNil(viewModel.lists.lists, "Either could be true, so no switch shows")
        XCTAssertTrue(viewModel.lists.loadFailed)

        server.refusals = [:]
        await viewModel.lists.load()
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertFalse(viewModel.lists.loadFailed)
    }

    func testAFailedReloadShowsNoSwitches() async {
        let viewModel = await launch()
        server.refusals["GET /lists"] = (500, "{}")
        await viewModel.lists.load()
        XCTAssertNil(viewModel.lists.lists)
        XCTAssertTrue(viewModel.lists.loadFailed)
    }

    func testAListTheyLeftElsewhereGoes() async {
        let viewModel = await launch()
        server.refusals["PUT /lists/id-Ours"] = (404, FakeCircleServer.refusal("list_not_found"))
        server.lists = [("Horror", false)]
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertNil(isOn(viewModel))
        XCTAssertEqual(viewModel.lists.errorMessage, "You’re no longer on Ours.")
    }

    func testBeingOutOfTheCircleClosesTheScreen() async {
        let viewModel = await launch()
        server.refusals["PUT /lists/id-Ours"] = (403, FakeCircleServer.refusal("access_denied"))
        server.members = nil
        await viewModel.setCounts(true, for: "id-Ours")
        XCTAssertEqual(viewModel.state, .noCircle)
        XCTAssertNil(viewModel.lists.lists)
    }

    func testTheLastOfSeveralQuickTapsWins() async {
        let viewModel = await launch()
        async let first: Void = viewModel.setCounts(true, for: "id-Ours")
        async let second: Void = viewModel.setCounts(true, for: "id-Horror")
        async let third: Void = viewModel.setCounts(false, for: "id-Ours")
        _ = await (first, second, third)
        while server.lists.map(\.counts) != [true, false] { await Task.yield() }
        await viewModel.load()
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertEqual(isOn(viewModel, "Horror"), true)
    }

    // MARK: - Movies already known

    func testMoviesAlreadyKnownAreNeverNewUntilAnotherFriendWantsThem() async {
        server.known = []
        var viewModel = await launch()
        viewModel.shared.setLooking(true)
        viewModel.shared.setLooking(false)

        server.movies[5] = ["Sam"]
        server.known = [5]
        viewModel = await launch()
        XCTAssertEqual(ids(viewModel), [1, 5])
        XCTAssertFalse(viewModel.shared.hasNew)
        viewModel.shared.setLooking(true)
        XCTAssertEqual(viewModel.shared.newIds, [])

        server.movies[5] = ["Sam", "Priya"]
        server.known = []
        await viewModel.load()
        XCTAssertEqual(viewModel.shared.newIds, [5])
    }

    func testAMissingFieldMeansNotKnown() async {
        let old = await launch()
        XCTAssertEqual(old.shared.movies?.map(\.isNews), [true])
        server.known = [1]
        let new = await launch()
        XCTAssertEqual(new.shared.movies?.map(\.isNews), [false])
    }
}
