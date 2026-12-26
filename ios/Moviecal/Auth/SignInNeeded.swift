import Auth
import Foundation

extension Error {
    /// Whether a failed request means the person has to sign in again: the API
    /// refused the token, there is no session, or Supabase refused to renew it.
    var needsSignIn: Bool {
        switch self as any Error {
        case APIClientError.authenticationExpired, AuthError.sessionMissing:
            true
        case let AuthError.api(_, _, _, response):
            (400..<500).contains(response.statusCode) && response.statusCode != 429
        default:
            false
        }
    }
}
