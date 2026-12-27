import Auth
import AuthenticationServices
import Foundation
import Observation

/// Observable auth state for the app shell, backed by a
/// `SupabaseAuthClientProtocol`. `state` updates itself by observing
/// `authStateChanges`, so a successful `signIn`/`signOut` is reflected
/// automatically once the client emits the corresponding event — callers
/// don't update `state` directly.
@Observable
@MainActor
public final class AuthStore {
    public private(set) var state: AuthState = .unknown
    /// Apple's identifier for the person, when this device signed in to the
    /// current account with Apple.
    private(set) var appleUserID: String?
    /// Set once the person has deleted their account, until someone signs in.
    private(set) var deletedAccount: DeletedAccountNotice?
    /// Deleting an account ends its Apple access, which iOS then reports. While
    /// this is on, that doesn't sign the person out before they are told.
    var isDeletingAccount = false

    private let authClient: any SupabaseAuthClientProtocol
    private let appleUsers: AppleUserStore
    private let savedZip: SavedZipCode
    private let siriDonations: SiriAddDonations
    /// Runs the sign-out it is given, with anything that has to happen while the
    /// person is still signed in.
    private let aroundSignOut: SignOutWrapper
    private let onAccount: (User?) -> Void
    private let appleCredentialState: AppleCredentialStateCheck
    // `Task.cancel()` is safe to call from any thread, and `deinit` on a
    // `@MainActor` class runs nonisolated — this property must be too so
    // `deinit` can cancel the observation loop without hopping actors.
    private nonisolated(unsafe) var observationTask: Task<Void, Never>?

    init(
        authClient: any SupabaseAuthClientProtocol,
        appleUsers: AppleUserStore = AppleUserStore(storage: InMemoryAuthStorage()),
        savedZip: SavedZipCode = SavedZipCode(),
        siriDonations: SiriAddDonations = SiriAddDonations(),
        aroundSignOut: @escaping SignOutWrapper = { try await $0() },
        onAccount: @escaping (User?) -> Void = { _ in },
        appleCredentialState: @escaping AppleCredentialStateCheck = systemAppleCredentialState
    ) {
        self.authClient = authClient
        self.appleUsers = appleUsers
        self.savedZip = savedZip
        self.siriDonations = siriDonations
        self.aroundSignOut = aroundSignOut
        self.onAccount = onAccount
        self.appleCredentialState = appleCredentialState
        observationTask = Task { [weak self] in
            guard let self else { return }
            for await (event, session) in authClient.authStateChanges {
                if Task.isCancelled { return }
                if event == .signedOut {
                    appleUsers.clear()
                    savedZip.clear()
                    siriDonations.clear()
                    self.isDeletingAccount = false
                }
                if event == .signedIn {
                    self.deletedAccount = nil
                    self.isDeletingAccount = false
                }
                self.apply(session: session)
                if event == .initialSession { await self.checkAppleCredential() }
            }
        }
    }

    deinit {
        observationTask?.cancel()
    }

    /// Signs in with email/password. Throws on invalid credentials or a
    /// transport failure; `state` only changes once the client confirms the
    /// session via `authStateChanges`.
    public func signIn(email: String, password: String) async throws {
        try await authClient.signIn(email: email, password: password)
    }

    /// Makes a session from Apple or Google the app's session. `appleUserID` is
    /// `nil` for Google.
    func adopt(_ session: Session, appleUserID: String?) async throws {
        if let appleUserID {
            try appleUsers.save(appleUserID: appleUserID, accountID: session.user.id)
        }
        try await authClient.adopt(session)
    }

    /// Signs out on this device if the person stopped using Apple with this app
    /// or changed the device's Apple Account. Apple asks apps to check this at
    /// launch and when it says a credential was revoked.
    func checkAppleCredential() async {
        guard !isDeletingAccount, let checkedUserID = appleUserID else { return }

        switch await appleCredentialState(checkedUserID) {
        case .revoked, .notFound:
            // The person may have signed out or switched accounts meanwhile.
            guard !isDeletingAccount, appleUserID == checkedUserID else { return }
            // The local session is gone even if telling the server fails.
            try? await authClient.signOutOnThisDevice()
        default:
            break
        }
    }

    /// Ends a session the server no longer accepts, so the person can sign in
    /// again. The local session is gone even if telling the server fails.
    func endSession() async {
        guard state != .signedOut else { return }
        try? await authClient.signOutOnThisDevice()
    }

    /// Clears this device after the account was deleted, and says so on the
    /// sign-in screen. The local session is gone even if telling the server fails.
    func finishDeletingAccount(appleAccessRemains: Bool) async {
        deletedAccount = DeletedAccountNotice(appleAccessRemains: appleAccessRemains)
        try? await authClient.signOutOnThisDevice()
    }

    /// Signs out and clears the persisted Keychain session.
    public func signOut() async throws {
        try await aroundSignOut { try await authClient.signOut() }
    }

    private func apply(session: Session?) {
        appleUserID = session.flatMap { appleUsers.appleUserID(for: $0.user.id) }
        onAccount(session?.user)
        state = session.map { .signedIn(email: $0.user.email) } ?? .signedOut
    }
}

typealias SignOutWrapper = @MainActor (() async throws -> Void) async throws -> Void

/// What the sign-in screen says after an account was deleted.
struct DeletedAccountNotice: Equatable {
    /// The person has to remove MovieCal from their Apple Account themselves.
    let appleAccessRemains: Bool
}
