import Foundation

/// The server's reading of one pasted line. Matches the response of
/// `GET /api/v1/movies/match` in `docs/api/v1-contract.md`.
struct ImportMatch: Decodable, Equatable {
    struct Query: Decodable, Equatable {
        let title: String
    }

    /// Nil when the line holds no title.
    let query: Query?
    /// Best suggestions first.
    let candidates: [MovieSearchResult]
    /// Set only when one suggestion is clearly the movie that was meant.
    let confidentId: Int?
}
