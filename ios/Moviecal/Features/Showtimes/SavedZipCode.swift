import Foundation

/// The ZIP codes for showtimes on this device: the home ZIP code, as the server
/// last gave it, and the one last searched. `AuthStore` clears both at sign-out.
struct SavedZipCode {
    private static let key = "showtimes-zip"
    private static let homeKey = "showtimes-home-zip"
    private static let signOutsKey = "showtimes-zip-sign-outs"
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// The last one searched without a home ZIP code. It stays on this device,
    /// apart from being sent with each search.
    var value: String? { read(Self.key) }

    /// For when the server can't be asked.
    var home: String? { read(Self.homeKey) }

    /// Where a lookup starts.
    var start: String? { home ?? value }

    /// Changes at sign-out, so that a late reply isn't kept for the next person.
    var signOuts: Int { defaults.integer(forKey: Self.signOutsKey) }

    func save(_ zip: String) {
        defaults.set(zip, forKey: Self.key)
    }

    func clear() {
        defaults.removeObject(forKey: Self.key)
        defaults.removeObject(forKey: Self.homeKey)
        defaults.set(signOuts + 1, forKey: Self.signOutsKey)
    }

    private func read(_ key: String) -> String? {
        defaults.string(forKey: key).flatMap { ShowtimesRules.isZipCode($0) ? $0 : nil }
    }
}

/// The home ZIP code is kept with the account, and may have changed on the website.
@MainActor
extension SavedZipCode {
    @discardableResult
    func refreshHome(with apiClient: APIClient) async throws -> String? {
        try await keepingHome { try await apiClient.fetchHomeZip() }
    }

    func saveHome(_ zip: String, with apiClient: APIClient) async throws {
        try await keepingHome { try await apiClient.saveHomeZip(zip) }
    }

    func removeHome(with apiClient: APIClient) async throws {
        try await keepingHome {
            try await apiClient.removeHomeZip()
            return nil
        }
    }

    @discardableResult
    private func keepingHome(_ request: () async throws -> String?) async throws -> String? {
        let before = signOuts
        let zip = try await request()
        guard signOuts == before else { throw CancellationError() }
        defaults.set(zip, forKey: Self.homeKey)
        return zip
    }
}

extension Error {
    /// What to say when a ZIP code or a location was refused or couldn't be sent.
    /// The server's own words for a ZIP code it doesn't know, or a place with none.
    func zipCodeText(or text: String) -> String {
        if let problem = self as? CurrentLocation.Problem { return problem.message }
        if case APIClientError.unexpectedStatus(422, let message?) = self as any Error { return message }
        return needsSignIn ? "Your session expired. Sign in again to continue." : text
    }
}
