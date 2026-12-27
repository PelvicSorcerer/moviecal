import Foundation
import Observation

/// Joins a shared list from an invite link, pasted or tapped. It lives above the sign-in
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
            if !isPresented, !isWaitingForSignIn, !isWaitingToShow { reset() }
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
    /// Whether a link is being kept until someone signs in.
    private(set) var isWaitingForSignIn = false
    /// Whether an invite is ready but may not cover what is open now.
    private(set) var isWaitingToShow = false
    /// Exposed so tests can await the check of a link that wasn't pasted.
    private(set) var linkCheck: Task<Void, Never>?
    /// Answers to a link that was since dropped are ignored.
    private var run = 0

    init(apiClient: APIClient) {
        self.apiClient = apiClient
    }

    func start() {
        isWaitingForSignIn = false
        isWaitingToShow = false
        joined = nil
        reset()
        isPresented = true
    }

    /// Takes a link that was tapped outside the app, in place of any other one.
    /// It shows once someone has signed in and nothing else is open. Returns
    /// false if it isn't an invite link, and never logs it.
    func open(_ link: URL, isSignedIn: Bool) -> Bool {
        guard InviteToken.isInviteLink(link, site: apiClient.websiteURL) else { return false }
        // The answer to a join must reach the person who asked for it.
        guard !isJoining else { return true }
        isWaitingForSignIn = false
        reset()
        token = InviteToken(pasted: link.absoluteString, site: apiClient.websiteURL)
        if token == nil {
            step = .unavailable
        } else {
            // Shown if the check fails, to try again.
            text = link.absoluteString
        }
        if token != nil, !isSignedIn {
            hold()
        } else {
            isWaitingToShow = true
            if isPresented { show() }
        }
        return true
    }

    /// Opens the sheet for an invite that was waiting, and checks its link.
    func show() {
        guard isWaitingToShow else { return }
        isWaitingToShow = false
        isPresented = true
        guard let token else { return }
        step = .checking
        linkCheck = Task { await preview(token) }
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
        hold()
    }

    /// Keeps an open link when the session ends, as when an account is deleted
    /// while the invite waits behind Settings.
    func signedOut() {
        guard token != nil, step != .unavailable, !isJoining, !isWaitingForSignIn else { return }
        hold()
    }

    /// Picks up a link that was kept for signing in. The link is checked again,
    /// since this may be another account, and nothing is joined without a tap.
    func resumeAfterSignIn() {
        guard isWaitingForSignIn else { return }
        isWaitingForSignIn = false
        isWaitingToShow = true
    }

    func clearJoined() {
        joined = nil
    }

    // MARK: - Private

    private func hold() {
        run += 1
        isWaitingForSignIn = true
        isWaitingToShow = false
        isPresented = false
    }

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
