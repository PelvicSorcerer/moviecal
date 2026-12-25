import Foundation
import Observation
import UIKit

/// Loads the signed-in user's calendar subscription URL from
/// `GET /api/v1/calendar-token` through `APIClient`, and rotates it via
/// `POST /api/v1/calendar-token`. The URL embeds a bearer credential for the
/// calendar feed (`docs/api/v1-contract.md`) — this type never logs it, only
/// ever exposing it to callers that render or share it explicitly.
@Observable
@MainActor
final class CalendarSubscriptionViewModel {
    enum LoadState: Equatable {
        case idle
        case loading
        case loaded(URL)
        case failed(String)
    }

    private(set) var state: LoadState = .idle

    /// Rotation requires the user to confirm the action from the section
    /// view before `confirmRotation()` fires the actual request — this flag
    /// gates that confirmation and is what `requestRotation()`/
    /// `cancelRotation()` toggle.
    private(set) var isConfirmingRotation = false
    private(set) var isRotating = false
    private(set) var rotationErrorMessage: String?
    /// Set once the current link is on the clipboard; cleared when the link changes.
    private(set) var didCopyLink = false
    private(set) var appleCalendarFailed = false

    private let apiClient: APIClient
    private let copyToClipboard: (String) -> Void

    init(
        apiClient: APIClient,
        copyToClipboard: @escaping (String) -> Void = { UIPasteboard.general.string = $0 }
    ) {
        self.apiClient = apiClient
        self.copyToClipboard = copyToClipboard
    }

    /// The `webcal:` form of the feed link, which makes iOS offer to subscribe
    /// rather than download the file. Same rewrite as the website.
    static func webcalURL(for url: URL) -> URL? {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              ["http", "https"].contains(components.scheme?.lowercased())
        else { return nil }
        components.scheme = "webcal"
        return components.url
    }

    func copyLink() {
        guard case .loaded(let url) = state, !isRotating else { return }
        copyToClipboard(url.absoluteString)
        didCopyLink = true
    }

    /// `open` hands the address to the system and reports whether anything took it.
    func openInAppleCalendar(using open: (URL, @escaping (Bool) -> Void) -> Void) {
        guard case .loaded(let url) = state, !isRotating,
              let webcal = Self.webcalURL(for: url)
        else { return }
        appleCalendarFailed = false
        open(webcal) { [weak self] accepted in
            self?.appleCalendarFailed = !accepted
        }
    }

    func load() async {
        state = .loading
        didCopyLink = false
        appleCalendarFailed = false
        do {
            let url = try await apiClient.fetchCalendarSubscriptionURL()
            state = .loaded(url)
        } catch {
            state = .failed("Unable to load your calendar subscription link. Try again.")
        }
    }

    func requestRotation() {
        guard case .loaded = state else { return }
        rotationErrorMessage = nil
        isConfirmingRotation = true
    }

    func cancelRotation() {
        isConfirmingRotation = false
    }

    /// Rotates the token. On failure, `state` is left untouched — the
    /// previously displayed URL is still valid — and the error surfaces
    /// through `rotationErrorMessage` instead.
    func confirmRotation() async {
        isConfirmingRotation = false
        isRotating = true
        defer { isRotating = false }
        do {
            let url = try await apiClient.rotateCalendarSubscriptionURL()
            state = .loaded(url)
            rotationErrorMessage = nil
            didCopyLink = false
            appleCalendarFailed = false
        } catch {
            rotationErrorMessage = "Unable to reset your calendar link. Try again."
        }
    }

    func dismissRotationError() {
        rotationErrorMessage = nil
    }
}
