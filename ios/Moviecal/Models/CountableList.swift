import Foundation

/// One of the person's shared lists, and whether they count its movies as ones
/// they want to see in one circle, from `GET /api/v1/friends/circles/{id}/lists`.
/// My Watchlist always counts, so the server leaves it out.
struct CountableList: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    var counts: Bool
}

/// The request to change whether a list counts went out, and no usable answer
/// came back.
struct ListChoiceUnconfirmed: Error {}
