import Foundation

/// The ZIP code last used for showtimes. It stays on this device, apart from
/// being sent with each search, and `AuthStore` clears it at sign-out.
struct SavedZipCode {
    private static let key = "showtimes-zip"
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var value: String? {
        defaults.string(forKey: Self.key).flatMap { ShowtimesRules.isZipCode($0) ? $0 : nil }
    }

    func save(_ zip: String) {
        defaults.set(zip, forKey: Self.key)
    }

    func clear() {
        defaults.removeObject(forKey: Self.key)
    }
}
