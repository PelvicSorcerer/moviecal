import XCTest
@testable import Moviecal

/// The turns of crossing movies out, up to the pick.
@MainActor
final class CrossingOutTests: XCTestCase {
    private let names = ["Ana", "Sam", "Jo", "Kim"]

    /// With `count` movies that suit everyone, and one that doesn't.
    private func make(people: Int, movies count: Int, first: Int? = 0) -> CrossingOut? {
        let movies = (0...count).map { id in
            OfferedMovie(
                movie: Movie(id: id, tmdbId: id, title: "Movie \(id)", releaseDate: nil, posterPath: nil, overview: nil),
                runtimeMinutes: nil, genres: [], place: nil
            )
        }
        // Best first is the other way around than offered.
        let totals = movies.reversed().map {
            VoteResult.Total(tmdbId: $0.id, yes: people - ($0.id == 0 ? 1 : 0), fine: 0, no: $0.id == 0 ? 1 : 0)
        }
        return CrossingOut(
            people: names.prefix(people).map { VotePerson(id: $0, name: $0, isYou: $0 == "Ana") },
            movies: movies, result: VoteResult(nothingSuitsEveryone: count == 0, movies: totals), first: first
        )
    }

    /// Crosses out the first one left until it is over. Returns whose turns they were.
    private func finish(_ crossing: inout CrossingOut) -> [String] {
        var turns: [String] = []
        while let person = crossing.person, turns.count < 10 {
            turns.append(person.id)
            crossing.crossOut(crossing.left[0].id)
        }
        return turns
    }

    func testEveryoneCrossesOutOneAndOneMovieIsLeft() throws {
        for people in 2...4 {
            for first in 0..<people {
                var crossing = try XCTUnwrap(make(people: people, movies: 8, first: first))
                XCTAssertEqual(crossing.entries.map(\.id), Array((8 - people...8).reversed()), "The best ones")

                let turns = finish(&crossing)

                XCTAssertEqual(turns, (0..<people).map { names[(first + $0) % people] })
                XCTAssertEqual(crossing.last?.id, 8 - people)
                XCTAssertEqual(crossing.left.count, 1)
            }
        }
    }

    func testWithFewerMoviesItTakesAllThatSuitEveryone() throws {
        var crossing = try XCTUnwrap(make(people: 4, movies: 3))
        XCTAssertEqual(crossing.entries.map(\.id), [3, 2, 1])
        XCTAssertEqual(finish(&crossing), ["Ana", "Sam"])
        XCTAssertEqual(crossing.last?.id, 1)
    }

    func testThereIsNothingToCrossOutWithOneMovieOrNone() {
        XCTAssertNil(make(people: 2, movies: 1))
        XCTAssertNil(make(people: 2, movies: 0))
        XCTAssertNotNil(make(people: 2, movies: 2))
    }

    func testAnyoneCanStart() {
        let starters = Set((0..<200).compactMap { _ in make(people: 3, movies: 8, first: nil)?.person?.id })
        XCTAssertEqual(starters, ["Ana", "Sam", "Jo"])
    }

    func testUndoGivesThatPersonTheirTurnAgain() throws {
        var crossing = try XCTUnwrap(make(people: 2, movies: 8))
        let start = crossing
        crossing.undo()
        XCTAssertEqual(crossing, start, "Nothing to undo yet")

        crossing.crossOut(8)
        crossing.crossOut(7)
        XCTAssertNil(crossing.person)
        crossing.undo()

        XCTAssertEqual(crossing.person?.id, "Sam")
        XCTAssertEqual(crossing.left.map(\.id), [7, 6])
        crossing.crossOut(6)
        XCTAssertEqual(crossing.last?.id, 7)
    }

    func testOnlyAMovieThatIsLeftCanBeCrossedOutAndTheLastOneStays() throws {
        var crossing = try XCTUnwrap(make(people: 2, movies: 8))
        crossing.crossOut(8)
        // A second tap on the same movie doesn't take the next person's turn.
        crossing.crossOut(8)
        crossing.crossOut(1)
        XCTAssertEqual(crossing.person?.id, "Sam")

        crossing.crossOut(7)
        crossing.crossOut(6)
        XCTAssertEqual(crossing.crossedOut, [8, 7])
        XCTAssertEqual(crossing.last?.id, 6)
    }

    func testTheWordsSayWhoseTurnItIsAndWhatIsLeft() throws {
        var crossing = try XCTUnwrap(make(people: 2, movies: 8))
        XCTAssertEqual(crossing.title, "Ana, Cross One Out")
        XCTAssertEqual(crossing.detail, "3 movies left")

        crossing.crossOut(7)
        XCTAssertEqual(crossing.announcement, "Sam, cross one out. Left: Movie 8 and Movie 6.")

        crossing.crossOut(8)
        XCTAssertEqual(crossing.title, "Movie 6")
        XCTAssertEqual(crossing.announcement, "Movie 6 is the one left.")
    }

    func testNothingIsSentUntilTheLastOneIsPicked() async throws {
        let server = FakeVoteServer()
        defer { MockURLProtocol.requestHandler = nil }
        server.batch = 4
        server.open()
        server.finish("sam", ["yes", "yes", "yes", "yes"])
        let tonight = server.makeVote()
        await tonight.load()
        [VoteAnswer.yes, .yes, .yes, .yes].forEach(tonight.answer)
        await tonight.saving?.value
        guard case .result(let result) = tonight.step else { return XCTFail("No result") }
        let sent = server.changes

        var crossing = try XCTUnwrap(CrossingOut(people: tonight.voters, movies: tonight.movies, result: result))
        _ = finish(&crossing)
        XCTAssertEqual(server.changes, sent)
        XCTAssertNil(tonight.pick)

        await tonight.choose(try XCTUnwrap(crossing.last).id)
        XCTAssertEqual(tonight.pick?.movie.title, "Dune")
        XCTAssertEqual(tonight.step, .result(result))
    }
}
