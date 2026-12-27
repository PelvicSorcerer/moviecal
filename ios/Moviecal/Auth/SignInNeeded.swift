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

    /// What to say, in the website's words, when Supabase refused a password
    /// because of too many tries. Nil for any other failure.
    var tooManyTriesText: String? {
        guard case let AuthError.api(_, code, _, response) = self as any Error,
              code == .overRequestRateLimit || response.statusCode == 429
        else { return nil }
        return "There have been too many tries in a short time. Wait a few minutes, then try again."
    }
}
