import XCTest
@testable import Moviecal

final class ShowtimesTests: XCTestCase {
    private typealias Make = ShowtimesFixtures

    /// Ray Gunn: a limited run from December 4, and streaming from the 18th.
    private func rayGunn(_ dates: ShowtimesDates?, _ status: TheaterStatus? = nil) -> Movie {
        Movie(
            id: 1, tmdbId: 1, title: "Ray Gunn", releaseDate: "2026-12-04", posterPath: nil, overview: nil,
            showtimesDates: dates, theaterStatus: status
        )
    }

    func testWhatTheServerFoundDecidesWhateverTheDates() {
        let over = ShowtimesDates(from: "2026-11-04", until: "2026-12-17")
        let now = ShowtimesDates(from: "2026-11-04", until: "2027-03-04")
        for (status, offers, inTheaters, left) in [
            (TheaterStatus.playing, true, true, false), (.upcoming, false, false, false), (.left, false, false, true),
        ] {
            for dates in [over, now, nil] {
                let movie = rayGunn(dates, status)
                XCTAssertEqual(movie.mayHaveShowtimes(on: "2026-12-26"), offers, "\(status)")
                XCTAssertEqual(movie.isInTheaters(on: "2026-12-26"), inTheaters, "\(status)")
                XCTAssertEqual(movie.hasLeftTheaters, left, "\(status)")
            }
        }
        XCTAssertTrue(rayGunn(now, .unknown).mayHaveShowtimes(on: "2026-12-26"))
        XCTAssertFalse(rayGunn(over, .unknown).mayHaveShowtimes(on: "2026-12-26"))
        XCTAssertFalse(rayGunn(now, .unknown).isInTheaters(on: "2026-12-26"), "Nobody checked")
        XCTAssertFalse(rayGunn(over, .unknown).hasLeftTheaters, "Nobody checked")
        let early = rayGunn(now, .playing)
        XCTAssertTrue(early.mayHaveShowtimes(on: "2026-12-03"), "Tickets are on sale")
        XCTAssertFalse(early.isInTheaters(on: "2026-12-03"))
    }

    func testWithoutACheckOffersShowtimesOnlyOnTheDaysTheServerSends() {
        let movie = rayGunn(ShowtimesDates(from: "2026-11-04", until: "2026-12-17"))
        for day in ["2026-11-04", "2026-12-04", "2026-12-17"] {
            XCTAssertTrue(movie.mayHaveShowtimes(on: day), day)
        }
        for day in ["2026-11-03", "2026-12-18", "2027-12-04"] {
            XCTAssertFalse(movie.mayHaveShowtimes(on: day), day)
        }
        XCTAssertFalse(rayGunn(nil).mayHaveShowtimes(on: "2026-12-04"), "Only streaming")
    }

    func testAListLeavesOutOnlyWhatWasNotFoundNearHome() {
        let now = ShowtimesDates(from: "2026-11-04", until: "2027-03-04")
        func movie(_ status: TheaterStatus, _ near: NearHome.Status?) -> Movie {
            Movie(
                id: 1, tmdbId: 1, title: "M", releaseDate: "2026-12-04", posterPath: nil, overview: nil,
                showtimesDates: now, theaterStatus: status,
                nearHome: near.map { NearHome(status: $0, checkedOn: nil) }
            )
        }
        for near in [NearHome.Status.yes, .unknown, nil] {
            XCTAssertTrue(movie(.playing, near).offersShowtimesOnLists(on: "2026-12-26"))
            XCTAssertTrue(movie(.unknown, near).offersShowtimesOnLists(on: "2026-12-26"))
            XCTAssertFalse(movie(.left, near).offersShowtimesOnLists(on: "2026-12-26"))
        }
        let away = movie(.playing, .no)
        XCTAssertFalse(away.offersShowtimesOnLists(on: "2026-12-26"))
        XCTAssertTrue(away.mayHaveShowtimes(on: "2026-12-26"), "Its page, plans and Siri still look")
        XCTAssertTrue(away.isInTheaters(on: "2026-12-26"))
        XCTAssertFalse(away.hasLeftTheaters)
    }

    func testZipCodeIsFiveDigits() {
        XCTAssertTrue(ShowtimesRules.isZipCode("02134"))
        for zip in ["", "3801", "380177", "38o17", "38017-1234", "٣٨٠١٧"] {
            XCTAssertFalse(ShowtimesRules.isZipCode(zip), zip)
        }
    }

