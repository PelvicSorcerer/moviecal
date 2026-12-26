import AuthenticationServices
import Foundation
import Observation

/// Shows what deleting the account does, then deletes it.
@Observable
@MainActor
final class DeleteAccountViewModel {
    enum LoadState: Equatable {
        case loading
        case loaded(AccountDeletionPreview)
        case failed
    }

    enum Problem: Equatable {
        case appleFailed, differentAppleAccount, unconfirmed, signInExpired, failed

        var message: String {
            switch self {
            case .appleFailed:
                "Apple couldn’t confirm it’s you. Your account was not deleted."
            case .differentAppleAccount:
                "This device uses a different Apple Account from the one you use with MovieCal. "
                    + "Your account was not deleted."
            case .unconfirmed:
                "The connection was lost, so it isn’t known whether your account was deleted. Try again to make sure."
            case .signInExpired:
                "Your sign-in is no longer valid. Sign out, then sign in again. "
                    + "If you can’t sign in, your account was already deleted."
            case .failed:
                "Your account could not be deleted. You are still signed in. Try again."
            }
        }
    }

    private(set) var state: LoadState = .loading
    private(set) var isDeleting = false
    private(set) var problem: Problem?
    /// Offered once Apple didn't work out. It includes closing Apple's sheet,
    /// because that is all someone without an Apple Account here can do.
    private(set) var canDeleteWithoutApple = false

    /// A request to delete reached the server without a clear success. From
    /// then on, a refused sign-in means the account is gone.
    private var mayBeDeleted = false
    private var usesApple = false
    private let apiClient: APIClient
    private let authStore: AuthStore

    init(apiClient: APIClient, authStore: AuthStore) {
        self.apiClient = apiClient
        self.authStore = authStore
    }

    /// Runs each time the page appears, because the person may be coming back
    /// from deleting one of the lists.
    func load() async {
        guard !isDeleting else { return }
        state = .loading
        do {
            let preview = try await apiClient.fetchAccountDeletionPreview()
            usesApple = preview.usesApple
            state = .loaded(preview)
        } catch {
            guard !Task.isCancelled else { return }
            if mayBeDeleted, error.needsSignIn { return await finish(appleAccessRemains: usesApple) }
            state = .failed
        }
    }

    /// Deletes the account, after the person confirmed. `approveWithApple` shows
    /// Apple's sheet and returns its one-time code.
    func delete(withoutApple: Bool = false, approveWithApple: () async throws -> String) async {
        guard case .loaded = state, !isDeleting else { return }
        isDeleting = true
        problem = nil
        authStore.isDeletingAccount = true
        defer {
            isDeleting = false
            // Kept while the account may be gone, so that Apple's news of the
            // ended access doesn't sign the person out without a word. Once it
            // is gone, `AuthStore` ends this when the sign-out arrives.
            if !mayBeDeleted, authStore.deletedAccount == nil { authStore.isDeletingAccount = false }
        }

        // Look first: approving with Apple again would renew its access to an
        // account that is already gone.
        if mayBeDeleted {
            do {
                _ = try await apiClient.fetchAccountDeletionPreview()
            } catch {
                if error.needsSignIn { return await finish(appleAccessRemains: usesApple) }
                problem = .unconfirmed
                return
            }
        }

        var code: String?
        if usesApple && !withoutApple {
            do {
                code = try await approveWithApple()
            } catch {
                canDeleteWithoutApple = true
                // Closing Apple's sheet is a choice, not a problem.
                if (error as? ASAuthorizationError)?.code != .canceled { problem = .appleFailed }
                return
            }
        }

        do {
            let appleAccess = try await apiClient.deleteAccount(appleAuthorizationCode: code)
            await finish(appleAccessRemains: appleAccess == .manual)
        } catch {
            await explain(error)
        }
    }

    private func explain(_ error: Error) async {
        switch error {
        case is AccountDeletionUnconfirmed:
            mayBeDeleted = true
            problem = .unconfirmed
        case APIClientError.serverError:
            mayBeDeleted = true
            problem = .failed
        case APIClientError.unexpectedStatus(code: 409, message: _):
            canDeleteWithoutApple = true
            problem = .differentAppleAccount
        case _ where error.needsSignIn:
            if mayBeDeleted { return await finish(appleAccessRemains: usesApple) }
            problem = .signInExpired
        default:
            problem = .failed
        }
    }

    private func finish(appleAccessRemains: Bool) async {
        mayBeDeleted = false
        problem = nil
        await authStore.finishDeletingAccount(appleAccessRemains: appleAccessRemains)
    }
}
