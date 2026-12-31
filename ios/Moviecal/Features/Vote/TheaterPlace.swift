import CoreLocation
import Foundation
import Observation

/// The ZIP code a vote for a theater will be near, while someone sets it up. It
/// starts from the home ZIP code, and nothing chosen here is saved.
@Observable
@MainActor
final class TheaterPlace {
    private(set) var home: String?
    private(set) var isLoading = false
    private(set) var isLocating = false
    /// The person is typing one, or has to.
    private(set) var isEditing = false
    private(set) var problem: String?
    var draft = "" {
        didSet { problem = nil }
    }

    /// Chosen without typing.
    private var found: String?
    /// Goes up when an answer still on its way is no longer wanted.
    @ObservationIgnored private var round = 0
    private let apiClient: APIClient
    private let savedZip: SavedZipCode
    private let locate: @MainActor () async throws -> CLLocationCoordinate2D

    init(
        apiClient: APIClient,
        savedZip: SavedZipCode = SavedZipCode(),
        locate: @escaping @MainActor () async throws -> CLLocationCoordinate2D = { try await CurrentLocation().read() }
    ) {
        self.apiClient = apiClient
        self.savedZip = savedZip
        self.locate = locate
    }

    /// The complete ZIP code on screen, or nil.
    var zip: String? {
        guard isEditing else { return isLoading || isLocating ? nil : found }
        let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return ShowtimesRules.isZipCode(typed) && !isLocating ? typed : nil
    }

    /// Reads the home ZIP code again, and starts there unless the person chose another.
    /// One that is known already stays on screen meanwhile.
    func begin() async {
        guard !isEditing, !isLocating, found == home else { return }
        isLoading = found == nil
        round += 1
        let mine = round
        let signOuts = savedZip.signOuts
        let answer: String?
        do {
            answer = try await savedZip.refreshHome(with: apiClient)
        } catch {
            answer = signOuts == savedZip.signOuts ? savedZip.home : nil
        }
        guard mine == round else { return }
        isLoading = false
        // As when the person went back to watching at home.
        guard !Task.isCancelled else { return }
        home = answer
        found = answer
        if answer == nil { isEditing = true }
    }

    func edit() {
        stopWaiting()
        draft = ""
        isEditing = true
    }

    func goHome() {
        guard let home else { return }
        use(home)
    }

    /// Asks iOS for permission the first time. The location is used once, to find a
    /// ZIP code, and not kept.
    func useCurrentLocation() async {
        guard !isLocating else { return }
        stopWaiting()
        isLocating = true
        let mine = round
        do {
            let zip = try await apiClient.fetchNearestZip(to: locate())
            guard mine == round else { return }
            use(zip)
        } catch {
            guard mine == round else { return }
            isLocating = false
            isEditing = true
            problem = error.zipCodeText(or: "We couldn’t find a ZIP code for your location. Try again, or enter one.")
        }
    }

    private func use(_ zip: String) {
        stopWaiting()
        found = zip
        isEditing = false
    }

    private func stopWaiting() {
        round += 1
        isLoading = false
        isLocating = false
        problem = nil
    }
}
