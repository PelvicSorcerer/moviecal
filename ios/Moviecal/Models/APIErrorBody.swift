import Foundation

/// The `{ "error": string }` shape every `v1` error response uses, per
/// `docs/api/v1-contract.md`.
public struct APIErrorBody: Codable, Equatable {
    public let error: String
    /// Tells apart refusals that share a status.
    public let code: String?
    /// When asking again can help, for refusals that end by themselves.
    public let resetsAt: String?

    public init(error: String, code: String? = nil, resetsAt: String? = nil) {
        self.error = error
        self.code = code
        self.resetsAt = resetsAt
    }
}