    func testShowsTheTheatersOwnClock() {
        let day = "2026-12-26"
        XCTAssertEqual(Make.showing("a", "2026-12-26T19:05").timeText(on: day), "7:05 PM")
        XCTAssertEqual(Make.showing("a", "2026-12-27T00:15").timeText(on: day), "12:15 AM, Dec 27")
        XCTAssertEqual(Make.showing("a", "soon").timeText(on: day), "soon")
    }

    func testListsNearbyTheatersFromEverySourceNearestFirst() {
        let far = Make.theater("Far", miles: 12), near = Make.theater("Near", miles: 2)
        let unknown = Make.theater("Unknown", miles: nil), farther = Make.theater("Farther", miles: 60)
        let response = Make.response(
            Make.source("AMC", theaters: [unknown, far]),
            Make.source(theaters: [near], credit: Make.credit),
            Make.source("Third", farther: farther, credit: .init(name: "Third", url: "https://third.example.test"))
        )
        XCTAssertEqual(response.shownTheaters, [near, far, unknown])
        XCTAssertEqual(response.credits, [Make.credit])
        XCTAssertEqual(response.summary(zip: "38017"), "Showtimes at 3 theaters.")
        XCTAssertEqual(Make.response(Make.source(theaters: [near])).summary(zip: "38017"), "Showtimes at 1 theater.")
    }

    func testOffersOnlyTheNearestFartherTheaterWithItsCredit() {
        let nearer = Make.theater("Nearer", miles: 41)
        let response = Make.response(
            Make.source("AMC", farther: Make.theater("Farther", miles: 60)),
            Make.source(farther: nearer, credit: Make.credit)
        )
        XCTAssertEqual(response.shownTheaters, [nearer])
        XCTAssertEqual(response.credits, [Make.credit])
        XCTAssertEqual(
            response.summary(zip: "59001"),
            "No showtimes found within 30 miles of 59001 on this day. "
                + "This is the nearest theater we found with this movie."
        )
    }

    func testNeverSaysThereAreNoShowtimesWhenTheSearchCantTell() throws {
        let uncertain = "We couldn’t check every theater near 38103, so this movie may still be playing nearby. "
            + "Check the theater’s own website."
        let farther = Make.theater("Farther", miles: 60)
        XCTAssertEqual(Make.response(Make.source(isUncertain: true)).summary(zip: "38103"), uncertain)
        XCTAssertEqual(
            Make.response(Make.source("AMC", .busy), Make.source(isUncertain: true)).summary(zip: "38103"), uncertain
        )
        XCTAssertEqual(
            Make.response(Make.source(farther: farther, isUncertain: true)).summary(zip: "38103"),
            uncertain + " This is the nearest theater we found with this movie."
        )
        let near = Make.source("AMC", theaters: [Make.theater("Near", miles: 2)])
        XCTAssertEqual(
            Make.response(near, Make.source(isUncertain: true)).summary(zip: "38103"), "Showtimes at 1 theater."
        )

        let json = #"{ "name": "Other theater", "status": "ok", "theaters": [], "isUncertain": true }"#
        XCTAssertEqual(try JSONDecoder().decode(ShowtimesSource.self, from: Data(json.utf8)).isUncertain, true)
    }

    func testSaysWhyThereAreNoTheaters() {
        func summary(_ statuses: ShowtimesSource.Status...) -> String {
            ShowtimesResponse(radiusMiles: 30, sources: statuses.map { Make.source("Source", $0) }).summary(zip: "38017")
        }
        let unavailable = "Showtimes aren’t available right now. Try again in a few minutes."
        XCTAssertEqual(summary(.ok, .unavailable), "No showtimes found near 38017 on this day.")
        XCTAssertEqual(summary(.unknownArea), "We couldn’t find ZIP code 38017. Check it and try again.")
        XCTAssertEqual(
            summary(.limitReached),
            "This week’s showtimes searches are used up. They start again on Monday."
        )
        XCTAssertEqual(summary(.unavailable), unavailable)
        XCTAssertEqual(summary(.unavailable, .limitReached), unavailable)
    }

