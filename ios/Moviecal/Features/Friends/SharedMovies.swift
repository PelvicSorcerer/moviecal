import Foundation
import Observation

/// The movies the person and their friends in each circle want to see, and which
/// of them are new since the person last looked at the Friends tab.
///
/// The phone keeps only movie ids, under the person's id in each circle. That id
/// belongs to one account in one circle, so nobody else sees these marks, and
/// leaving a circle forgets only its own.
@Observable
@MainActor
final class SharedMovies {
    private static let key = "friends-movies-seen"

    /// Nil until loaded.
    private(set) var movies: [MovieInCommon]?
    private(set) var loadFailed = false
    /// New in any circle. Marked until the person leaves the tab.
    var newIds: Set<Int> { marks.values.reduce(into: []) { $0.formUnion($1) } }
    /// By the person's id in the circle.
    private var marks: [String: Set<Int>] = [:]
    /// Whether the tab gets a dot.
    private(set) var hasNew = false
    /// The person's id in each of their circles.
    private(set) var memberships: [FriendCircle.ID: String] = [:]
    /// The person's ids in the circles that `movies` covers.
    @ObservationIgnored private var covered: Set<String> = []
    /// The load that joining a circle starts.
    @ObservationIgnored private(set) var firstLoad: Task<Void, Never>?

    private let apiClient: APIClient
    private let defaults: UserDefaults
    @ObservationIgnored private var isLooking = false
    /// Circles in which the person is changing which lists count.
    @ObservationIgnored private var changing: Set<FriendCircle.ID> = []
    /// Movies that appear in these are the person's own doing, so they aren't new.
    @ObservationIgnored private var expecting: Set<FriendCircle.ID> = []
    /// Answers that were asked for before a newer load are ignored.
    @ObservationIgnored private var latestLoad = 0

    init(apiClient: APIClient, defaults: UserDefaults) {
        self.apiClient = apiClient
        self.defaults = defaults
    }

    func circlesChanged(to new: [FriendCircle.ID: String]) {
        guard new != memberships else { return }
        for (circle, membership) in memberships where new[circle] != membership {
            // They left, or joined again under another id.
            save(nil, for: membership)
            marks[membership] = nil
            covered.remove(membership)
            changing.remove(circle)
            expecting.remove(circle)
        }
        let isNew = !Set(new.values).isSubset(of: memberships.values)
        // They are still in none of the circles on screen.
        if Set(new.values).isDisjoint(with: memberships.values) { clear() }
        memberships = new
        if isNew {
            // An answer on its way may not have the new circle.
            latestLoad += 1
            firstLoad = Task { await load() }
        }
        compare()
    }

    /// For the next person. What this one has seen stays, for when they return.
    func clear() {
        latestLoad += 1
        firstLoad = nil
        memberships = [:]
        covered = []
        movies = nil
        loadFailed = false
        marks = [:]
        hasNew = false
        changing = []
        expecting = []
    }

    /// Call before changing which lists count in a circle, and `listsChanged` after.
    func listsWillChange(in circle: FriendCircle.ID) {
        changing.insert(circle)
        expecting.insert(circle)
    }

    func listsChanged(in circle: FriendCircle.ID) async {
        changing.remove(circle)
        // An earlier change's load may have used it up.
        if memberships[circle] != nil { expecting.insert(circle) }
        await load()
    }

    /// After deleting the account. Others who use this phone lose only marks.
    func forget() {
        defaults.removeObject(forKey: Self.key)
    }

    /// A failed reload keeps the movies already shown.
    func load() async {
        guard !memberships.isEmpty else { return }
        latestLoad += 1
        let load = latestLoad
        if movies == nil { loadFailed = false }
        do {
            let loaded = try await apiClient.fetchMoviesInCommon()
            guard load == latestLoad else { return }
            for circle in expecting { expect(loaded, in: circle) }
            // The change may have reached the server after this was read.
            expecting.formIntersection(changing)
            movies = loaded
            covered = Set(memberships.values)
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
        if !looking { marks = [:] }
        compare()
    }

    /// Counts the movies that weren't in the circle before as seen there.
    private func expect(_ loaded: [MovieInCommon], in circle: FriendCircle.ID) {
        guard let membership = memberships[circle], let seen = seen[membership] else { return }
        let appeared = news(in: circle, of: loaded).subtracting(news(in: circle, of: movies ?? []))
        save(Set(seen).union(appeared), for: membership)
    }

    /// Movies that everyone named in the circle already knows about are never new.
    private func news(in circle: FriendCircle.ID, of movies: [MovieInCommon]) -> Set<Int> {
        Set(movies.filter { $0.shared(in: circle)?.isNews == true }.map(\.movie.tmdbId))
    }

    /// Compares each circle with the last look. The first one marks nothing there.
    private func compare() {
        guard let movies else { return }
        var hasUnseen = false
        // One joined since the movies were loaded would seem to have none.
        for (circle, membership) in memberships where covered.contains(membership) {
            let ids = news(in: circle, of: movies)
            let unseen = seen[membership].map { ids.subtracting($0) } ?? []
            if isLooking {
                marks[membership] = (marks[membership] ?? []).intersection(ids).union(unseen)
                save(ids, for: membership)
            }
            if !unseen.isEmpty { hasUnseen = true }
        }
        hasNew = !isLooking && hasUnseen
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
