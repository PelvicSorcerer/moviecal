import Foundation

/// A single entry in a user's personal watchlist. Matches `WatchlistItem` in
/// `docs/api/v1-contract.md`.
public struct WatchlistItem: Codable, Hashable, Identifiable {
    public let id: String
    public let addedAt: String
    public let movie: Movie
    /// When the signed-in person, and nobody else, marked the movie watched.
    /// Only a list's own screen receives it.
    public var watchedAt: String?
    /// Nil until someone places the movie. Only a list's own screen receives it.
    public var listPlace: ListPlace?
    /// The same, in this person's own order of a shared list.
    public var ownPlace: ListPlace?
    /// From 1, in everyone's own orders put together. Nil when nobody placed it.
    public var everyonesPlace: Int?

    public init(
        id: String, addedAt: String, movie: Movie, watchedAt: String? = nil, listPlace: ListPlace? = nil,
        ownPlace: ListPlace? = nil, everyonesPlace: Int? = nil
    ) {
        self.id = id
        self.addedAt = addedAt
        self.movie = movie
        self.watchedAt = watchedAt
        self.listPlace = listPlace
        self.ownPlace = ownPlace
        self.everyonesPlace = everyonesPlace
    }
}
