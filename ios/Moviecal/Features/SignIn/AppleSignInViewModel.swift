import Auth
import AuthenticationServices
import Foundation
import Observation

/// Drives Sign in with Apple, including the question that keeps someone who
/// already has an account from ending up with two. Nothing is saved on the
/// device until that is settled.
@Observable
@MainActor
final class AppleSignInViewModel {
    /// An approved Apple sign-in that is waiting for the person's answer.
    private struct Pending {
        let credential: AppleCredential
        /// The unused account Supabase just made. `nil` when it made none
        /// (new sign-ups are off) or when it has already been removed.
        var newSession: Session?
    }

    enum Question: Equatable {
        /// A new account exists: keep it, or connect Apple to another one?
        case createOrConnect
        /// No new account can be made, so connecting is the only way.
        case connectOnly
    }

    private(set) var question: Question?
    private(set) var isWorking = false
    private(set) var errorMessage: String?

    private var pending: Pending?
    private var nonce: AppleNonce?
    private let authStore: AuthStore
    private let unsavedClient: any UnsavedAuthClientProtocol
    private let makeAPIClient: (_ accessToken: String) -> APIClient

    init(
        authStore: AuthStore,
        unsavedClient: any UnsavedAuthClientProtocol,
        makeAPIClient: @escaping (_ accessToken: String) -> APIClient
    ) {
        self.authStore = authStore
        self.unsavedClient = unsavedClient
        self.makeAPIClient = makeAPIClient
    }

    // MARK: - Apple's sheet

    /// Asks only for the email address: moviecal never shows a name.
    func prepare(_ request: ASAuthorizationAppleIDRequest) {
        let nonce = AppleNonce()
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
                errorMessage = Self.signInFailed
                return
            }
            await signIn(with: AppleCredential(idToken: token, nonce: nonce.value, userID: apple.user))
        case .failure(let error):
            // Closing Apple's sheet is a choice, not a problem.
            if (error as? ASAuthorizationError)?.code != .canceled {
                errorMessage = Self.signInFailed
            }
        }
    }

    // MARK: - Signing in

    func signIn(with credential: AppleCredential) async {
        await work { [self] in
            do {
                let session = try await unsavedClient.session(for: credential)

                if try await makeAPIClient(session.accessToken).isNewAccount() {
                    pending = Pending(credential: credential, newSession: session)
                    question = .createOrConnect
                } else {
                    try await authStore.adopt(session, appleUserID: credential.userID)
                }
            } catch let error as AuthError where error.errorCode == .signupDisabled {
                pending = Pending(credential: credential, newSession: nil)
                question = .connectOnly
            } catch {
                // Includes not being able to tell whether the account is new:
                // signing in anyway could leave the person with two accounts.
                errorMessage = Self.signInFailed
            }
        }
    }

    // MARK: - Answering the question

    func createAccount() async {
        guard let pending, let session = pending.newSession else { return }

        await work { [self] in
            do {
                try await makeAPIClient(session.accessToken).keepNewAccount()
                try await authStore.adopt(session, appleUserID: pending.credential.userID)
                reset()
            } catch APIClientError.authenticationExpired {
                errorMessage = Self.tookTooLong
            } catch {
                errorMessage = "Unable to create your account. Try again."
            }
        }
    }

    /// Connects Apple to the account with this email and password. The unused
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
                    question = .connectOnly
                }

                let connected = try await unsavedClient.connect(pending.credential, to: existing)
                try await authStore.adopt(connected, appleUserID: pending.credential.userID)
                reset()
            } catch {
                errorMessage = Self.connectMessage(for: error)
            }
        }
    }

    /// Leaves the question unanswered. The next Apple sign-in asks again.
    func cancel() {
        guard !isWorking else { return }
        reset()
    }

    func clearError() {
        errorMessage = nil
    }

    // MARK: - Helpers

    private static let signInFailed = "Unable to sign in with Apple. Try again."
    private static let tookTooLong = "This took too long. Cancel, then continue with Apple again."
    private static let inUse = "Another MovieCal account already uses this Apple Account."

    private static func connectMessage(for error: Error) -> String {
        switch error {
        case let error as AuthError where error.errorCode == .invalidCredentials:
            "Check your email and password and try again."
        case let error as AuthError where error.errorCode == .identityAlreadyExists:
            inUse
        case APIClientError.unexpectedStatus(code: 409, message: _):
            inUse
        case APIClientError.unexpectedStatus(code: 410, message: _):
            tookTooLong
        default:
            "Unable to connect Apple. Try again."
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
        question = nil
        errorMessage = nil
    }
}
