import Foundation

/// Earlier versions let iOS save the replies that hold list members' emails in
/// the app's network cache. This empties that cache once after updating. It
/// also drops saved posters, which download again when next shown.
struct NetworkCacheCleanup {
    static let doneKey = "networkCacheClearedOfMemberEmails"

    var cache: URLCache = .shared
    var defaults: UserDefaults = .standard
    /// iOS deletes the saved files a moment after being asked. Waiting before
    /// calling it done means an app closed too soon tries again next launch.
    var settlingTime: Duration = .seconds(10)

    func runIfNeeded() async {
        guard !defaults.bool(forKey: Self.doneKey) else { return }
        cache.removeAllCachedResponses()
        do {
            try await Task.sleep(for: settlingTime)
        } catch {
            return
        }
        defaults.set(true, forKey: Self.doneKey)
    }
}
