import XCTest
@testable import Moviecal

/// Voting against a server that keeps the vote.
@MainActor
final class TonightsVoteTests: XCTestCase {
    private var server: FakeVoteServer!

    override func setUp() {
        super.setUp()
        server = FakeVoteServer()
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    /// The vote after loading, with one open unless told otherwise.
    private func opened(voting: Bool = true) async -> TonightsVote {
        if voting { server.open() }
        let tonight = server.makeVote()
        await tonight.load()
        return tonight
    }

    /// The movie on screen, or the name of the step.
    private func screen(_ tonight: TonightsVote) -> String {
        switch tonight.step {
        case .movie(let ballot): ballot.current?.movie.title ?? "no movie"
        case .handOver(let person): "hand over to \(person.name ?? "someone")"
        case .result(let result): result.suitable.map { "\(server.titles[$0.tmdbId]): \($0.text)" }.joined(separator: "; ")
        case let step: "\(step)"
        }
    }

    private func give(_ answers: VoteAnswer..., to tonight: TonightsVote) async {
        answers.forEach(tonight.answer)
        await tonight.saving?.value
    }

    // MARK: - Starting

    func testTheFirstTimeItAsksForANameAndThenWhoIsWatching() async {
        server.people = [("me", nil), ("sam", nil), ("jo", "Jo")]
        let tonight = await opened(voting: false)
        XCTAssertEqual(tonight.step, .name)

        await tonight.setName("Ana")
        XCTAssertEqual(tonight.step, .setUp)
        XCTAssertEqual(tonight.people.map(\.name), ["Ana", nil, "Jo"])

        await tonight.start(with: tonight.people.filter { $0.id == "sam" }, onOnePhone: false)
        XCTAssertEqual(screen(tonight), "Heat")
        XCTAssertEqual(server.voters, ["me", "sam"])
        XCTAssertNil(tonight.message)
    }

    func testStartingWhileAVoteIsOpenOpensThatOne() async {
        let tonight = await opened(voting: false)
        server.open()
        server.finish("sam", ["yes", "yes"])

        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: false)

        XCTAssertEqual(screen(tonight), "Heat")
        XCTAssertNotNil(tonight.message)
        XCTAssertEqual(server.finished, ["sam"])
    }

    func testStartingWithNothingToOfferSaysSo() async {
        server.failures = [1: (409, "no_movies")]
        let tonight = await opened(voting: false)

        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: false)

