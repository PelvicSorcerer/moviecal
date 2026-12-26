import AppIntents
import CoreSpotlight
import Foundation
import Observation

/// What the app puts in iOS's search index, apart from the index so it can be
/// tested without one.
@MainActor
protocol SiriIndex {
    func add(movies: [MovieEntity], lists: [WatchlistEntity]) async throws
    func remove(movieIDs: [Int], listIDs: [String]) async throws
    func removeAll() async throws
}

/// The app's own Spotlight index. iOS keeps it locked while the phone is.
struct SpotlightIndex: SiriIndex {
    private let index = CSSearchableIndex(name: "MovieCal Lists", protectionClass: .complete)

    nonisolated init() {}

    func add(movies: [MovieEntity], lists: [WatchlistEntity]) async throws {
        try await index.indexAppEntities(movies)
        try await index.indexAppEntities(lists)
    }

    func remove(movieIDs: [Int], listIDs: [String]) async throws {
        try await index.deleteAppEntities(identifiedBy: movieIDs, ofType: MovieEntity.self)
        try await index.deleteAppEntities(identifiedBy: listIDs, ofType: WatchlistEntity.self)
    }

    func removeAll() async throws {
        try await index.deleteAppEntities(ofType: MovieEntity.self)
        try await index.deleteAppEntities(ofType: WatchlistEntity.self)
    }
}

/// The lists and movies that Siri and Spotlight can find: those in the index, and
/// the movies on screen. The index follows the server, and holds nothing of an
/// account that is no longer signed in.
@Observable
@MainActor
final class SiriLibrary {
    struct Contents: Codable, Equatable {
        struct List: Codable, Equatable {
            var summary: WatchlistSummary
            var movies: [MovieSearchResult]
        }

        let account: UUID
        var lists: [List]

        /// Each movie once.
        var movies: [Int: MovieSearchResult] {
            Dictionary(lists.flatMap(\.movies).map { ($0.tmdbId, $0) }, uniquingKeysWith: { first, _ in first })
        }
        var listIDs: Set<String> { Set(lists.map(\.summary.id)) }
    }

    private struct Record: Codable {
        let contents: Contents
        let indexedAt: Date
    }

    /// iOS drops entries after a month, so unchanged ones are added again sooner.
    private static let freshness: TimeInterval = 24 * 60 * 60

    private let apiClient: APIClient
    private let authClient: any SupabaseAuthClientProtocol
    private let index: any SiriIndex
    private let fileURL: URL
    private let now: () -> Date

    /// What the index holds. Nil when that isn't certain, and everything is then
    /// removed before anything is added. The file is missing during a change, so
    /// an app closed halfway starts over as well.
    @ObservationIgnored private var record: Record?
    @ObservationIgnored private var shown: [Int: MovieSearchResult] = [:]
    @ObservationIgnored private var knownAccount: UUID?
    @ObservationIgnored private var scheduled: Task<Void, Never>?
    /// Changes to the index run one at a time, in order.
    @ObservationIgnored private var lastChange: Task<Void, Never>?
    /// Counts syncs and clearings, so one that was overtaken changes nothing.
    @ObservationIgnored private var revision = 0

    init(
        apiClient: APIClient,
        authClient: any SupabaseAuthClientProtocol,
        index: any SiriIndex = SpotlightIndex(),
        fileURL: URL = .cachesDirectory.appending(path: "siri-library.json"),
        now: @escaping () -> Date = Date.init
    ) {
        self.apiClient = apiClient
        self.authClient = authClient
        self.index = index
        self.fileURL = fileURL
        self.now = now
        record = (try? Data(contentsOf: fileURL)).flatMap { try? JSONDecoder().decode(Record.self, from: $0) }
    }

    private var account: UUID? { authClient.currentSession?.user.id }

    /// Nil when signed out, or before the first sync.
    var contents: Contents? {
        guard let contents = record?.contents, contents.account == account else { return nil }
        return contents
    }

    /// Remembers a movie on screen, so Siri can look up what "this" is.
    func show(_ movie: Movie) {
        shown[movie.tmdbId] = MovieSearchResult(movie)
    }

