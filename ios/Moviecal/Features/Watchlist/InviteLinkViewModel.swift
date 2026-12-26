import Foundation
import Observation
import UIKit

/// Creates, replaces and turns off a shared list's invite link
/// (`docs/api/v1-contract.md`, "Shared invite link management").
///
/// Anyone holding the link can join the list, so it is kept only here, in
/// memory, for as long as the invite screen is open. Never log or save it.
/// The server cannot say whether a link already exists, so nothing here claims
/// to know until the person creates one or turns it off.
@Observable
@MainActor
final class InviteLinkViewModel {
    enum Activity: Equatable {
        case creating
        case turningOff
    }

    enum Notice: Equatable {
        case created
        case replaced
        case turnedOff

        var message: String {
            switch self {
            case .created: "Invite link created. Any earlier link no longer works."
            case .replaced: "New invite link created. The old link no longer works."
            case .turnedOff: "The invite link is off. Nobody new can join with it."
            }
        }
    }

    /// The link just created. Gone once the screen closes.
    private(set) var link: URL?
    private(set) var activity: Activity?
    private(set) var notice: Notice?
    private(set) var errorMessage: String?
    private(set) var didCopyLink = false
    /// The list is gone, or this person no longer owns it.
    private(set) var isUnavailable = false

    let watchlistId: String
    let listName: String
    private let apiClient: APIClient
    private let copyToClipboard: (String) -> Void

    init(
        watchlistId: String,
        listName: String,
        apiClient: APIClient,
        copyToClipboard: @escaping (String) -> Void = { UIPasteboard.general.string = $0 }
    ) {
        self.watchlistId = watchlistId
        self.listName = listName
        self.apiClient = apiClient
        self.copyToClipboard = copyToClipboard
    }

    /// Makes a new link, which turns off any earlier one.
    func create() async {
        guard begin(.creating) else { return }
        defer { activity = nil }
        do {
            let isReplacing = link != nil
            link = try await apiClient.createInviteLink(watchlistId: watchlistId)
            didCopyLink = false
            notice = isReplacing ? .replaced : .created
        } catch {
            handle(error, message: "We couldn’t create an invite link. Try again.")
        }
    }

    /// Turns the link off without making another. People who already joined
    /// stay on the list.
    func turnOff() async {
        guard begin(.turningOff) else { return }
        defer { activity = nil }
        do {
            try await apiClient.revokeInviteLink(watchlistId: watchlistId)
            clearLink()
            notice = .turnedOff
        } catch {
            handle(error, message: "We couldn’t turn off the invite link. Try again.")
        }
    }

    func copyLink() {
        guard let link, activity == nil else { return }
        copyToClipboard(link.absoluteString)
        didCopyLink = true
    }

    private func begin(_ newActivity: Activity) -> Bool {
        guard activity == nil, !isUnavailable else { return false }
        activity = newActivity
        notice = nil
        errorMessage = nil
        return true
    }

    private func clearLink() {
        link = nil
        didCopyLink = false
    }

    private func handle(_ error: Error, message: String) {
        switch error {
        case APIClientError.notFound, APIClientError.accessDenied:
            clearLink()
            isUnavailable = true
        case APIClientError.transportFailed, APIClientError.decodingFailed, APIClientError.unexpectedStatus:
            // The server may have acted before the reply was lost, so a link
            // on screen may be dead. Don't let it be sent.
            if link == nil {
                errorMessage = message
            } else {
                clearLink()
                errorMessage = message + " The link you had may no longer work."
            }
        default:
            // The server said no, and leaves the link as it was.
            errorMessage = message
        }
    }
}