    func testALimitNeverReadsAsNoShowtimesOrAWrongZipCode() {
        func response(_ statuses: ShowtimesSource.Status...) -> ShowtimesResponse {
            ShowtimesResponse(radiusMiles: 30, sources: statuses.map { Make.source("Source", $0) })
        }
        func summary(_ statuses: ShowtimesSource.Status...) -> String {
            ShowtimesResponse(radiusMiles: 30, sources: statuses.map { Make.source("Source", $0) }).summary(zip: "38017")
        }
        let someChecked = "The theaters we could check near 38017 have no showtimes on this day."
        XCTAssertEqual(summary(.ok, .limitReached), someChecked)
        XCTAssertEqual(summary(.ok, .busy), someChecked)
        XCTAssertEqual(
            summary(.unknownArea, .limitReached), "This week’s showtimes searches are used up. They start again on Monday."
        )
        for busy in [summary(.busy), summary(.busy, .unknownArea), summary(.busy, .limitReached), summary(.busy, .unavailable)] {
            XCTAssertEqual(busy, "Too many people are looking up showtimes right now. Wait a few minutes, then try again.")
        }

        XCTAssertTrue(response(.busy).canRetry)
        XCTAssertNil(response(.busy).busyText, "The summary already says it")
        XCTAssertEqual(
            response(.ok, .busy).busyText,
            "Source times aren’t available right now. \(ShowtimesResponse.busyText)"
        )
        XCTAssertNil(response(.unknownArea, .limitReached).limitText, "The summary already says it")
        XCTAssertNotNil(response(.busy, .limitReached).limitText)
    }

    @MainActor
    func testSaysWhenSearchesStartAgainOnThePhonesClock() async {
        await Make.inCentralTime {
            for resetsAt in [Make.resetsAt, "2027-01-04T00:00:00Z"] {
                let limited = Make.source("Other theater", .limitReached, resetsAt: resetsAt)
                XCTAssertEqual(
                    Make.response(limited).summary(zip: "38017"),
                    "All of this week’s showtimes searches are used up. They start again on Sunday, January 3, at 6:00 PM. "
                        + "Until then, check the theater’s own website."
                )
                XCTAssertEqual(
                    Make.response(Make.source("AMC"), limited).limitText,
                    "Other theater searches are used up for this week. They start again on Sunday, January 3, at 6:00 PM."
                )
            }
            XCTAssertEqual(
                Make.response(Make.source("Other", .limitReached, resetsAt: "soon")).summary(zip: "38017"),
                "This week’s showtimes searches are used up. They start again on Monday."
            )
        }
    }

    func testNamesTheSourcesThatAreMissing() {
        let mixed = Make.response(
            Make.source("AMC", .unavailable),
            Make.source("Other theater", .limitReached),
            Make.source("Third", isPartial: true)
        )
        XCTAssertEqual(mixed.missingText, "AMC times aren’t available right now.")
        XCTAssertEqual(
            mixed.limitText,
            "Other theater searches are used up for this week. They start again on Monday."
        )
        XCTAssertTrue(mixed.canRetry)
        XCTAssertTrue(mixed.isPartial)

        // The summary already says it when that's the only answer.
        let limited = Make.response(Make.source("Other theater", .limitReached))
        XCTAssertNil(limited.limitText)
        XCTAssertNil(limited.missingText)
        XCTAssertFalse(limited.canRetry)
    }

    func testLinksToTicketsOnlyWhenAShowingHasNoPageOfItsOwn() {
        let page = "https://tickets.example.test"
        func link(_ showing: TheaterShowtimes.Showing, _ url: String? = page) -> URL? {
            Make.theater("Malco", miles: 1, showings: [showing], ticketsUrl: url).ticketsLink
        }
        XCTAssertEqual(link(Make.showing("a", "2026-12-26T19:00")), URL(string: page))
        XCTAssertNil(link(Make.showing("a", "2026-12-26T19:00"), nil))
        XCTAssertNil(link(Make.showing("a", "2026-12-26T19:00", bookingUrl: page)))
        XCTAssertNil(link(Make.showing("a", "2026-12-26T19:00", soldOut: true)))
        XCTAssertNil(Make.showing("a", "2026-12-26T19:00", bookingUrl: "tel:5551234").bookingLink)
    }

    func testDescribesWhereATheaterIs() {
        XCTAssertEqual(Make.theater("Malco", miles: 4.12).placeText, "Collierville · 4.1 miles away")
        XCTAssertEqual(Make.theater("Malco", miles: nil).placeText, "Collierville")
    }
}