    func movie(id: Int) -> MovieSearchResult? {
        account == nil ? nil : shown[id] ?? contents?.movies[id]
    }

    func list(id: String) -> WatchlistSummary? {
        contents?.lists.first { $0.summary.id == id }?.summary
    }

    /// Empties the index at sign-out and before another account's lists go in.
    func accountChanged(to id: UUID?) {
        guard id == nil || id != knownAccount else { return }
        knownAccount = id
        if id == nil || record?.contents.account != id { clear() }
        if id != nil { scheduleSync() }
    }

    private func clear() {
        scheduled?.cancel()
        shown = [:]
        revision += 1
        change { try await self.replace(with: nil) }
    }

    /// Waits a moment first, because changes often come several at a time.
    func scheduleSync() {
        scheduled?.cancel()
        scheduled = Task {
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { await sync() }
        }
    }

    /// Matches the index to the lists the person can open now.
    func sync() async {
        guard let account else {
            // Also tries again if emptying the index failed at sign-out.
            clear()
            await lastChange?.value
            return
        }
        revision += 1
        let run = revision
        let old = contents
        guard let summaries = try? await apiClient.fetchWatchlists() else { return }
        var lists: [Contents.List] = []
        for summary in summaries {
            do {
                let detail = try await apiClient.fetchWatchlistDetail(id: summary.id)
                lists.append(.init(summary: detail.watchlist, movies: SiriListService.movies(from: detail.items)))
            } catch APIClientError.notFound, APIClientError.accessDenied {
                // Deleted, or the person taken off it, a moment ago.
            } catch {
                // Still theirs, so what was known about it stays.
                if let known = old?.lists.first(where: { $0.summary.id == summary.id }) {
                    lists.append(.init(summary: summary, movies: known.movies))
                }
            }
        }
        guard run == revision, !Task.isCancelled, account == self.account else { return }
        let new = Contents(account: account, lists: lists)
        change {
            guard run == self.revision else { return }
            try await self.replace(with: new)
        }
        await lastChange?.value
    }

    /// Adds entries again when iOS has lost them. Nil means all of them.
    func reindex(movieIDs: Set<Int>? = nil, listIDs: Set<String>? = nil) async {
        guard contents != nil else { return await sync() }
        change {
            guard let contents = self.contents else { return }
            try await self.index.add(
                movies: contents.movies.values.filter { movieIDs?.contains($0.tmdbId) ?? true }.map(MovieEntity.init),
                lists: contents.lists.map(\.summary).filter { listIDs?.contains($0.id) ?? true }.map(WatchlistEntity.init)
            )
        }
        await lastChange?.value
    }

    private func change(_ work: @escaping @MainActor () async throws -> Void) {
        let previous = lastChange
        lastChange = Task {
            await previous?.value
            do { try await work() } catch {
                record = nil
                try? FileManager.default.removeItem(at: fileURL)
            }
        }
    }

    private func replace(with new: Contents?) async throws {
        let old = record
        if let old, old.contents == new, now().timeIntervalSince(old.indexedAt) < Self.freshness { return }
        try? FileManager.default.removeItem(at: fileURL)

        if let old, let new, old.contents.account == new.account {
            try await index.remove(
                movieIDs: Set(old.contents.movies.keys).subtracting(new.movies.keys).sorted(),
                listIDs: old.contents.listIDs.subtracting(new.listIDs).sorted()
            )
        } else {
            record = nil
            try await index.removeAll()
        }
        guard let new else { return }
        try await index.add(
            movies: new.movies.values.sorted { $0.tmdbId < $1.tmdbId }.map(MovieEntity.init),
            lists: new.lists.map { WatchlistEntity($0.summary) }
        )
        let record = Record(contents: new, indexedAt: now())
        self.record = record
        // Without the file, the next launch starts the index over.
        try? JSONEncoder().encode(record).write(to: fileURL, options: .atomic)
    }
}

extension MovieSearchResult {
    init(_ movie: Movie) {
        self.init(
            tmdbId: movie.tmdbId, title: movie.title, releaseDate: movie.releaseDate,
            posterPath: movie.posterPath, overview: movie.overview
        )
    }
}
