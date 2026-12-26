import Foundation
@testable import Moviecal

enum ShowtimesFixtures {
    static let movie = Movie(
        id: 42, tmdbId: 603, title: "The Matrix", releaseDate: "2026-12-18", posterPath: nil, overview: nil
    )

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
        isPartial: Bool? = nil
    ) -> ShowtimesSource {
        ShowtimesSource(
            name: name, credit: credit, status: status, isPartial: isPartial, theaters: theaters, nearestFarther: farther
        )
    }

    static func response(_ sources: ShowtimesSource...) -> ShowtimesResponse {
        ShowtimesResponse(radiusMiles: 30, sources: sources)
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
