import Foundation
@testable import Moviecal

enum ShowtimesFixtures {
    static let movie = Movie(
        id: 42, tmdbId: 603, title: "The Matrix", releaseDate: "2026-12-18", posterPath: nil, overview: nil,
        showtimesDates: dates("2026-12-18")
    )

    /// The days the server gives a movie with a wide run.
    static func dates(_ releaseDate: String?) -> ShowtimesDates? {
        guard let releaseDate, let from = WatchlistArrangement.day(releaseDate, adding: -30),
              let until = WatchlistArrangement.day(releaseDate, adding: 90)
        else { return nil }
        return ShowtimesDates(from: from, until: until)
    }

    /// What the server says of a movie with a wide run and tickets on sale a month
    /// early, once it has checked.
    static func status(_ releaseDate: String?, today: String) -> TheaterStatus {
        guard let releaseDate else { return .upcoming }
        if dates(releaseDate)?.contains(today) == true { return .playing }
        return releaseDate > today ? .upcoming : .left
    }

    static func showing(
        _ id: String, _ startsAt: String, format: String? = nil, bookingUrl: String? = nil, soldOut: Bool = false
    ) -> TheaterShowtimes.Showing {
        .init(id: id, startsAt: startsAt, format: format, bookingUrl: bookingUrl, soldOut: soldOut)
    }

    static func theater(
        _ name: String, miles: Double?, showings: [TheaterShowtimes.Showing] = [], ticketsUrl: String? = nil
    ) -> TheaterShowtimes {
        TheaterShowtimes(
            id: name, name: name, city: "Collierville", distanceMiles: miles, ticketsUrl: ticketsUrl, showings: showings
        )
    }

    static func source(
        _ name: String = "Other theater",
        _ status: ShowtimesSource.Status = .ok,
        theaters: [TheaterShowtimes] = [],
        farther: TheaterShowtimes? = nil,
        credit: ShowtimesSource.Credit? = nil,
        isPartial: Bool? = nil,
        isUncertain: Bool? = nil,
        resetsAt: String? = nil
    ) -> ShowtimesSource {
        ShowtimesSource(
            name: name, credit: credit, status: status, isPartial: isPartial, isUncertain: isUncertain,
            theaters: theaters, nearestFarther: farther, resetsAt: resetsAt
        )
    }

    static func response(_ sources: ShowtimesSource...) -> ShowtimesResponse {
        ShowtimesResponse(radiusMiles: 30, sources: sources)
    }

    /// A Monday at 00:00 UTC, which is still Sunday in the United States.
    static let resetsAt = "2027-01-04T00:00:00.000Z"

    /// Runs `work` as if the phone were in Memphis, wherever the tests run.
    @MainActor
    static func inCentralTime<Result>(_ work: () async throws -> Result) async rethrows -> Result {
        let before = NSTimeZone.default
        NSTimeZone.default = TimeZone(identifier: "America/Chicago")!
        defer { NSTimeZone.default = before }
        return try await work()
    }

    static let credit = ShowtimesSource.Credit(name: "API Cinéma", url: "https://api-cinema.com")

    static let answerJSON = Data("""
    {
      "radiusMiles": 30,
      "sources": [{
        "source": "api-cinema",
        "name": "Other theater",
        "credit": { "name": "API Cinéma", "url": "https://api-cinema.com" },
        "status": "ok",
        "theaters": [{
          "id": "api-cinema-1",
          "name": "Malco Cinema Grill",
          "city": "Collierville",
          "distanceMiles": 4.1,
          "ticketsUrl": "https://tickets.example.test/malco",
          "showings": [
            { "id": "s1", "startsAt": "2026-12-26T19:00", "format": null, "bookingUrl": null, "soldOut": false },
            { "id": "s2", "startsAt": "2026-12-27T00:15", "format": "IMAX", "bookingUrl": "https://tickets.example.test/s2", "soldOut": false }
          ]
        }]
      }, {
        "source": "amc", "name": "AMC", "credit": null, "status": "something-new", "theaters": []
      }]
    }
    """.utf8)
}
