import Auth
import Foundation

/// Signs in to Supabase without saving the session or telling the app.
///
/// Supabase makes a user as soon as an unknown Apple account signs in. Until
/// the person says whether they already have an account, that session must not
/// become the app's session, so these calls only return it.
protocol UnsavedAuthClientProtocol: Sendable {
    func session(for credential: AppleCredential) async throws -> Session
    func session(email: String, password: String) async throws -> Session
    /// Connects the Apple account to the account `session` is signed in to.
    func connect(_ credential: AppleCredential, to session: Session) async throws -> Session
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

    func session(for credential: AppleCredential) async throws -> Session {
        try await makeClient().signInWithIdToken(credentials: credential.supabaseCredentials)
    }

    func session(email: String, password: String) async throws -> Session {
        try await makeClient().signIn(email: email, password: password)
    }

    func connect(_ credential: AppleCredential, to session: Session) async throws -> Session {
        let client = makeClient()
        try await client.setSession(accessToken: session.accessToken, refreshToken: session.refreshToken)
        return try await client.linkIdentityWithIdToken(credentials: credential.supabaseCredentials)
    }
}

private extension AppleCredential {
    var supabaseCredentials: OpenIDConnectCredentials {
        OpenIDConnectCredentials(provider: .apple, idToken: idToken, nonce: nonce)
    }
}
