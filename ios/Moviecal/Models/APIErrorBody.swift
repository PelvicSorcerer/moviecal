import Foundation

/// The `{ "error": string }` shape every `v1` error response uses, per
/// `docs/api/v1-contract.md`.
public struct APIErrorBody: Codable, Equatable {
    public let error: String
    /// Tells apart the refusals of a friends request.
    public let code: String?

    public init(error: String, code: String? = nil) {
        self.error = error
        self.code = code
    }
}
