import XCTest
@testable import Moviecal

@MainActor
final class MoviePageViewModelTests: XCTestCase {
    private let server = FakeMovieServer()
    private let inTheaters = "1999-04-10"
    private let mark = "2026-12-20T00:00:00.000Z"

    override func setUp() {
        super.setUp()
        server.start()
    }

    override func tearDown() {
        MockURLProtocol.requestHandler = nil
        super.tearDown()
    }

    private func editable(_ page: MoviePageViewModel, _ id: String) -> WatchlistSummary {
        page.editableLists!.first { $0.id == id }!
    }

    // MARK: - Details

    func testShowsWhatTheRowKnewThenTheRest() async {
        server.items = ["p1": "a"]
        let page = server.page()
        XCTAssertEqual(page.movie.overview, "A hacker discovers the truth.")
        XCTAssertTrue(page.isLoading)
        XCTAssertNil(page.mainAction)

        await page.load()

        XCTAssertFalse(page.isLoading)
        XCTAssertFalse(page.loadFailed)
        XCTAssertEqual(page.movie.imdbId, "tt0133093")
        XCTAssertEqual(page.details?.runtimeText, "2h 16m")
        XCTAssertEqual(page.details?.spokenRuntime, "2 hours, 16 minutes")
        XCTAssertEqual(page.details?.cast.map(\.character), ["Neo", "Morpheus", nil, "Agent Smith"])
        XCTAssertEqual(page.details?.trailerUrl?.host(), "www.youtube.com")
        XCTAssertEqual(page.placements, [MoviePlacement(watchlistId: "p1", name: "My Watchlist", itemId: "a")])
        XCTAssertEqual(page.editableLists?.map(\.id), ["p1", "s1"], "A list that can't be edited isn't offered")
    }

