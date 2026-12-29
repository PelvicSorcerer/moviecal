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

    public init(
        id: String, addedAt: String, movie: Movie, watchedAt: String? = nil, listPlace: ListPlace? = nil
    ) {
        self.id = id
        self.addedAt = addedAt
        self.movie = movie
        self.watchedAt = watchedAt
        self.listPlace = listPlace
    }
}
