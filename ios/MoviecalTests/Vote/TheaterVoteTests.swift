import SwiftUI
import XCTest
@testable import Moviecal

/// A vote for a theater, where movies leave it as their last showings start.
@MainActor
final class TheaterVoteTests: XCTestCase {
    private var server: FakeVoteServer!
    private var now = FakeVoteServer.evening

    override func setUp() {
        super.setUp()
        server = FakeVoteServer()
        server.batch = 3
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func makeVote() async -> TonightsVote {
        let tonight = server.makeVote(now: { [unowned self] in now })
        await tonight.load()
        return tonight
    }

    private func opened() async -> TonightsVote {
        server.theaterZip = "72712"
        server.open()
        return await makeVote()
    }

    private func start(_ tonight: TonightsVote, onOnePhone: Bool = false, near zip: String? = "72712") async {
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: onOnePhone, near: zip)
    }

    private func pass(minutes: Double, in tonight: TonightsVote) {
        now += minutes * 60
        tonight.leaveOutStarted()
    }

    private func titles(_ tonight: TonightsVote) -> [String] { tonight.movies.map(\.movie.title) }

    // MARK: - Starting

    func testStartingSendsThePlaceAndTheDayOrThatItIsAtHome() async {
        for onOnePhone in [false, true] {
            let tonight = await makeVote()
            await start(tonight, onOnePhone: onOnePhone)
            XCTAssertEqual(server.asked["place"] as? String, "theater")
            XCTAssertEqual(server.asked["zip"] as? String, "72712")
            XCTAssertEqual(server.asked["date"] as? String, WatchlistArrangement.day(now))
            XCTAssertEqual(tonight.area.text, "At a theater near 72712")
            XCTAssertEqual(tonight.credits.map(\.name), ["API Cinéma"])
            await tonight.startOver()

            await start(tonight, onOnePhone: onOnePhone, near: nil)
            XCTAssertEqual(server.asked["place"] as? String, "home")
            XCTAssertNil(server.asked["zip"])
            XCTAssertNil(server.asked["date"])
            XCTAssertEqual(tonight.area, .home)
            XCTAssertNil(tonight.nextStart)
            pass(minutes: 600, in: tonight)
            XCTAssertEqual(tonight.movies.count, 3, "Nothing runs out at home")
            await tonight.startOver()
            now = FakeVoteServer.evening
        }
    }

    func testEachRefusalSaysWhyAndStartsNothing() async {
        let texts = [
            (400, "unknown_zip", "We don’t know ZIP code 72712"), (409, "nothing_playing", "tonight near 72712"),
            (429, "too_many_lookups", "January 2"), (503, "showtimes_limit_reached", "January 2"),
            (503, "showtimes_busy", "Wait a few minutes"), (503, "showtimes_unavailable", "can’t be checked"),
        ]
        server.resetsAt = "2027-01-02T18:00:00.000Z"
        let tonight = await makeVote()
        for (index, (status, code, text)) in texts.enumerated() {
            server.failures = [index + 1: (status, code)]
            await start(tonight, onOnePhone: index % 2 == 1)
            XCTAssertEqual(tonight.message?.contains(text), true, "\(code): \(tonight.message ?? "")")
            XCTAssertEqual(tonight.isNothingPlaying, code == "nothing_playing")
            XCTAssertEqual(tonight.step, .setUp)
        }
    }

    /// The page itself, because Siri can ask while it's already open.
    func testWhatSiriWasAskedForIsChosenOnThePage() async throws {
        let tonight = await makeVote()
        let place = TheaterPlaceTests.makePlace(home: "72712")
        tonight.placeAsked = .home
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: VoteSetUpView(tonight: tonight, place: place))
        window.isHidden = false
        defer { window.isHidden = true }
        func wait(until isDone: () -> Bool) async throws {
            for _ in 0..<500 where !isDone() { try await Task.sleep(for: .milliseconds(10)) }
        }
        try await wait { tonight.placeAsked == nil }
        XCTAssertNil(tonight.placeAsked, "The page took it")
        XCTAssertNil(place.zip, "At home, no ZIP code is read")

