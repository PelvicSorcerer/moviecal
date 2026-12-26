import Foundation
import GoogleSignIn
import UIKit

/// What Google hands back after a person approves signing in.
struct GoogleTokens: Equatable, Sendable {
    /// The identity token Supabase verifies. Never logged or stored.
    let idToken: String
    /// Supabase checks that it belongs with the identity token. The app never
    /// calls Google with it.
    let accessToken: String
}

/// Shows Google's page and returns what the person approved, or `nil` if they
/// closed it. Google gets the nonce already hashed.
typealias GoogleSignInRequest = @MainActor (_ hashedNonce: String) async throws -> GoogleTokens?

enum GoogleSignInError: Error {
    case noWindow
    case noIdentityToken
}

/// Google's own library, set up by the `GIDClientID` and `GIDServerClientID`
/// Info.plist keys. Both are public identifiers; an iOS client has no secret.
/// Naming the website's client as the server makes Google issue the identity
/// token to it, which is the client Supabase already accepts.
///
/// `nil` when the build has no client ID: the library raises an exception then,
/// so the app must not offer Google.
func systemGoogleSignIn(bundle: Bundle = .main) -> GoogleSignInRequest? {
    guard
        let clientID = bundle.object(forInfoDictionaryKey: "GIDClientID") as? String,
        !clientID.isEmpty, !clientID.hasPrefix(".")
    else { return nil }

    return { hashedNonce in
        guard let presenter = frontViewController() else { throw GoogleSignInError.noWindow }
        let google = GIDSignIn.sharedInstance

        do {
            let user = try await google.signIn(
                withPresenting: presenter, hint: nil, additionalScopes: nil, nonce: hashedNonce
            ).user
            // The library saves Google's tokens in the Keychain. moviecal has its
            // own session and never needs them again.
            defer { google.signOut() }
            guard let idToken = user.idToken?.tokenString else { throw GoogleSignInError.noIdentityToken }
            return GoogleTokens(idToken: idToken, accessToken: user.accessToken.tokenString)
        } catch let error as GIDSignInError where error.code == .canceled {
            return nil
        }
    }
}

/// The screen on top in the window the person is using.
@MainActor
private func frontViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive && $0.keyWindow != nil }
    var front = (scene ?? scenes.first { $0.keyWindow != nil })?.keyWindow?.rootViewController
    while let presented = front?.presentedViewController { front = presented }
    return front
}
