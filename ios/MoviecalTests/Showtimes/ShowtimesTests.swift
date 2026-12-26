import XCTest
@testable import Moviecal

final class ShowtimesTests: XCTestCase {
    private typealias Make = ShowtimesFixtures

    func testOffersShowtimesOnlyInsideTheWebsitesWindow() {
        let today = "2026-12-25"
        for date in ["2026-09-26", "2026-12-25", "2027-01-24"] {
            XCTAssertTrue(ShowtimesRules.mayBeInTheaters(date, today: today), date)
        }
        for date in ["2026-09-25", "2027-01-25", "1999-03-31", "", nil] {
            XCTAssertFalse(ShowtimesRules.mayBeInTheaters(date, today: today), date ?? "nil")
        }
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
