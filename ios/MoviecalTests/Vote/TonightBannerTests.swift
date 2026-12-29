import XCTest
@testable import Moviecal

/// The list's row for tonight's vote, and the way in from elsewhere.
@MainActor
final class TonightBannerTests: XCTestCase {
    private var server: FakeVoteServer!

    override func setUp() {
        super.setUp()
        server = FakeVoteServer()
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    func testWhatTheListSays() async {
        server.people = [("me", "Ana")]
        let tonight = server.makeVote()
        await tonight.load()
        XCTAssertNil(tonight.banner, "Nobody to vote with")

        server.people = [("me", "Ana"), ("sam", "Sam"), ("jo", nil)]
        await tonight.load()
        XCTAssertEqual(tonight.banner, TonightBanner(detail: "Vote on what to watch"))
        server.open(["me", "sam", "jo"])
        await tonight.load()
        XCTAssertEqual(tonight.banner?.detail, "A vote is open")
        server.finish("sam", ["yes", "yes"])
        server.finish("jo", ["yes", "yes"])
        await tonight.load()
        XCTAssertEqual(tonight.banner?.detail, "Sam and one other person are waiting for you")

        server.open()
        await tonight.load()
        tonight.answer(.yes)
        tonight.answer(.yes)
        await tonight.saving?.value
        XCTAssertEqual(tonight.banner?.detail, "Waiting for Sam")
        server.finish("sam", ["yes", "yes"])
        await tonight.load()
        XCTAssertEqual(tonight.banner?.detail, "Everyone has voted. See the result.")
        await tonight.choose(0)
        XCTAssertEqual(tonight.banner?.title, "Tonight: Heat")
        XCTAssertEqual(tonight.banner?.detail, "You picked it")

        server.open(["sam", "jo"])
        await tonight.load()
        XCTAssertEqual(tonight.banner?.detail, "Sam and one other person are voting")
        server.isGone = true
        await tonight.load()
        XCTAssertNil(tonight.banner)
    }

    func testOnlySharedListsHaveAVoteAndEachKeepsItsOwn() {
        let votes = TonightsVotes(apiClient: FakeImportServer.makeClient())
        func list(_ id: String, _ kind: WatchlistSummary.Kind) -> WatchlistSummary {
            WatchlistSummary(id: id, kind: kind, name: id, ownerUserId: "u", role: .owner, canEdit: true)
        }
        XCTAssertNil(votes.vote(on: list("mine", .personal)))
        let first = votes.vote(on: list("s1", .shared))
        XCTAssertNotNil(first)
        XCTAssertTrue(first === votes.vote(on: list("s1", .shared).named("Renamed")))
        XCTAssertFalse(first === votes.vote(on: list("s2", .shared)))

        let navigator = AppNavigator()
        navigator.tab = .search
        navigator.isShowingSettings = true
        navigator.openVote(on: list("s1", .shared))
        XCTAssertEqual(navigator.tab, .watchlist)
        XCTAssertEqual(navigator.watchlistPath.count, 2, "The list is behind the vote")
        XCTAssertFalse(navigator.isShowingSettings)
    }

    // MARK: - Another account, and a vote replaced meanwhile

    func testAnswersNeverGoOutAsTheNextPerson() async {
        server.open()
        server.start()
        let votes = TonightsVotes(apiClient: FakeImportServer.makeClient())
        let list = WatchlistSummary(id: "s1", kind: .shared, name: "s1", ownerUserId: "u", role: .owner, canEdit: true)
        let first = votes.vote(on: list)!
        await first.load()
        server.failures = [1: (0, "")]
        first.answer(.no)
        let deadline = Date().addingTimeInterval(10)
        while !first.cantSave, Date() < deadline { await Task.yield() }
        XCTAssertTrue(first.cantSave, "One answer is waiting to be sent")

        let saving = first.saving
        votes.clear()
        await saving?.value
        first.answer(.yes)
        await first.load()
        await first.choose(0)
        XCTAssertEqual(server.changes.count, 1, "Only the try before the switch")
        XCTAssertEqual(server.answers["me"] ?? [:], [:])

        let second = votes.vote(on: list)!
        XCTAssertFalse(first === second)
        XCTAssertEqual(votes.account, 1)
        await second.load()
        second.answer(.fine)
        await second.saving?.value
        XCTAssertEqual(server.answers["me"], [0: "fine"])
    }

    func testAVoteReplacedWhileSavingSaysSo() async {
        server.open()
        let tonight = server.makeVote()
        await tonight.load()
        server.failures = [1: (0, "")]
        tonight.answer(.yes)
        let deadline = Date().addingTimeInterval(10)
        while !tonight.cantSave, Date() < deadline { await Task.yield() }
        server.open()
        await tonight.load()
        await tonight.saving?.value
        XCTAssertEqual(tonight.message, "That vote is over, and there’s a new one.")
        XCTAssertEqual(tonight.vote?.id, "v2")
        XCTAssertEqual(server.answers["me"] ?? [:], [:], "The old answer isn't put in the new vote")
    }

    func testAMissingNameDoesNotBlameTheConnection() async {
        let tonight = server.makeVote()
        await tonight.load()
        server.failures = [1: (409, "name_required")]
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: false)
        XCTAssertEqual(tonight.message, "Choose the name others see first, then try again.")
    }
}
