import Foundation
import Observation

/// The movies the person and their friends all want to see, and which of them
/// are new since the person last looked at the Friends tab.
///
/// The phone keeps only movie ids, under the person's id in the circle. That id
/// belongs to one account in one circle, so nobody else sees these marks.
@Observable
@MainActor
final class SharedMovies {
    private static let key = "friends-movies-seen"

    /// Nil until loaded.
    private(set) var movies: [SharedMovie]?
    private(set) var loadFailed = false
    /// Marked until the person leaves the tab.
    private(set) var newIds: Set<Int> = []
    /// Whether the tab gets a dot.
    private(set) var hasNew = false
    /// The person's id in their circle, or nil in no circle.
    private(set) var membership: String?
    /// The load that joining a circle starts.
    @ObservationIgnored private(set) var firstLoad: Task<Void, Never>?

    private let apiClient: APIClient
    private let defaults: UserDefaults
    @ObservationIgnored private var isLooking = false
    /// The person is changing which lists count.
    @ObservationIgnored private var isChangingLists = false
    /// Movies that appear are the person's own doing, so they aren't new.
    @ObservationIgnored private var expectsOwnMovies = false
    /// Answers that were asked for before a newer load are ignored.
    @ObservationIgnored private var latestLoad = 0

    init(apiClient: APIClient, defaults: UserDefaults) {
        self.apiClient = apiClient
        self.defaults = defaults
    }

    func circleChanged(to new: String?) {
        guard new != membership else { return }
        // They left, or joined again under another id.
        if let membership { save(nil, for: membership) }
        clear()
        membership = new
        if new != nil { firstLoad = Task { await load() } }
    }

    /// For the next person. What this one has seen stays, for when they return.
    func clear() {
        latestLoad += 1
        firstLoad = nil
        membership = nil
        movies = nil
        loadFailed = false
        newIds = []
        hasNew = false
        isChangingLists = false
        expectsOwnMovies = false
    }

    /// Call before changing which lists count, and `listsChanged` after.
    func listsWillChange() {
        isChangingLists = true
        expectsOwnMovies = true
    }

    func listsChanged() async {
        isChangingLists = false
        // An earlier change's load may have used it up.
        expectsOwnMovies = true
        await load()
    }

    /// After deleting the account. Others who use this phone lose only marks.
    func forget() {
        defaults.removeObject(forKey: Self.key)
    }

    /// A failed reload keeps the movies already shown.
    func load() async {
        guard membership != nil else { return }
        latestLoad += 1
        let load = latestLoad
        if movies == nil { loadFailed = false }
        do {
            let loaded = try await apiClient.fetchSharedMovies()
            guard load == latestLoad else { return }
            if expectsOwnMovies { expect(loaded) }
            // The change may have reached the server after this was read.
            if !isChangingLists { expectsOwnMovies = false }
            movies = loaded
            loadFailed = false
            compare()
        } catch {
            guard load == latestLoad, !Task.isCancelled else { return }
            loadFailed = true
        }
    }

    /// The person opened the Friends tab, or left it.
    func setLooking(_ looking: Bool) {
        isLooking = looking
        if !looking { newIds = [] }
        compare()
    }

    /// Counts the movies that weren't there before as seen.
    private func expect(_ loaded: [SharedMovie]) {
        guard let membership, let seen = seen[membership] else { return }
        save(Set(seen).union(news(in: loaded).subtracting(news(in: movies ?? []))), for: membership)
    }

    /// Movies that everyone already knows about are never new.
    private func news(in movies: [SharedMovie]) -> Set<Int> {
        Set(movies.filter(\.isNews).map(\.movie.tmdbId))
    }

    /// Compares with the last look. The first one in a circle marks nothing.
    private func compare() {
        guard let membership, let movies else { return }
        let ids = news(in: movies)
        let unseen = seen[membership].map { ids.subtracting($0) } ?? []
        if isLooking {
            newIds = newIds.intersection(ids).union(unseen)
            save(ids, for: membership)
        }
        hasNew = !isLooking && !unseen.isEmpty
    }

    private var seen: [String: [Int]] {
        defaults.dictionary(forKey: Self.key) as? [String: [Int]] ?? [:]
    }

    private func save(_ ids: Set<Int>?, for membership: String) {
        var all = seen
        all[membership] = ids.map { $0.sorted() }
        defaults.set(all, forKey: Self.key)
    }
}