    func testFriendsShowOnlyWhileThePersonWantsToSeeIt() async {
        let page = server.page()
        server.items = ["p1": "a", "s1": "b"]
        await page.load()
        XCTAssertEqual(page.friendCircles, [], "Someone in no circle")
        XCTAssertFalse(page.loadFailed)

        server.friendCircles = #"""
        [{"id":"c1","name":"Friday Crew","friends":[{"id":"m2","name":"Sam"}]},
         {"id":"c2","name":"Family","friends":[{"id":"m7","name":"Sam"},{"id":"m8","name":"Jo"}]}]
        """#
        await page.load()
        XCTAssertEqual(page.friendCircles.map(\.name), ["Friday Crew", "Family"])
        XCTAssertEqual(page.friendCircles.map { $0.friends.map(\.id) }, [["m2"], ["m7", "m8"]])

        server.detailsStatus = 503
        await page.setOnList(editable(page, "s1"), onList: false)
        XCTAssertEqual(page.friendCircles.count, 2, "A shared list doesn't count")
        await page.setWatched(true)
        XCTAssertEqual(page.friendCircles, [])

        server.detailsStatus = 200
        await page.load()
        XCTAssertEqual(page.friendCircles.count, 2)
        server.detailsStatus = 503
        await page.setOnList(editable(page, "p1"), onList: false)
        XCTAssertEqual(page.friendCircles, [])
    }

    func testMissingDetailsDecodeAndKeepWhatTheRowKnew() async {
        server.movie = FakeMovieServer.bare
        let page = server.page()
        await page.load()

        XCTAssertFalse(page.loadFailed)
        XCTAssertNil(page.details?.runtimeText)
        XCTAssertNil(page.details?.trailerUrl)
        XCTAssertEqual(page.movie.releaseDate, "1999-03-31")
        XCTAssertEqual(page.movie.overview, "A hacker discovers the truth.")
    }

    func testFailedDetailsKeepTheRowsFactsUntilARetry() async {
        server.detailsStatus = 503
        let known = MoviePlacement(watchlistId: "p1", name: "My Watchlist", itemId: "a")
        let page = server.page(MovieOpening(movie: FakeMovieServer.row, placements: [known], watched: .known(at: mark)))
        await page.load()

        XCTAssertTrue(page.loadFailed)
        XCTAssertEqual(page.movie.title, "The Matrix")
        XCTAssertEqual(page.placements, [known])
        XCTAssertEqual(page.mainAction, .rateOnLetterboxd)

        server.detailsStatus = 200
        await page.load()
        XCTAssertFalse(page.loadFailed)
        XCTAssertNotNil(page.details)
    }

    func testTooManyLookupsSaysToWait() async {
        let wait = "Too many movie lookups are happening right now. Wait a minute, then try again."
        server.refusal = #"{"error":"TMDb is temporarily unavailable.","code":"rate_limited"}"#
        server.detailsStatus = 503
        let page = server.page()
        await page.load()
        XCTAssertTrue(page.loadFailed)
        XCTAssertEqual(page.tooManyLookupsText, wait)

        server.detailsStatus = 200
        await page.load()
        XCTAssertNil(page.tooManyLookupsText)

        server.changeStatus = 503
        await page.setOnList(editable(page, "s1"), onList: true)
        XCTAssertEqual(page.errorMessage, "Couldn't add to Movie Night. \(wait)")
    }

    func testRuntimeAndWatchedDayText() async {
        for (minutes, text) in [(45, "45m"), (120, "2h"), (61, "1h 1m")] {
            server.movie = FakeMovieServer.full.replacing("136", with: "\(minutes)")
            let page = server.page()
            await page.load()
            XCTAssertEqual(page.details?.runtimeText, text)
        }
        XCTAssertEqual(MoviePageContentView.watchedDay("2026-12-23T12:00:00.000Z"), "Dec 23, 2026")
        XCTAssertEqual(MoviePageContentView.watchedDay("2026-12-23T12:00:00Z"), "Dec 23, 2026")
        XCTAssertNil(MoviePageContentView.watchedDay("soon"))
    }

    func testPageUsesLargerPictures() {
        let movie = Movie(id: 1, tmdbId: 1, title: "A", releaseDate: nil, posterPath: "/a.jpg", overview: nil)
        XCTAssertEqual(movie.posterURL?.absoluteString, "https://image.tmdb.org/t/p/w200/a.jpg")
        XCTAssertEqual(movie.largePosterURL?.absoluteString, "https://image.tmdb.org/t/p/w500/a.jpg")
    }

    // MARK: - The main button

    func testMainActionFollowsTheMovie() {
        func action(on lists: Int?, _ watched: MovieOpening.Watched, today: String) -> MoviePageViewModel.MainAction? {
            let placements = lists.map { count in
                (0..<count).map { MoviePlacement(watchlistId: "\($0)", name: "", itemId: "") }
            }
            return server.page(
                MovieOpening(movie: FakeMovieServer.row, placements: placements, watched: watched), today: today
            ).mainAction
        }
        let later = "2026-12-26"
        XCTAssertEqual(action(on: 1, .known(at: nil), today: inTheaters), .showtimes)
        XCTAssertEqual(action(on: 0, .unknown, today: inTheaters), .showtimes)
        XCTAssertNil(action(on: 0, .unknown, today: later), "Not before the details say whether it has showtimes")
        XCTAssertEqual(action(on: 1, .known(at: mark), today: inTheaters), .rateOnLetterboxd)
        XCTAssertEqual(action(on: 1, .known(at: mark), today: later), .rateOnLetterboxd)
        XCTAssertNil(action(on: 1, .known(at: nil), today: later))
        XCTAssertNil(action(on: 1, .unknown, today: inTheaters), "Not before the mark is known")
        XCTAssertNil(action(on: nil, .unknown, today: later))
    }

    func testTheDetailsSayWhetherThereAreShowtimes() async {
        // Search knows a movie's date but not its days for showtimes.
        let found = MovieSearchResult(
            tmdbId: 603, title: "The Matrix", releaseDate: "1999-03-31", posterPath: nil, overview: nil
        ).movie
        let fromSearch = server.page(MovieOpening(movie: found, placements: []), today: inTheaters)
        XCTAssertNil(fromSearch.mainAction)
        await fromSearch.load()
        XCTAssertEqual(fromSearch.mainAction, .showtimes)

        server.movie = FakeMovieServer.full.replacing(
            #"{"from":"1999-03-01","until":"1999-06-29"}"#, with: "null"
        )
        let streaming = server.page(MovieOpening(movie: FakeMovieServer.row, placements: []), today: inTheaters)
        XCTAssertEqual(streaming.mainAction, .showtimes, "What the row knew")
        await streaming.load()
        XCTAssertNil(streaming.movie.showtimesDates)
        XCTAssertEqual(streaming.mainAction, .addToList)

        for (status, action) in [("playing", MoviePageViewModel.MainAction.showtimes), ("left", .addToList)] {
            server.movie = FakeMovieServer.full.replacing(
                #""posterPath":null"#, with: #""posterPath":null,"theaterStatus":"\#(status)""#
            )
            let checked = server.page(MovieOpening(movie: FakeMovieServer.row, placements: []), today: inTheaters)
            await checked.load()
            XCTAssertEqual(checked.mainAction, action, status)
        }

        server.detailsStatus = 503
        let failed = server.page(MovieOpening(movie: found, placements: []), today: inTheaters)
        await failed.load()
        XCTAssertEqual(failed.mainAction, .addToList)
    }

    func testSaysWhenNothingWasFoundNearHomeAndStillLeadsToALookup() async {
        let defaults = UserDefaults(suiteName: "movie-page-near-home")!
        defer { defaults.removePersistentDomain(forName: "movie-page-near-home") }
        let savedZip = SavedZipCode(defaults: defaults)
        func page(today: String = "2026-12-30") async -> MoviePageViewModel {
            let page = server.page(today: today, savedZip: savedZip)
            await page.load()
            return page
        }
        server.items = ["p1": "a"]
        server.homeZip = "72712"

        for status in ["yes", "unknown", "something-new"] {
            server.plays(nearHome: status)
            let near = await page()
            XCTAssertNil(near.notNearHome, status)
            XCTAssertEqual(near.mainAction, .showtimes, status)
        }

        server.plays(nearHome: "no")
        let away = await page()
        XCTAssertEqual(away.notNearHome, .init(zip: "72712", checked: "Dec 29, 2026"))
        XCTAssertNil(away.mainAction)
        for today in ["2026-12-29", "2026-12-28"] {
            let sameDay = await page(today: today)
            XCTAssertEqual(sameDay.notNearHome?.checked, "today", "The check's day is in UTC")
        }

        server.homeZipStatus = 500
        let offline = await page()
        XCTAssertEqual(offline.notNearHome?.zip, "72712", "The one known from before")
        server.homeZipStatus = 200

        await away.setWatched(true)
        XCTAssertNil(away.notNearHome)
        XCTAssertEqual(away.mainAction, .rateOnLetterboxd)
        server.watchedAt = nil
        server.items = [:]
        let onNoList = await page()
        XCTAssertNotNil(onNoList.notNearHome)
        XCTAssertEqual(onNoList.mainAction, .addToList)

        server.homeZip = nil
        await onNoList.load()
        XCTAssertNil(onNoList.notNearHome, "Without a home ZIP code it is as before")
        XCTAssertEqual(onNoList.mainAction, .showtimes)
    }

    func testSearchOpensThePageWithTheListsItKnows() {
        let result = MovieSearchResult(tmdbId: 603, title: "The Matrix", releaseDate: nil, posterPath: nil, overview: nil)
        let list = WatchlistSummary(
            id: "p1", kind: .personal, name: "Mine", ownerUserId: "u", role: .owner, canEdit: true
        )
        func placements(_ saved: [String: String], lists: SearchViewModel.ListsState) -> [MoviePlacement]? {
            SearchContentView(state: .idle, listsState: lists, savedMovies: [603: saved], onRetry: {})
                .opening(result).placements
        }
        XCTAssertEqual(
            placements(["p1": "a"], lists: .loaded([list])),
            [MoviePlacement(watchlistId: "p1", name: "Mine", itemId: "a")]
        )
        XCTAssertEqual(placements([:], lists: .loaded([list])), [])
        XCTAssertNil(placements(["other": "b"], lists: .loaded([list])))
        XCTAssertNil(placements([:], lists: .failed))
    }

    // MARK: - Changes

    func testMarkingWatchedAndUndoingItTellTheScreenBehind() async {
        server.items = ["s2": "c"]
        var changes = 0
        let page = server.page(onChange: { changes += 1 })
        await page.load()

        await page.setWatched(true)
        XCTAssertEqual(page.watched, .known(at: "2026-12-23T18:00:00.000Z"))
        XCTAssertEqual(page.mainAction, .rateOnLetterboxd)
        XCTAssertEqual(changes, 1)

        await page.setWatched(false)
        XCTAssertEqual(page.watched, .known(at: nil))
        XCTAssertEqual(changes, 2)
        XCTAssertEqual(server.changes, ["PUT watchlists/s2/items/c/watched", "DELETE watchlists/s2/items/c/watched"])
        XCTAssertNil(page.errorMessage)
    }

    func testFailedMarkGoesBackAndSaysSo() async {
        server.items = ["p1": "a"]
        server.watchedAt = mark
        server.changeStatus = 500
        var changes = 0
        let page = server.page(onChange: { changes += 1 })
        await page.load()

        await page.setWatched(false)

        XCTAssertEqual(page.watched, .known(at: mark))
        XCTAssertEqual(page.errorMessage, "Unable to save that for \"The Matrix\". Please try again.")
        XCTAssertEqual(changes, 0)
        page.dismissError()
        XCTAssertNil(page.errorMessage)
    }

    func testAddingAndRemovingChangeOnlyThatList() async {
        let donations = RecordingSiriAddDonations()
        var changes = 0
        let page = server.page(donations: donations, onChange: { changes += 1 })
        await page.load()
        XCTAssertEqual(page.mainAction, .addToList)

        let added = await page.setOnList(editable(page, "p1"), onList: true)
        XCTAssertEqual(added, "Added to My Watchlist.")
        await page.setOnList(editable(page, "s1"), onList: true)
        XCTAssertEqual(page.listIds, ["p1", "s1"])
        XCTAssertNil(page.mainAction)

        let removed = await page.setOnList(editable(page, "p1"), onList: false)
        XCTAssertEqual(removed, "Removed from My Watchlist.")
        XCTAssertEqual(page.listIds, ["s1"])
        XCTAssertEqual(changes, 3)
        XCTAssertEqual(donations.log, ["added 603 The Matrix", "removed 603"])
        XCTAssertEqual(server.changes.last, "DELETE watchlists/p1/items/new")
    }

    func testFailedListChangePutsThingsBackAndSaysSo() async {
        server.items = ["p1": "a"]
        server.changeStatus = 500
        let page = server.page()
        await page.load()

        let added = await page.setOnList(editable(page, "s1"), onList: true)
        XCTAssertNil(added)
        XCTAssertEqual(page.errorMessage, "Couldn't add to Movie Night. Try again.")

        await page.setOnList(editable(page, "p1"), onList: false)
        XCTAssertEqual(page.errorMessage, "Couldn't remove from My Watchlist. Try again.")
        XCTAssertEqual(page.listIds, ["p1"])
        XCTAssertTrue(page.savingListIds.isEmpty)
    }

    func testLosingAListSaysItIsGone() async {
        server.items = ["p1": "a", "s1": "b"]
        let page = server.page()
        await page.load()
        let shared = editable(page, "s1")
        server.lists.removeAll { $0.0 == "s1" }
        server.changeStatus = 404

        await page.setOnList(shared, onList: false)

        XCTAssertEqual(page.errorMessage, "Movie Night is no longer available to you.")
        XCTAssertEqual(page.listIds, ["p1"])
        XCTAssertEqual(page.editableLists?.map(\.id), ["p1"])
    }
}
