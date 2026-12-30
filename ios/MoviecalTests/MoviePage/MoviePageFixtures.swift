import Foundation
@testable import Moviecal

/// A server with one movie, for the movie page's tests.
@MainActor
final class FakeMovieServer {
    static let full = #"""
    {"tmdbId":603,"title":"The Matrix","releaseDate":"1999-03-31",
     "showtimesDates":{"from":"1999-03-01","until":"1999-06-29"},"posterPath":null,
     "overview":"A computer hacker learns that the world he lives in is a simulation, and joins the people fighting the machines that run it.",
     "imdbId":"tt0133093","runtimeMinutes":136,"genres":["Action","Science Fiction"],
     "directors":["Lana Wachowski","Lilly Wachowski"],
     "cast":[{"name":"Keanu Reeves","character":"Neo","profilePath":null},
             {"name":"Laurence Fishburne","character":"Morpheus","profilePath":null},
             {"name":"Carrie-Anne Moss","character":null,"profilePath":null},
             {"name":"Hugo Weaving","character":"Agent Smith","profilePath":null}],
     "trailerUrl":"https://www.youtube.com/watch?v=vKQi3bBA1y8"}
    """#
    static let bare = #"""
    {"tmdbId":603,"title":"Untitled","releaseDate":null,"posterPath":null,"overview":null,"imdbId":null,
     "runtimeMinutes":null,"genres":[],"directors":[],"cast":[],"trailerUrl":null}
    """#

    var movie = full
    var watchedAt: String?
    /// The home ZIP code, or nil without one.
    var homeZip: String?
    var homeZipStatus = 200
    /// The friends who want to see it by circle, as JSON, or nil to leave them out.
    var friendCircles: String?
    /// List ID to item ID, as the server has them.
    var items: [String: String] = [:]
    /// The lists the person can open: ID, name and whether they can edit.
    var lists = [("p1", "My Watchlist", true), ("s1", "Movie Night", true), ("s2", "Read Only", false)]
    /// A status to answer changes, or details, with instead.
    var changeStatus: Int?
    var detailsStatus = 200
    /// What a refusal says.
    var refusal = #"{"error":"No."}"#
    private(set) var changes: [String] = []

    func start() {
        MockURLProtocol.requestHandler = { request in
            // The mock runs off the main thread while the test awaits.
            let (status, body) = DispatchQueue.main.sync { MainActor.assumeIsolated { self.answer(request) } }
            let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!
            return (response, Data(body.utf8))
        }
    }

    private func answer(_ request: URLRequest) -> (Int, String) {
        let parts = request.url!.path.split(separator: "/").map(String.init).dropFirst(2)
        let path = Array(parts)
        let method = request.httpMethod ?? "GET"
        if path == ["movies", "603"] { return (detailsStatus, detailsStatus == 200 ? details : refusal) }
        if path == ["home-zip"] { return (homeZipStatus, #"{"zip":\#(quoted(homeZip))}"#) }
        if path == ["watchlists"] {
            let all = lists.map { id, name, canEdit in
                let kind = id == "p1" ? "personal" : "shared"
                return #"{"id":"\#(id)","kind":"\#(kind)","name":"\#(name)","ownerUserId":"u","role":"owner","canEdit":\#(canEdit)}"#
            }
            return (200, #"{"watchlists":[\#(all.joined(separator: ","))],"page":{"limit":50,"nextCursor":null}}"#)
        }
        changes.append("\(method) \(path.joined(separator: "/"))")
        if let changeStatus { return (changeStatus, refusal) }
        let list = path[1]
        switch (method, path.last) {
        case ("POST", "items"):
            items[list] = "new"
            return (201, #"{"created":true,"item":{"id":"new","addedAt":"2026-12-26T00:00:00.000Z","movie":\#(movie.replacing("\"tmdbId\"", with: "\"id\":1,\"tmdbId\""))}}"#)
        case (_, "watched"):
            watchedAt = method == "PUT" ? "2026-12-23T18:00:00.000Z" : nil
            return (200, #"{"watchedAt":\#(quoted(watchedAt))}"#)
        default:
            items[list] = nil
            return (204, "")
        }
    }

    /// Makes the movie one that plays in the US, with this answer about home.
    func plays(nearHome status: String, checkedOn: String = "2026-12-29") {
        movie = Self.full.replacing(
            #""posterPath":null,"#,
            with: #""posterPath":null,"theaterStatus":"playing","nearHome":{"status":"\#(status)","checkedOn":"\#(checkedOn)"},"#
        )
    }

    private var details: String {
        let on = lists.compactMap { id, name, _ in
            items[id].map { #"{"watchlistId":"\#(id)","name":"\#(name)","itemId":"\#($0)"}"# }
        }
        return #"{"movie":\#(movie),"lists":[\#(on.joined(separator: ","))],"watchedAt":\#(quoted(watchedAt))\#(friendCircles.map { ",\"friendCircles\":\($0)" } ?? "")}"#
    }

    private func quoted(_ value: String?) -> String { value.map { "\"\($0)\"" } ?? "null" }

    // MARK: - The page

    static let website = URL(string: "https://api.moviecal.test")!

    static let row = Movie(
        id: 1, tmdbId: 603, title: "The Matrix", releaseDate: "1999-03-31", posterPath: nil,
        overview: "A hacker discovers the truth.",
        showtimesDates: ShowtimesDates(from: "1999-03-01", until: "1999-06-29")
    )

    func page(
        _ opening: MovieOpening = MovieOpening(movie: row),
        today: String = "2026-12-26",
        savedZip: SavedZipCode = SavedZipCode(),
        donations: SiriAddDonations = RecordingSiriAddDonations(),
        onChange: @escaping () async -> Void = {}
    ) -> MoviePageViewModel {
        MoviePageViewModel(
            opening: opening, apiClient: FakeImportServer.makeClient(), siriDonations: donations,
            savedZip: savedZip, today: today, onChange: onChange
        )
    }
}
