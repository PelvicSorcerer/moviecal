import Auth
import CryptoKit
import Foundation
import Security

/// Signs in to Supabase without saving the session or telling the app.
///
/// Supabase makes a user as soon as an unknown Apple or Google account signs in. Until
/// the person says whether they already have an account, that session must not
/// become the app's session, so these calls only return it.
protocol UnsavedAuthClientProtocol: Sendable {
    func session(for credential: SocialCredential) async throws -> Session
    func session(email: String, password: String) async throws -> Session
    /// Connects the Apple or Google account to the account `session` is signed in to.
    func connect(_ credential: SocialCredential, to session: Session) async throws -> Session
}

struct LiveUnsavedAuthClient: UnsavedAuthClientProtocol {
    let configuration: SupabaseAuthConfiguration

    /// A new client each time, so no call can see another call's session.
    private func makeClient() -> AuthClient {
        AuthClient(
            url: configuration.projectURL.appendingPathComponent("auth/v1"),
            headers: ["apikey": configuration.anonKey],
            localStorage: InMemoryAuthStorage(),
            autoRefreshToken: false
        )
    }

    func session(for credential: SocialCredential) async throws -> Session {
        try await makeClient().signInWithIdToken(credentials: credential.supabaseCredentials)
    }

    func session(email: String, password: String) async throws -> Session {
        try await makeClient().signIn(email: email, password: password)
    }

    func connect(_ credential: SocialCredential, to session: Session) async throws -> Session {
        let client = makeClient()
        try await client.setSession(accessToken: session.accessToken, refreshToken: session.refreshToken)
        return try await client.linkIdentityWithIdToken(credentials: credential.supabaseCredentials)
    }
}

extension SocialCredential {
    var supabaseCredentials: OpenIDConnectCredentials {
        switch source {
        case .apple:
            OpenIDConnectCredentials(provider: .apple, idToken: idToken, nonce: nonce)
        case .google(let accessToken):
            OpenIDConnectCredentials(provider: .google, idToken: idToken, accessToken: accessToken, nonce: nonce)
        }
    }
}

/// Keeps values in memory only.
final class InMemoryAuthStorage: AuthLocalStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: Data] = [:]

    func store(key: String, value: Data) throws {
        lock.withLock { values[key] = value }
    }

    func retrieve(key: String) throws -> Data? {
        lock.withLock { values[key] }
    }

    func remove(key: String) throws {
        lock.withLock { values[key] = nil }
    }
}

enum SocialProvider: String, Sendable {
    case apple = "Apple"
    case google = "Google"

    var name: String { rawValue }
}

/// What Apple or Google hands back after a person approves signing in.
struct SocialCredential: Equatable, Sendable {
    enum Source: Equatable, Sendable {
        /// Apple's stable identifier for this person, used only to ask the
        /// system whether they still use Apple with this app.
        case apple(userID: String)
        /// The access token that Google issued with the identity token.
        case google(accessToken: String)
    }

    /// The identity token Supabase verifies. Never logged or stored.
    let idToken: String
    /// The unhashed nonce the token was requested with.
    let nonce: String
    let source: Source

    var provider: SocialProvider {
        switch source {
        case .apple: .apple
        case .google: .google
        }
    }

    var appleUserID: String? {
        if case .apple(let userID) = source { userID } else { nil }
    }
}

/// A one-time value that ties an identity token to one request, so a stolen
/// token cannot be replayed. Apple or Google receives the hash and Supabase the
/// original.
struct SignInNonce: Equatable, Sendable {
    let value: String

    init() {
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        precondition(status == errSecSuccess, "The system could not generate random bytes.")
        value = Self.hex(bytes)
    }

    init(value: String) {
        self.value = value
    }

    var sha256: String {
        Self.hex(SHA256.hash(data: Data(value.utf8)))
    }

    private static func hex<Bytes: Sequence>(_ bytes: Bytes) -> String where Bytes.Element == UInt8 {
        bytes.map { String(format: "%02x", $0) }.joined()
    }
}
