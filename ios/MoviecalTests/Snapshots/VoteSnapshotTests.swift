import SwiftUI
import XCTest
@testable import Moviecal

/// Tonight's vote and the list's row for it. An extension, so the lane without a
/// simulator skips these with the other snapshots.
extension AppShellSnapshotTests {
    private func makeServer() -> FakeVoteServer {
        let server = FakeVoteServer()
        server.titles = ["The Night Train", "Paper Lanterns", "Harbor Lights", "Winter Lights"]
        server.batch = 4
        addTeardownBlock { MockURLProtocol.requestHandler = nil }
        return server
    }

    private func screen(_ tonight: TonightsVote) -> some View {
        NavigationStack {
            VoteContentView(tonight: tonight)
                .navigationTitle("Pick for Tonight")
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func large(_ view: some View, height: CGFloat, named name: String) {
        assertSnapshot(of: view.dynamicTypeSize(.accessibility5), named: name, size: CGSize(width: 390, height: height))
    }

    private func give(_ answers: [VoteAnswer], to tonight: TonightsVote) async {
        answers.forEach(tonight.answer)
        await tonight.saving?.value
    }

    func testVoteSetUpSnapshots() async {
        let server = makeServer()
        server.people = [("me", nil), ("sam", "Sam"), ("jo", nil)]
        let tonight = server.makeVote()
        await tonight.load()
        assertSnapshot(of: screen(tonight), named: "Vote-Name")

        await tonight.setName("Ana")
        assertSnapshot(of: screen(tonight), named: "Vote-Watching")
        large(screen(tonight), height: 2000, named: "Vote-Watching-LargeText")

        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: true)
        assertSnapshot(of: screen(tonight), named: "Vote-HandOver")
    }

    func testVoteMovieSnapshots() async {
        let server = makeServer()
        server.open()
        let tonight = server.makeVote(retryDelay: .seconds(600))
        await tonight.load()
        await give([.yes, .fine], to: tonight)
        assertSnapshot(of: screen(tonight), named: "Vote-Movie")
        assertSnapshot(of: screen(tonight).preferredColorScheme(.dark), named: "Vote-Movie-Dark")
        assertSnapshot(of: screen(tonight), named: "Vote-Movie-SmallPhone", size: CGSize(width: 375, height: 667))
        large(screen(tonight), height: 1500, named: "Vote-Movie-LargeText")

        server.failures = [server.changes.count + 1: (500, "")]
        tonight.goBack()
        tonight.answer(.no)
        tonight.goBack()
        let deadline = Date().addingTimeInterval(10)
        while !tonight.cantSave, Date() < deadline { await Task.yield() }
        assertSnapshot(of: screen(tonight), named: "Vote-Movie-NotSaved")
        tonight.stop()
    }

    func testVoteResultSnapshots() async {
        let server = makeServer()
        server.place = #"{"order":"everyone","position":2}"#
        server.open()
        let tonight = server.makeVote()
        await tonight.load()
        await give([.yes, .yes, .fine, .no], to: tonight)
        assertSnapshot(of: screen(tonight), named: "Vote-Waiting")

        server.finish("sam", ["fine", "yes", "fine", "yes"])
        await tonight.load()
        assertSnapshot(of: screen(tonight), named: "Vote-Result")
        await tonight.choose(1)
        assertSnapshot(of: screen(tonight), named: "Vote-Picked")
        large(screen(tonight), height: 2700, named: "Vote-Picked-LargeText")
    }

    func testVoteCrossingOutSnapshots() async throws {
        let server = makeServer()
        server.open()
        server.finish("sam", ["yes", "yes", "fine", "no"])
        let tonight = server.makeVote()
        await tonight.load()
        await give([.yes, .yes, .fine, .yes], to: tonight)
        let result = try XCTUnwrap(tonight.vote?.result)
        var crossing = try XCTUnwrap(
            CrossingOut(people: tonight.voters, movies: tonight.movies, result: result, first: 0)
        )
        func screen() -> some View {
            NavigationStack {
                VoteCrossingOutView(tonight: tonight, crossing: crossing, onChange: { _ in }, onClose: {})
                    .navigationTitle("Pick for Tonight")
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        assertSnapshot(of: screen(), named: "Vote-CrossOut-Start")
        crossing.crossOut(2)
        assertSnapshot(of: screen(), named: "Vote-CrossOut-Turn")
        assertSnapshot(of: screen().preferredColorScheme(.dark), named: "Vote-CrossOut-Turn-Dark")
        large(screen(), height: 2600, named: "Vote-CrossOut-Turn-LargeText")
        crossing.crossOut(1)
        assertSnapshot(of: screen(), named: "Vote-CrossOut-Last")
        large(screen(), height: 2600, named: "Vote-CrossOut-Last-LargeText")
    }

    /// At 7 PM, for a vote near 72712.
    private func makeTheater() -> (FakeVoteServer, TonightsVote) {
        let server = makeServer()
        server.theaterZip = "72712"
        server.open()
        return (server, server.makeVote(now: { FakeVoteServer.evening }))
    }

    func testVoteTheaterSetUpSnapshots() async {
        let server = makeServer()
        let tonight = server.makeVote()
        await tonight.load()
        let place = TheaterPlaceTests.makePlace(home: "72712")
        await place.begin()
        server.start()
        func setUp(_ place: TheaterPlace) -> some View {
            NavigationStack {
                VoteSetUpView(tonight: tonight, isAtTheater: true, place: place)
                    .navigationTitle("Pick for Tonight")
                    .navigationBarTitleDisplayMode(.inline)
            }
        }
        let tall = CGSize(width: 390, height: 1100)
        assertSnapshot(of: setUp(place), named: "Vote-Theater-SetUp", size: tall)
        large(setUp(place), height: 2700, named: "Vote-Theater-SetUp-LargeText")

        server.failures = [1: (409, "nothing_playing")]
        await tonight.start(with: tonight.people.filter { !$0.isYou }, onOnePhone: false, near: "72712")
        assertSnapshot(of: setUp(place), named: "Vote-Theater-NothingPlaying", size: tall)

        tonight.forgetMessage()
        let none = TheaterPlaceTests.makePlace(home: nil)
        await none.begin()
        server.start()
        assertSnapshot(of: setUp(none), named: "Vote-Theater-NoHomeZip", size: tall)
    }

    func testVoteTheaterSnapshots() async throws {
        let (server, tonight) = makeTheater()
        await tonight.load()
        assertSnapshot(of: screen(tonight), named: "Vote-Theater-Movie")
        large(screen(tonight), height: 1700, named: "Vote-Theater-Movie-LargeText")

        server.finish("sam", ["yes", "fine", "yes", "no"])
        server.dropOffered(2)
        server.ranOut = 1
        await tonight.load()
        await give([.yes, .yes, .yes], to: tonight)
        assertSnapshot(of: screen(tonight), named: "Vote-Theater-Result")
        large(screen(tonight), height: 2700, named: "Vote-Theater-Result-LargeText")
        assertSnapshot(
            of: VoteTimesView(tonight: tonight, movie: VoteTimes(id: 0, title: "The Night Train")),
            named: "Vote-Theater-Times"
        )

        server.times = [:]
        await tonight.load()
        assertSnapshot(of: screen(tonight), named: "Vote-Theater-RanOut")
    }

    func testVoteNothingSuitsSnapshot() async {
        let server = makeServer()
        server.open()
        server.finish("sam", ["no", "no", "yes", "yes"])
        let tonight = server.makeVote()
        await tonight.load()
        await give([.yes, .yes, .no, .no], to: tonight)
        assertSnapshot(of: screen(tonight), named: "Vote-NothingSuits")
    }

    func testListWithVoteSnapshots() async {
        let server = makeServer()
        server.open()
        server.finish("sam", ["yes", "yes", "yes", "yes"])
        let tonight = server.makeVote()
        await tonight.load()
        let list = WatchlistSummary(
            id: "s1", kind: .shared, name: "Movie Night", ownerUserId: "u", role: .editor, canEdit: true
        )
        let items = ["The Night Train", "Paper Lanterns"].enumerated().map { index, title in
            WatchlistItem(id: title, addedAt: "2026-12-0\(index + 1)T05:00:00.000Z", movie: Movie(
                id: index, tmdbId: index, title: title, releaseDate: "2026-03-0\(index + 1)", posterPath: nil, overview: nil
            ))
        }
        func screen() -> some View {
            NavigationStack {
                WatchlistDetailContentView(
                    state: .loaded(WatchlistDetail(watchlist: list, items: items)), onRetry: {},
                    tonight: tonight.banner, today: "2026-12-28"
                )
                .navigationTitle("Movie Night")
                .navigationBarTitleDisplayMode(.inline)
                .listSubtitle(list)
            }
        }
        // The unfolded iPhone Duo's size.
        assertSnapshot(of: screen(), named: "Vote-List-Waiting", size: CGSize(width: 466, height: 678))
        await give([.yes, .yes, .yes, .yes], to: tonight)
        await tonight.choose(0)
        assertSnapshot(of: screen(), named: "Vote-List-Picked")
        large(screen(), height: 1800, named: "Vote-List-Picked-LargeText")
    }
}
