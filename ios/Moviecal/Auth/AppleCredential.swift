import CryptoKit
import Foundation
import Security

/// What Apple hands back after a person approves Sign in with Apple.
public struct AppleCredential: Equatable, Sendable {
    /// The identity token Supabase verifies. Never logged or stored.
    public let idToken: String
    /// The unhashed nonce the token was requested with.
    public let nonce: String
    /// Apple's stable identifier for this person, used only to ask the system
    /// whether they still use Apple with this app.
    public let userID: String

    public init(idToken: String, nonce: String, userID: String) {
        self.idToken = idToken
        self.nonce = nonce
        self.userID = userID
    }
}

/// A one-time value that ties an identity token to one request, so a stolen
/// token cannot be replayed. Apple receives the hash and Supabase the original.
public struct AppleNonce: Equatable, Sendable {
    public let value: String

    public init() {
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        precondition(status == errSecSuccess, "The system could not generate random bytes.")
        value = Self.hex(bytes)
    }

    public init(value: String) {
        self.value = value
    }

    public var sha256: String {
        Self.hex(SHA256.hash(data: Data(value.utf8)))
    }

    private static func hex<Bytes: Sequence>(_ bytes: Bytes) -> String where Bytes.Element == UInt8 {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}
