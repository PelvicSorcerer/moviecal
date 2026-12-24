import Auth
import AuthenticationServices
import Foundation

/// Remembers which Apple user signed in to which moviecal account on this
/// device. It pairs the two, so a record left over from another account never
/// applies to the current one.
struct AppleUserStore: Sendable {
    private struct Record: Codable {
        let appleUserID: String
        let accountID: UUID
    }

    private static let key = "apple-user"
    private let storage: any AuthLocalStorage

    init(storage: any AuthLocalStorage) {
        self.storage = storage
    }

    static let keychain = AppleUserStore(
        storage: KeychainLocalStorage(service: "com.pelvicsorcerer.moviecal.apple-user")
    )

    func save(appleUserID: String, accountID: UUID) throws {
        let record = Record(appleUserID: appleUserID, accountID: accountID)
        try storage.store(key: Self.key, value: JSONEncoder().encode(record))
    }

    func appleUserID(for accountID: UUID) -> String? {
        guard
            let data = try? storage.retrieve(key: Self.key),
            let record = try? JSONDecoder().decode(Record.self, from: data),
            record.accountID == accountID
        else { return nil }
        return record.appleUserID
    }

    func clear() {
        try? storage.remove(key: Self.key)
    }
}

/// Asks the system whether a person still uses Apple with this app. This is a
/// local check. `nil` means the system could not say.
typealias AppleCredentialStateCheck =
    @Sendable (String) async -> ASAuthorizationAppleIDProvider.CredentialState?

let systemAppleCredentialState: AppleCredentialStateCheck = { userID in
    try? await ASAuthorizationAppleIDProvider().credentialState(forUserID: userID)
}

/// Keeps values in memory only.
final class InMemoryAuthStorage: AuthLocalStorage, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: Data] = [:]

    func store(key: String, value: Data) throws {
        lock.withLock { values[key] = value }
    }

    func retrieve(key: String) throws -> Data? {
        lock.withLock { values[key] }
    }

    func remove(key: String) throws {
        lock.withLock { values[key] = nil }
    }
}