        XCTAssertEqual(tonight.step, .setUp)
        XCTAssertEqual(tonight.message?.contains("nothing here to vote on"), true)
    }

    func testSomeoneWhoWasNotAskedSeesOnlyThatAVoteIsOpen() async {
        server.people = [("me", nil), ("sam", "Sam"), ("jo", "Jo")]
        server.open(["sam", "jo"])
        let tonight = server.makeVote()
        await tonight.load()

        XCTAssertEqual(tonight.step, .notAsked)
        XCTAssertFalse(tonight.canStartOver)
        XCTAssertTrue(tonight.isFollowing)
    }

    // MARK: - Answering

    func testAnsweringEverythingWaitsWithoutAResult() async {
        let tonight = await opened()
        await give(.yes, .fine, to: tonight)

        XCTAssertEqual(tonight.step, .waiting)
        XCTAssertNil(tonight.vote?.result)
        XCTAssertEqual(server.answers["me"], [0: "yes", 1: "fine"])
        XCTAssertEqual(server.changes.last, "PUT vote/v1/finish")

        server.finish("sam", ["yes", "yes"])
        await tonight.load()
        XCTAssertEqual(screen(tonight), "Heat: You both said yes; Alien: One yes, one fine with it")
    }

    func testQuickChangesAreSentOneAfterAnotherAndTheLastOneStays() async {
        let tonight = await opened()
        for answer in [VoteAnswer.yes, .no, .yes] {
            tonight.answer(answer)
            tonight.goBack()
            // Lets the first request leave before the next tap.
            await Task.yield()
        }
        await tonight.saving?.value

        XCTAssertEqual(server.answers["me"], [0: "yes"])
        XCTAssertEqual(screen(tonight), "Heat")
    }

    func testAnAnswerChangedWhileItIsBeingSavedGoesNext() async {
        let tonight = await opened()
        server.before = [1: { DispatchQueue.main.sync { tonight.goBack(); tonight.answer(.no) } }]
        await give(.yes, to: tonight)

        XCTAssertEqual(server.changes, ["PUT vote/v1/answers 0=yes", "PUT vote/v1/answers 0=no"])
        XCTAssertEqual(server.answers["me"], [0: "no"])
        XCTAssertEqual(screen(tonight), "Alien")
    }

    func testGoingBackShowsTheAnswerAndThenGoesOnWhereThePersonWas() async {
        server.batch = 4
        let tonight = await opened()
        await give(.yes, .no, to: tonight)
        XCTAssertEqual(screen(tonight), "Dune")

        tonight.goBack()
        tonight.goBack()
        XCTAssertEqual(screen(tonight), "Heat")
        guard case .movie(let ballot) = tonight.step else { return XCTFail("No movie") }
        XCTAssertEqual(ballot.answers[0], .yes)
        XCTAssertNil(ballot.previous)

        await give(.fine, to: tonight)
        XCTAssertEqual(screen(tonight), "Dune")
        XCTAssertEqual(server.answers["me"], [0: "fine", 1: "no"])
    }

    func testAnswersCanChangeWhileWaiting() async {
        let tonight = await opened()
        await give(.yes, .yes, to: tonight)

        tonight.goBack()
        XCTAssertEqual(screen(tonight), "Alien")
        await give(.no, to: tonight)

        XCTAssertEqual(tonight.step, .waiting)
        XCTAssertEqual(server.answers["me"], [0: "yes", 1: "no"])
    }

    func testComingBackGoesOnAtTheSameMovie() async {
        await give(.yes, to: await opened())

        let again = server.makeVote()
        XCTAssertEqual(again.step, .loading)
        await again.load()

        XCTAssertEqual(screen(again), "Alien")
    }

    func testAnAppClosedBeforeItSaidFinishedSaysSoTheNextTime() async {
        server.failures = [2: (0, "")]
        server.open()
        let first = server.makeVote(retryDelay: .seconds(60))
        await first.load()
        first.answer(.yes)
        first.answer(.yes)
        let deadline = Date().addingTimeInterval(10)
        while !first.cantSave, Date() < deadline { try? await Task.sleep(for: .milliseconds(5)) }
        first.saving?.cancel()
        server.failures = [:]
        XCTAssertEqual(server.finished, [])

        let again = server.makeVote()
        await again.load()
        await again.saving?.value

        XCTAssertEqual(again.step, .waiting)
        XCTAssertEqual(server.finished, ["me"])
    }

    // MARK: - When something goes wrong

    func testAnswersGivenOfflineAreKeptAndSentLater() async {
        for failure in [(0, ""), (500, ""), (503, "try_again")] {
            server = FakeVoteServer()
            let tonight = await opened()
            server.failures = [1: failure, 2: failure]
            server.before = [2: { DispatchQueue.main.sync { XCTAssertTrue(tonight.cantSave) } }]
            await give(.yes, .no, to: tonight)

            XCTAssertFalse(tonight.cantSave)
            XCTAssertEqual(tonight.step, .waiting)
            XCTAssertEqual(server.answers["me"], [0: "yes", 1: "no"])
        }
    }

    func testAChangeAfterEveryoneFinishedIsNotLostInSilence() async {
        let tonight = await opened()
        await give(.yes, .yes, to: tonight)
        tonight.goBack()
        server.finish("sam", ["yes", "yes"])
        await give(.no, to: tonight)

        XCTAssertEqual(screen(tonight), "Heat: You both said yes; Alien: You both said yes")
        XCTAssertEqual(tonight.message?.contains("wasn’t saved"), true)
    }

    func testAVoteThatEndedMeanwhileSaysSo() async {
        let tonight = await opened()
        server.end()
        await give(.yes, to: tonight)
        XCTAssertEqual(tonight.step, .setUp)
        XCTAssertEqual(tonight.message?.contains("wasn’t saved"), true)

        server.open()
        await tonight.load()
        server.open()
        await tonight.load()
        XCTAssertEqual(tonight.vote?.id, "v3")
        XCTAssertEqual(tonight.message?.contains("a new one"), true)
    }

    func testAListThatIsGoneAndAFailedLoad() async {
        server.isGone = true
        let gone = await opened()
        XCTAssertEqual(gone.step, .gone)

        MockURLProtocol.requestHandler = { _ in throw URLError(.notConnectedToInternet) }
        let failed = TonightsVote(listId: "s1", apiClient: FakeImportServer.makeClient())
        await failed.load()
        XCTAssertEqual(failed.step, .failed)
    }

    // MARK: - The result

    func testWhenNothingSuitsEveryoneMoreMoviesGoOn() async {
        let tonight = await opened()
        server.finish("sam", ["yes", "yes"])
        await give(.no, .no, to: tonight)
        XCTAssertEqual(tonight.vote?.result?.nothingSuitsEveryone, true)
        XCTAssertEqual(screen(tonight), "")

        await tonight.addMore()
        XCTAssertEqual(screen(tonight), "Dune")
        server.finish("sam", ["fine", "yes"])
        await give(.fine, .yes, to: tonight)
        XCTAssertEqual(screen(tonight), "Arrival: You both said yes; Dune: You’re both fine with it")

        await tonight.addMore()
        XCTAssertEqual(tonight.message, "There are no more movies on this list to vote on.")
        XCTAssertEqual(screen(tonight), "Arrival: You both said yes; Dune: You’re both fine with it")
    }

    func testWhenSomeoneElseAskedForMoreFirstItGoesOnWithThose() async {
        let tonight = await opened()
        server.finish("sam", ["no", "no"])
        await give(.yes, .yes, to: tonight)
        server.more()

        await tonight.addMore()

        XCTAssertEqual(screen(tonight), "Dune")
        XCTAssertEqual(server.offered, [0, 1, 2, 3])
    }

    func testPickingAndStartingOver() async {
        let tonight = await opened()
        server.finish("sam", ["yes", "yes"])
        await give(.yes, .yes, to: tonight)

        await tonight.choose(1)
        XCTAssertEqual(tonight.pick?.movie.title, "Alien")

        await tonight.startOver()
        XCTAssertEqual(tonight.step, .setUp)
        XCTAssertNil(tonight.message)
        XCTAssertNil(server.voteId)
        XCTAssertEqual(tonight.pick?.movie.title, "Alien", "It stays until the next vote starts")
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: false)
        XCTAssertNil(tonight.pick)
    }

    // MARK: - One phone

    func testThreePeopleOnOnePhoneSendNoAnswers() async {
        server.people = [("me", "Ana"), ("sam", "Sam"), ("jo", nil)]
        let tonight = await opened(voting: false)
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: true)

        for (name, answers) in [("Ana", [VoteAnswer.yes, .fine]), ("Sam", [.no, .yes]), ("someone", [.yes, .yes])] {
            XCTAssertEqual(screen(tonight), "hand over to \(name)")
            tonight.answer(.no)
            tonight.takePhone()
            guard case .movie(let ballot) = tonight.step else { return XCTFail("No movie") }
            XCTAssertEqual(ballot.answers, [:], "The person before isn't seen")
            answers.forEach(tonight.answer)
        }
        XCTAssertEqual(screen(tonight), "Alien: 2 yes, 1 fine with it")

        await tonight.addMore()
        XCTAssertEqual(screen(tonight), "hand over to Ana")
        tonight.takePhone()
        XCTAssertEqual(screen(tonight), "Dune")
        XCTAssertEqual(server.changes, ["POST one-phone-vote", "POST one-phone-vote"])

        await tonight.startOver()
        XCTAssertEqual(tonight.step, .setUp)
    }

    func testTheOnePhoneRankingIsTheServers() {
        let movies = (0..<4).map { id in
            OfferedMovie(
                movie: Movie(id: id, tmdbId: id, title: "\(id)", releaseDate: nil, posterPath: nil, overview: nil),
                runtimeMinutes: nil, genres: [], place: nil
            )
        }
        var vote = OnePhoneVote(people: ["a", "b"].map { VotePerson(id: $0, name: $0, isYou: $0 == "a") }, movies: movies)
        for answers in [[VoteAnswer.yes, .fine, .yes, .yes], [.no, .fine, .fine, .fine]] {
            vote.takePhone()
            answers.forEach { vote.answer($0) }
        }

        XCTAssertEqual(vote.result.movies.map(\.tmdbId), [2, 3, 1, 0])
        XCTAssertFalse(vote.result.nothingSuitsEveryone)
    }

    // MARK: - Words

    func testPlacesAndNames() async {
        server.place = #"{"order":"everyone","position":2}"#
        let tonight = await opened()
        XCTAssertEqual(tonight.movies.first?.place?.text, "2nd in Everyone’s order")
        XCTAssertEqual(OfferedMovie.Place(order: "list", position: 11).text, "11th in the List order")

        let people = ["Ana", nil, nil].enumerated().map { VotePerson(id: "\($0)", name: $1, isYou: false) }
        XCTAssertEqual(people.names, "Ana and 2 other people")
        XCTAssertEqual(Array(people.prefix(2)).names, "Ana and one other person")
    }
}