        tonight.placeAsked = .theater
        try await wait { place.zip != nil }
        XCTAssertNil(tonight.placeAsked)
        XCTAssertEqual(place.zip, "72712", "Only the choice for a theater reads the home ZIP code")
        XCTAssertEqual(tonight.step, .setUp)
        XCTAssertEqual(server.changes, [], "Nothing starts")
    }

    // MARK: - Running out

    func testAMovieLeavesWhenItsLastShowingStarts() async {
        let tonight = await opened()
        XCTAssertEqual(titles(tonight), ["Heat", "Alien", "Dune"])
        XCTAssertEqual(tonight.movies[0].timesText(on: tonight.area.day), "Tonight 7:10 PM, 8:30 PM, 9:45 PM")
        XCTAssertEqual(tonight.nextStart, now + 10 * 60)

        pass(minutes: 30, in: tonight)
        XCTAssertEqual(titles(tonight), ["Heat", "Alien"])
        XCTAssertEqual(tonight.movies[0].timesText(on: tonight.area.day), "Tonight 8:30 PM, 9:45 PM")
        XCTAssertEqual(tonight.ranOutText, "1 movie left out: its last showing has started.")

        await tonight.load()
        XCTAssertEqual(titles(tonight), ["Heat", "Alien"], "Also when the server still has it")
        XCTAssertEqual(tonight.ranOutText, "1 movie left out: its last showing has started.")
    }

    func testItWaitsForTheNextStart() async {
        let tonight = await opened()
        now += 30 * 60 - 0.05
        let task = Task { await tonight.waitForNextStart() }
        // Past showings go first, and then the one about to start.
        await task.value
        now += 1
        await tonight.waitForNextStart()
        XCTAssertEqual(titles(tonight), ["Heat", "Alien"])
    }

    func testTheOnlyMovieLeftToAnswerRunningOutFinishesTheVote() async {
        let tonight = await opened()
        [VoteAnswer.yes, .fine].forEach(tonight.answer)
        await tonight.saving?.value
        XCTAssertEqual(server.finished, [])

        server.before = [2: { [unowned self] in server.dropOffered(2) }]
        pass(minutes: 30, in: tonight)
        await tonight.saving?.value
        XCTAssertEqual(tonight.step, .waiting)
        XCTAssertEqual(server.finished, ["me"])
    }

    func testTheResultLeavesItOutAlsoWhenItWasTheBestOrThePick() async throws {
        let tonight = await opened()
        server.finish("sam", ["fine", "no", "yes"])
        [VoteAnswer.yes, .yes, .yes].forEach(tonight.answer)
        await tonight.saving?.value
        guard case .result(let before) = tonight.step else { return XCTFail("No result") }
        XCTAssertEqual(before.suitable.map(\.tmdbId), [2, 0])
        await tonight.choose(2)
        XCTAssertEqual(tonight.banner?.detail, "You picked it\nNext: 7:30 PM · Grand Cinema, 4 mi")
        XCTAssertEqual(tonight.banner?.credits, ["API Cinéma"])

        pass(minutes: 30, in: tonight)
        guard case .result(let after) = tonight.step else { return XCTFail("No result") }
        XCTAssertEqual(after.suitable.map(\.tmdbId), [0])
        XCTAssertEqual(tonight.banner?.detail, "You picked it")

        let sent = server.changes
        await tonight.choose(2)
        XCTAssertEqual(server.changes, sent)
        XCTAssertEqual(tonight.message, "That movie’s last showing has started. Choose another one.")
    }

    func testWhenEverythingRanOutItDoesNotSayThatNothingSuits() async {
        let tonight = await opened()
        server.finish("sam", ["yes", "yes", "yes"])
        [VoteAnswer.yes, .yes, .yes].forEach(tonight.answer)
        await tonight.saving?.value
        pass(minutes: 200, in: tonight)
        XCTAssertEqual(tonight.vote?.result?.nothingSuitsEveryone, true)
        XCTAssertEqual(tonight.step, .ranOut)
        XCTAssertTrue(tonight.isFollowing)
        XCTAssertEqual(tonight.banner?.detail, "Every movie’s last showing has started")
    }

    func testCrossingOutGoesOnWithoutIt() async throws {
        let tonight = await opened()
        server.finish("sam", ["yes", "yes", "yes"])
        [VoteAnswer.yes, .yes, .yes].forEach(tonight.answer)
        await tonight.saving?.value
        guard case .result(let result) = tonight.step else { return XCTFail("No result") }
        var crossing = try XCTUnwrap(
            CrossingOut(people: tonight.voters, movies: tonight.movies, result: result, first: 0)
        )
        var other = crossing
        crossing.crossOut(2)
        other.crossOut(0)

        pass(minutes: 30, in: tonight)
        crossing.keep(only: tonight.movies)
        XCTAssertEqual(crossing.left.map(\.id), [0, 1])
        XCTAssertEqual(crossing.person?.name, "Sam", "Still the same turn")
        other.keep(only: tonight.movies)
        XCTAssertEqual(other.last?.id, 1)
    }

    // MARK: - One phone

    func testOnOnePhoneTheTurnGoesOnAndNoAnswerIsSent() async {
        let tonight = await makeVote()
        await start(tonight, onOnePhone: true)
        tonight.takePhone()
        [VoteAnswer.yes, .fine].forEach(tonight.answer)
        pass(minutes: 30, in: tonight)
        guard case .handOver(let next) = tonight.step else { return XCTFail("Still Ana's turn") }
        XCTAssertEqual(next.name, "Sam")

        tonight.takePhone()
        [VoteAnswer.yes, .yes].forEach(tonight.answer)
        guard case .result(let result) = tonight.step else { return XCTFail("No result") }
        XCTAssertEqual(result.suitable.map(\.tmdbId), [0, 1])
        XCTAssertNotNil(tonight.ranOutText)

        await tonight.addMore()
        XCTAssertEqual(server.asked["offered"] as? [Int], [0, 1, 2], "Also the one that ran out")
        XCTAssertEqual(server.asked["zip"] as? String, "72712")
        XCTAssertEqual(server.changes, ["POST one-phone-vote", "POST one-phone-vote"])
        pass(minutes: 200, in: tonight)
        XCTAssertEqual(tonight.step, .ranOut)
    }

    // MARK: - Words

    func testWhatTheListSaysAndWhatSomeoneNotAskedSees() async {
        let tonight = await opened()
        XCTAssertEqual(tonight.banner?.title, "Pick for Tonight at a Theater")

        server.people.append(("jo", "Jo"))
        server.open(["sam", "jo"])
        await tonight.load()
        XCTAssertEqual(tonight.step, .notAsked)
        XCTAssertEqual(tonight.area, .theater(zip: nil, day: nil))
        XCTAssertEqual(tonight.area.text, "At a theater")

        server.theaterZip = nil
        server.open()
        await tonight.load()
        XCTAssertEqual(tonight.banner?.title, "Pick for Tonight at Home")
    }

    func testTimesAreGroupedByTheaterNearestFirst() async throws {
        let tonight = await opened()
        let showings = try XCTUnwrap(tonight.movies.first?.showings)
        let theaters = VoteShowing.theaters(showings)
        XCTAssertEqual(theaters.map(\.name), ["Grand Cinema", "Plaza 12"])
        XCTAssertEqual(theaters.map(\.showings.count), [2, 1])
        XCTAssertNotNil(theaters[0].showings[0].bookingLink)
        XCTAssertEqual(showings[0].text(on: "2026-12-31", inWords: true), "7:10 PM at Grand Cinema, 4 miles away")
    }
}
