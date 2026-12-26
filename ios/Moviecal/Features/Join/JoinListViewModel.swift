import Foundation
import Observation

/// Joins a shared list from a pasted invite link. It lives above the sign-in
/// screen, so the link survives signing in again. The link is only ever in
/// memory, and closing the sheet drops it.
@Observable
@MainActor
final class JoinListViewModel {
    enum Step: Equatable {
        case paste
        case checking
        case invited(InvitePreview)
        /// The server gives one answer for every link that can't be used.
        case unavailable
        case needsSignIn
    }

    static let malformedMessage = "That isn’t a MovieCal invite link. Paste the whole link you were sent."
    static let checkFailedMessage = "We couldn’t check this link. Try again."
    static let joinFailedMessage = "We couldn’t add you to this list. Try again."

    var isPresented = false {
        didSet {
            if !isPresented, !isWaitingForSignIn { reset() }
        }
    }
    var text = "" {
        didSet {
            if text != oldValue { errorMessage = nil }
        }
    }
    private(set) var step = Step.paste
    private(set) var isJoining = false
    private(set) var errorMessage: String?
    /// The list to open once the sheet has closed.
    private(set) var joined: AcceptedInvite?

    private let apiClient: APIClient
    private var token: InviteToken?
    private var isWaitingForSignIn = false
    /// Answers to a link that was since dropped are ignored.
    private var run = 0

    init(apiClient: APIClient) {
        self.apiClient = apiClient
    }

    func start() {
        isWaitingForSignIn = false
        joined = nil
        reset()
        isPresented = true
    }

    func pasteAnother() {
        reset()
    }

    /// Shows what the link is for. Joins nothing.
    func check() async {
        guard step == .paste else { return }
        guard let token = InviteToken(pasted: text, site: apiClient.websiteURL) else {
            errorMessage = Self.malformedMessage
            return
        }
        self.token = token
        await preview(token)
    }

    func join() async {
        guard case .invited = step, let token, !isJoining else { return }
        let currentRun = run
        isJoining = true
        errorMessage = nil
        let result: Result<AcceptedInvite, Error>
        do {
            result = .success(try await apiClient.acceptInvite(token))
        } catch {
            result = .failure(error)
        }
        guard run == currentRun else { return }
        isJoining = false
        switch result {
        case .success(let accepted):
            joined = accepted
            isPresented = false
        case .failure(let error):
            if !settle(error) { errorMessage = Self.joinFailedMessage }
        }
    }

    // MARK: - Signing in

    /// Closes the sheet but keeps the link, so the sign-in screen can show.
    func waitForSignIn() {
        guard step == .needsSignIn else { return }
        isWaitingForSignIn = true
        isPresented = false
    }

    /// Picks up where `waitForSignIn()` left off. The link is checked again,
    /// since this may be another account, and nothing is joined without a tap.
    func resumeAfterSignIn() async {
        guard isWaitingForSignIn, let token else { return }
        isWaitingForSignIn = false
        step = .checking
        isPresented = true
        await preview(token)
    }

    func clearJoined() {
        joined = nil
    }

    // MARK: - Private

    private func preview(_ token: InviteToken) async {
        let currentRun = run
        step = .checking
        errorMessage = nil
        do {
            let preview = try await apiClient.previewInvite(token)
            guard run == currentRun else { return }
            step = .invited(preview)
        } catch {
            guard run == currentRun, !settle(error) else { return }
            // The pasted text is still there to try again.
            step = .paste
            errorMessage = Self.checkFailedMessage
        }
    }

    /// Moves to the step for an error that trying again won't fix.
    private func settle(_ error: Error) -> Bool {
        if error.needsSignIn {
            step = .needsSignIn
        } else if case APIClientError.notFound = error {
            step = .unavailable
        } else {
            return false
        }
        return true
    }

    private func reset() {
        run += 1
        token = nil
        text = ""
        step = .paste
        isJoining = false
        errorMessage = nil
    }
}
