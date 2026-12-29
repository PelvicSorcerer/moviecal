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

    private func lists(_ viewModel: FriendsViewModel) -> CountedLists { viewModel.lists["c1"]! }

    private func isOn(_ viewModel: FriendsViewModel, _ name: String = "Ours") -> Bool? {
        lists(viewModel).lists?.first { $0.name == name }.map(lists(viewModel).isOn)
    }
    private func ids(_ viewModel: FriendsViewModel) -> [Int]? { viewModel.shared.movies?.map(\.movie.tmdbId) }

    // MARK: - Asking once

    func testAsksUntilTheyAnswerAndThenNeverAgain() async {
        var viewModel = await launch()
        XCTAssertTrue(lists(viewModel).shouldAsk)
        viewModel = await launch()
        XCTAssertTrue(lists(viewModel).shouldAsk, "Not answered yet")

        lists(viewModel).answer()
        XCTAssertFalse(lists(viewModel).shouldAsk)
        XCTAssertTrue(lists(viewModel).hasListsOff)
        viewModel = await launch()
        XCTAssertFalse(lists(viewModel).shouldAsk)

        // Turning a list on and off again is an answer too.
        CountedLists.forget(in: defaults)
        viewModel = await launch()
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        await viewModel.setCounts(false, for: "id-Ours", in: "c1")
        XCTAssertFalse(lists(viewModel).shouldAsk)
        viewModel = await launch()
        XCTAssertFalse(lists(viewModel).shouldAsk)
    }

    func testDoesNotAskWithoutSharedListsWithOneOnOrWhenTheyAreNotKnown() async {
        server.lists = []
        var viewModel = await launch()
        XCTAssertFalse(lists(viewModel).shouldAsk)
        XCTAssertFalse(lists(viewModel).hasListsOff)

        server.lists = [("Ours", true)]
        viewModel = await launch()
        XCTAssertFalse(lists(viewModel).shouldAsk)

        CountedLists.forget(in: defaults)
        server.lists = [("Ours", false)]
        server.refusals["GET /circles/c1/lists"] = (500, "{}")
        viewModel = await launch()
        XCTAssertFalse(lists(viewModel).shouldAsk)
        XCTAssertNil(viewModel.errorMessage, "The rest of the tab still works")
        XCTAssertEqual(ids(viewModel), [1])
    }

    func testAnotherAccountAndAnotherCircleAskAgain() async {
        let viewModel = await launch()
        lists(viewModel).answer()

        viewModel.clear()
        XCTAssertTrue(viewModel.lists.isEmpty)
        server.you = "Sam"
        await viewModel.load()
        XCTAssertTrue(lists(viewModel).shouldAsk)

        viewModel.clear()
        server.you = "Ana"
        await viewModel.load()
        XCTAssertFalse(lists(viewModel).shouldAsk, "They answered before signing out")

        await viewModel.leave("c1")
        XCTAssertTrue(viewModel.lists.isEmpty)
        server.members = ["Ana", "Sam"]
        await viewModel.load()
        XCTAssertTrue(lists(viewModel).shouldAsk, "Leaving forgets the answer")
    }

    // MARK: - Turning a list on and off

    func testMoviesFollowTheSwitchWithoutBeingMarkedNew() async {
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(server.bodies.first { $0["counts"] != nil }, ["counts": "true"])
        XCTAssertEqual(isOn(viewModel), true)
        XCTAssertEqual(isOn(viewModel, "Horror"), false)
        XCTAssertEqual(ids(viewModel), [1, 2])
        XCTAssertEqual(viewModel.shared.newIds, [])

        server.movies[3] = ["Sam"]
        await viewModel.load()
        XCTAssertEqual(viewModel.shared.newIds, [3], "A friend’s doing is still new")

        await viewModel.setCounts(false, for: "id-Ours", in: "c1")
        XCTAssertEqual(ids(viewModel), [1, 3])
        viewModel.shared.setLooking(false)
        XCTAssertFalse(viewModel.shared.hasNew)
    }

    func testMoviesAreNotNewWhenTheyOnlyLoadLater() async {
        let viewModel = await launch()
        viewModel.shared.setLooking(true)
        server.refusals["GET /movies-by-circle"] = (500, "{}")
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(isOn(viewModel), true)

        server.refusals = [:]
        await viewModel.load()
        XCTAssertEqual(ids(viewModel), [1, 2])
        XCTAssertEqual(viewModel.shared.newIds, [])
    }

    func testAFailedSaveGoesBackAndSaysSo() async {
        let viewModel = await launch()
        server.refusals["PUT /circles/c1/lists/id-Ours"] = (503, FakeCircleServer.refusal("try_again"))
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertEqual(lists(viewModel).errorMessage, CountedLists.saveFailedMessage)
        XCTAssertTrue(lists(viewModel).shouldAsk, "Nothing was chosen")

        server.refusals = [:]
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(isOn(viewModel), true)
        XCTAssertNil(lists(viewModel).errorMessage)
    }

    func testOfflineGoesBackEvenWhenNothingCanBeRead() async {
        let viewModel = await launch()
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertEqual(lists(viewModel).errorMessage, CountedLists.saveFailedMessage)
    }

    func testALostReplyShowsWhatTheServerHas() async {
        let viewModel = await launch()
        server.lostReplies = ["PUT /circles/c1/lists/id-Ours"]
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(isOn(viewModel), true, "It worked after all")
        XCTAssertNil(lists(viewModel).errorMessage)

        server.refusals["GET /circles/c1/lists"] = (500, "{}")
        await viewModel.setCounts(false, for: "id-Ours", in: "c1")
        XCTAssertNil(lists(viewModel).lists, "Either could be true, so no switch shows")
        XCTAssertTrue(lists(viewModel).loadFailed)

        server.refusals = [:]
        await lists(viewModel).load()
        XCTAssertEqual(isOn(viewModel), false)
        XCTAssertFalse(lists(viewModel).loadFailed)

        server.refusals["GET /circles/c1/lists"] = (500, "{}")
        await lists(viewModel).load()
        XCTAssertNil(lists(viewModel).lists, "A failed reload shows no switches either")
    }

    func testAListTheyLeftElsewhereGoes() async {
        let viewModel = await launch()
        server.refusals["PUT /circles/c1/lists/id-Ours"] = (404, FakeCircleServer.refusal("list_not_found"))
        server.lists = [("Horror", false)]
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertNil(isOn(viewModel))
        XCTAssertEqual(lists(viewModel).errorMessage, "You’re no longer on Ours.")
    }

    func testBeingOutOfTheCircleClosesTheScreen() async {
        let viewModel = await launch()
        server.refusals["PUT /circles/c1/lists/id-Ours"] = (403, FakeCircleServer.refusal("access_denied"))
        server.members = nil
        await viewModel.setCounts(true, for: "id-Ours", in: "c1")
        XCTAssertEqual(viewModel.state, .noCircle)
        XCTAssertTrue(viewModel.lists.isEmpty)
    }

    func testTheLastOfSeveralQuickTapsWins() async {
        let viewModel = await launch()
        async let first: Void = viewModel.setCounts(true, for: "id-Ours", in: "c1")
        async let second: Void = viewModel.setCounts(true, for: "id-Horror", in: "c1")
        async let third: Void = viewModel.setCounts(false, for: "id-Ours", in: "c1")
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
}
