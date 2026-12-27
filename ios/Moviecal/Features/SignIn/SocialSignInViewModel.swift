import Auth
import AuthenticationServices
import Foundation
import Observation

/// Drives signing in with Apple or Google, including the question that keeps someone who
/// already has an account from ending up with two. Nothing is saved on the
/// device until that is settled.
@Observable
@MainActor
final class SocialSignInViewModel {
    /// An approved sign-in that is waiting for the person's answer.
    private struct Pending {
        let credential: SocialCredential
        let question: Question
        /// The unused account Supabase just made. `nil` when it made none
        /// (new sign-ups are off) or when it has already been removed.
        var newSession: Session?
    }

    enum Question: Equatable {
        /// A new account exists: keep it, or connect this sign-in to another one?
        case createOrConnect
        /// No new account can be made, so connecting is the only way.
        case connectOnly
    }

    var question: Question? { pending?.question }
    /// Who the person last chose to continue with, which is who the question is
    /// about. It outlives the answer, because the question is still on screen
    /// while it slides away.
    private(set) var provider = SocialProvider.apple
    var offersGoogle: Bool { requestGoogle != nil }
    private(set) var isWorking = false
    private(set) var errorMessage: String?

    private var pending: Pending?
    private var nonce: SignInNonce?
    private let authStore: AuthStore
    private let unsavedClient: any UnsavedAuthClientProtocol
    private let requestGoogle: GoogleSignInRequest?
    private let makeAPIClient: (_ accessToken: String) -> APIClient

    init(
        authStore: AuthStore,
        unsavedClient: any UnsavedAuthClientProtocol,
        requestGoogle: GoogleSignInRequest? = nil,
        makeAPIClient: @escaping (_ accessToken: String) -> APIClient
    ) {
        self.authStore = authStore
        self.unsavedClient = unsavedClient
        self.requestGoogle = requestGoogle
        self.makeAPIClient = makeAPIClient
    }

    /// Asks only for the email address: moviecal never shows a name.
    func prepare(_ request: ASAuthorizationAppleIDRequest) {
        let nonce = SignInNonce()
        self.nonce = nonce
        errorMessage = nil
        request.requestedScopes = [.email]
        request.nonce = nonce.sha256
    }

    func finish(_ result: Result<ASAuthorization, Error>) async {
        let nonce = nonce
        self.nonce = nil

        switch result {
        case .success(let authorization):
            guard
                let nonce,
                let apple = authorization.credential as? ASAuthorizationAppleIDCredential,
                let token = apple.identityToken.flatMap({ String(data: $0, encoding: .utf8) })
            else {
                errorMessage = Self.signInFailed(.apple)
                return
            }
            await signIn(with: SocialCredential(
                idToken: token, nonce: nonce.value, source: .apple(userID: apple.user)
            ))
        case .failure(let error):
            // Closing Apple's sheet is a choice, not a problem.
            if (error as? ASAuthorizationError)?.code != .canceled {
                errorMessage = Self.signInFailed(.apple)
            }
        }
    }

    func continueWithGoogle() async {
        guard let requestGoogle else { return }

        await work { [self] in
            provider = .google
            let nonce = SignInNonce()
            do {
                // Closing Google's page is a choice, not a problem.
                guard let tokens = try await requestGoogle(nonce.sha256) else { return }
                await authenticate(SocialCredential(
                    idToken: tokens.idToken,
                    nonce: nonce.value,
                    source: .google(accessToken: tokens.accessToken)
                ))
            } catch {
                errorMessage = Self.signInFailed(.google)
            }
        }
    }

    func signIn(with credential: SocialCredential) async {
        await work { await authenticate(credential) }
    }

    private func authenticate(_ credential: SocialCredential) async {
        provider = credential.provider
        do {
            let session = try await unsavedClient.session(for: credential)

            if try await makeAPIClient(session.accessToken).isNewAccount() {
                pending = Pending(credential: credential, question: .createOrConnect, newSession: session)
            } else {
                try await authStore.adopt(session, appleUserID: credential.appleUserID)
            }
        } catch let error as AuthError where error.errorCode == .signupDisabled {
            pending = Pending(credential: credential, question: .connectOnly, newSession: nil)
        } catch {
            // Includes not being able to tell whether the account is new:
            // signing in anyway could leave the person with two accounts.
            errorMessage = Self.signInFailed(credential.provider)
        }
    }

    func createAccount() async {
        guard let pending else { return }
        // Already removed, by an attempt to connect that then failed.
        guard let session = pending.newSession else { return errorMessage = Self.tookTooLong(pending.credential.provider) }

        await work { [self] in
            do {
                try await makeAPIClient(session.accessToken).keepNewAccount()
                try await authStore.adopt(session, appleUserID: pending.credential.appleUserID)
                reset()
            } catch APIClientError.authenticationExpired {
                errorMessage = Self.tookTooLong(pending.credential.provider)
            } catch {
                errorMessage = "Unable to create your account. Try again."
            }
        }
    }

    /// Connects Apple or Google to the account with this email and password. The unused
    /// new account is removed only after the password proves the other one.
    func connect(email: String, password: String) async {
        guard let pending else { return }

        await work { [self] in
            do {
                let existing = try await unsavedClient.session(email: email, password: password)

                if let newSession = pending.newSession {
                    try await makeAPIClient(existing.accessToken)
                        .discardNewAccount(accessToken: newSession.accessToken)
                    // If connecting fails now, trying again must not remove it again.
                    self.pending?.newSession = nil
                }

                let connected = try await unsavedClient.connect(pending.credential, to: existing)
                try await authStore.adopt(connected, appleUserID: pending.credential.appleUserID)
                reset()
            } catch {
                errorMessage = Self.connectMessage(for: error, provider: pending.credential.provider)
            }
        }
    }

    /// Leaves the question unanswered. The next sign-in asks again.
    func cancel() {
        guard !isWorking else { return }
        reset()
    }

    func clearError() { errorMessage = nil }

    private static func signInFailed(_ provider: SocialProvider) -> String {
        "Unable to sign in with \(provider.name). Try again."
    }

    private static func tookTooLong(_ provider: SocialProvider) -> String {
        "This took too long. Cancel, then continue with \(provider.name) again."
    }

    private static func connectMessage(for error: Error, provider: SocialProvider) -> String {
        let inUse = "Another MovieCal account already uses this \(provider.name) Account."

        return switch error {
        case let error as AuthError where error.errorCode == .invalidCredentials:
            "Check your email and password and try again."
        case let error as AuthError where error.errorCode == .identityAlreadyExists:
            inUse
        case APIClientError.unexpectedStatus(code: 409, message: _):
            inUse
        case APIClientError.unexpectedStatus(code: 410, message: _):
            tookTooLong(provider)
        default:
            error.tooManyTriesText ?? "Unable to connect \(provider.name). Try again."
        }
    }

    private func work(_ operation: () async -> Void) async {
        guard !isWorking else { return }
        isWorking = true
        errorMessage = nil
        await operation()
        isWorking = false
    }

    private func reset() {
        pending = nil
        clearError()
    }
}
