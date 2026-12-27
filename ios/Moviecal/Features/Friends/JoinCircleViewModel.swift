import Foundation
import Observation

/// Joins a friends circle from a pasted or tapped link. The link is only ever in
/// memory, and goes when the sheet closes.
@Observable
@MainActor
final class JoinCircleViewModel {
    enum Step: Equatable {
        case paste
        case checking
        case invited(CirclePreview)
        /// The server gives one answer for every link that can't be used.
        case unavailable
        /// Only for a tapped link, which is kept while the person signs in.
        case needsSignIn
        /// Only for a tapped link. A link is pasted where there is no circle yet.
        case inAnotherCircle(String, invitedTo: String)
    }

    static let malformedMessage = "That isn’t a friends circle link. Paste the whole link you were sent."

    var text = "" {
        didSet { if text != oldValue { errorMessage = nil } }
    }
    /// Left empty: Apple's or Google's name for the person is never suggested.
    var name = "" {
        didSet { if name != oldValue { errorMessage = nil } }
    }
    private(set) var step = Step.paste
    private(set) var isJoining = false
    private(set) var errorMessage: String?

    private let friends: FriendsViewModel
    private let isTapped: Bool
    private var token: InviteToken?

    init(friends: FriendsViewModel) {
        self.friends = friends
        isTapped = false
    }

    /// For a link that was tapped outside the app. One with a bad token can't be used.
    init(friends: FriendsViewModel, tapped link: String) {
        self.friends = friends
        isTapped = true
        if friends.token(pasted: link) == nil {
            step = .unavailable
        } else {
            // Shown if the check fails, to try again.
            text = link
            step = .checking
        }
    }

    /// Checks the tapped link without a tap on Continue. Joins nothing.
    func checkTapped() async {
        guard step == .checking, let token = friends.token(pasted: text) else { return }
        await preview(token)
    }

    /// Shows what the link is for. Joins nothing.
    func check() async {
        guard step == .paste else { return }
        guard let token = friends.token(pasted: text) else {
            errorMessage = Self.malformedMessage
            return
        }
        await preview(token)
    }

    private func preview(_ token: InviteToken) async {
        step = .checking
        errorMessage = nil
        do {
            let preview = try await friends.preview(token)
            if isTapped, !preview.alreadyJoined {
                // The Friends tab may not have loaded yet. If this fails, the
                // server still says so when they join.
                await friends.refresh()
                if let circle = friends.circle {
                    step = .inAnotherCircle(circle.name, invitedTo: preview.circle.name)
                    return
                }
            }
            step = .invited(preview)
            self.token = token
        } catch APIClientError.notFound {
            step = .unavailable
        } catch where isTapped && error.needsSignIn {
            step = .needsSignIn
        } catch {
            let message = await friends.explain(error, "We couldn’t check this link. Try again.")
            step = .paste
            errorMessage = message
        }
    }

    /// Returns whether the person is in the circle now. Only possible from the
    /// step that shows what friends will see.
    func join() async -> Bool {
        guard case .invited(let preview) = step, let token, !isJoining else { return false }
        isJoining = true
        defer { isJoining = false }
        if preview.alreadyJoined {
            await friends.load()
            return true
        }
        guard CircleNameLimit.person.allows(name) else { return false }
        errorMessage = nil
        do {
            try await friends.join(token, memberName: name)
            return true
        } catch APIClientError.notFound {
            step = .unavailable
        } catch where isTapped && error.needsSignIn {
            step = .needsSignIn
        } catch {
            errorMessage = await friends.explain(error, "We couldn’t add you to this circle. Try again.")
        }
        return false
    }

    func pasteAnother() {
        token = nil
        text = ""
        step = .paste
    }
}

/// The server's limits. It counts the way Postgres does.
enum CircleNameLimit: Int {
    case circle = 80
    case person = 40

    func allows(_ name: String) -> Bool {
        1...rawValue ~= name.trimmingCharacters(in: .whitespacesAndNewlines).unicodeScalars.count
    }

    /// Why a name can't be used, once it is too long.
    func problem(with name: String) -> String? {
        allows(name) || name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? nil : "Names can be at most \(rawValue) characters."
    }
}
