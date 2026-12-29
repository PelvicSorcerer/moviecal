import SwiftUI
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
        XCTAssertEqual(tonight.banner?.isOffer, true, "A button beside the sort menu")
        server.open(["me", "sam", "jo"])
        await tonight.load()
        XCTAssertEqual(tonight.banner?.detail, "A vote is open")
        XCTAssertEqual(tonight.banner?.isOffer, false, "The full row")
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
        XCTAssertEqual(tonight.banner?.isOffer, false, "The full row")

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

    // MARK: - From a notification

    func testATappedNotificationOpensTheVoteOrSaysWhyNot() async {
        server.start()
        let votes = TonightsVotes(apiClient: FakeImportServer.makeClient())
        let navigator = AppNavigator()
        let list = WatchlistSummary(
            id: server.listId, kind: .shared, name: "Movie Night", ownerUserId: "u", role: .editor, canEdit: true
        )
        func open(_ id: String = "v1") async -> VoteNotice.Problem? {
            let notice = VoteNotice(voteId: id, listId: server.listId)
            navigator.openVote(from: notice)
            return await notice.open(apiClient: FakeImportServer.makeClient(), votes: votes, navigator: navigator)
        }

        server.open()
        var problem = await open()
        XCTAssertNil(problem)
        XCTAssertEqual(navigator.watchlistPath.count, 2, "The vote, over its list")
        XCTAssertNil(votes.vote(on: list)?.message)
        XCTAssertFalse(navigator.isShowingVoteOver)

        server.open()
        problem = await open()
        XCTAssertNil(problem)
        XCTAssertEqual(navigator.watchlistPath.count, 2)
        XCTAssertEqual(votes.vote(on: list)?.message, "That vote is over, and there’s a new one.")

        for voters in [nil, ["sam", "jo"]] {
            if let voters { server.open(voters) } else { server.end() }
            navigator.isShowingVoteOver = false
            problem = await open()
            XCTAssertNil(problem)
            XCTAssertEqual(navigator.watchlistPath, NavigationPath([list]))
            XCTAssertTrue(navigator.isShowingVoteOver)
        }

        server.isGone = true
        problem = await open()
        XCTAssertEqual(problem, .listGone)
        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        problem = await open()
        XCTAssertEqual(problem, .failed)
        XCTAssertEqual(navigator.watchlistPath.count, 1, "The page that says so")
    }

    // MARK: - A vote on one phone

    private var now = Date(timeIntervalSince1970: 0)

    /// One where everyone but the last has answered, or everyone.
    private func passAround(isFinished: Bool) async -> TonightsVote {
        let tonight = server.makeVote(now: { [unowned self] in now })
        await tonight.load()
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: true)
        for _ in 0..<(isFinished ? 2 : 1) {
            tonight.takePhone()
            tonight.answer(.yes)
            tonight.answer(.yes)
        }
        return tonight
    }

    func testAFinishedVoteOnOnePhoneShowsThePickAndGivesWayToANewVote() async {
        let tonight = await passAround(isFinished: true)
        XCTAssertEqual(tonight.banner?.detail, "Everyone has voted. See the result.")
        await tonight.choose(0)
        await tonight.load()
        XCTAssertEqual(tonight.banner, TonightBanner(pick: tonight.pick?.movie, detail: "You picked it"))
        XCTAssertNotNil(tonight.onePhone, "The result stays until something replaces it")

        server.open()
        await tonight.load()
        XCTAssertNil(tonight.onePhone)
        XCTAssertEqual(tonight.banner?.detail, "A vote is open")
        XCTAssertEqual(tonight.message, "That vote is over, and there’s a new one.")
    }

    func testAVoteStillGoingAroundGivesWayOnlyToATapOnANotification() async {
        let tonight = await passAround(isFinished: false)
        server.open()
        await tonight.load()
        XCTAssertEqual(tonight.banner?.detail, "You’re voting on this phone")
        XCTAssertEqual(tonight.banner?.isOffer, false)
        tonight.openedFromNotice(isAnother: false)
        XCTAssertEqual(tonight.banner?.detail, "A vote is open")
    }

    func testAVoteOnOnePhoneIsOverAfterTwelveHours() async {
        for isFinished in [true, false] {
            let tonight = await passAround(isFinished: isFinished)
            now += 12 * 60 * 60 - 1
            await tonight.load()
            XCTAssertNotNil(tonight.onePhone)
            now += 1
            await tonight.load()
            XCTAssertNil(tonight.onePhone)
            XCTAssertEqual(tonight.step, .setUp)
            XCTAssertEqual(tonight.message, "That vote is over.")
        }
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

    func testANewVoteDoesNotLookLikeTheOneThatIsOver() async {
        server.open()
        let tonight = server.makeVote()
        await tonight.load()
        server.end()
        await tonight.load()
        XCTAssertEqual(tonight.message, "That vote is over.")
        server.open()
        await tonight.load()
        XCTAssertEqual(tonight.message, "That vote is over, and there’s a new one.")
    }

    func testAMissingNameDoesNotBlameTheConnection() async {
        let tonight = server.makeVote()
        await tonight.load()
        server.failures = [1: (409, "name_required")]
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: false)
        XCTAssertEqual(tonight.message, "Choose the name others see first, then try again.")
    }
}
