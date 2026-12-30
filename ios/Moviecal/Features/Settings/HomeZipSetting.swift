import Foundation
import Observation

/// The home ZIP code in Settings, which the website shares.
@Observable
@MainActor
final class HomeZipSetting {
    private(set) var zip: String?
    /// Whether the server said what it is.
    private(set) var isKnown = false
    private(set) var isWorking = false
    private(set) var errorMessage: String?
    private(set) var draftError: String?
    var draft = "" {
        didSet { draftError = nil }
    }

    private let apiClient: APIClient
    private let savedZip: SavedZipCode
    @ObservationIgnored private var account: UUID?
    /// Goes up with each save or remove, so that an older check can't undo one.
    @ObservationIgnored private var changes = 0

    init(apiClient: APIClient, savedZip: SavedZipCode = SavedZipCode()) {
        self.apiClient = apiClient
        self.savedZip = savedZip
        zip = savedZip.home
    }

    func accountChanged(to id: UUID?) {
        guard id != account else { return }
        account = id
        zip = savedZip.home
        isKnown = false
        errorMessage = nil
        draft = ""
    }

    func load() async {
        guard !isWorking else { return }
        errorMessage = nil
        let asked = account
        let before = changes
        do {
            let zip = try await savedZip.refreshHome(with: apiClient)
            guard asked == account, before == changes else { return }
            self.zip = zip
            isKnown = true
        } catch {
            guard asked == account, before == changes, !Task.isCancelled else { return }
            zip = savedZip.home
            errorMessage = error.zipCodeText(or: "We couldn’t check your home ZIP code.")
        }
    }

    /// A ZIP code searched on this device, offered once the server said there is no
    /// home ZIP code, so that saving it can't replace one unseen.
    var offeredZip: String? { isKnown && zip == nil ? savedZip.value : nil }

    func edit() {
        draft = zip ?? offeredZip ?? ""
    }

    /// Whether it was saved.
    func save() async -> Bool {
        let zip = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard ShowtimesRules.isZipCode(zip) else {
            draftError = "Enter a five-digit ZIP code."
            return false
        }
        draftError = await change(to: zip, orSay: "We couldn’t save your home ZIP code. Try again.") {
            try await savedZip.saveHome(zip, with: apiClient)
        }
        return draftError == nil
    }

    func remove() async {
        errorMessage = await change(to: nil, orSay: "We couldn’t remove your home ZIP code. Try again.") {
            try await savedZip.removeHome(with: apiClient)
        }
    }

    /// Returns what went wrong.
    private func change(to zip: String?, orSay text: String, _ work: () async throws -> Void) async -> String? {
        guard !isWorking else { return nil }
        isWorking = true
        changes += 1
        defer { isWorking = false }
        do {
            try await work()
            self.zip = zip
            isKnown = true
            errorMessage = nil
            return nil
        } catch {
            return error.zipCodeText(or: text)
        }
    }
}
