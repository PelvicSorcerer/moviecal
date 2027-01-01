import Auth
import Foundation

/// What Siri says when an action can't finish. The wording is fixed, so an
/// underlying error (which could carry a token or a server message) is never
/// spoken or shown.
enum SiriError: Error, Equatable, CustomLocalizedStringResourceConvertible {
    case signedOut
    case noMatch
    case offline
    case serverTrouble
    case tooManyLookups
    case notOnLists, notOnThatList, notOnWatchlist, notOnCountedLists, noSuchList, listUnavailable, listReadOnly, listsShareName
    case noZipCode, badZipCode, notInTheaters, pastDay
    case watchedNotMoved, orderReadOnly, orderOwnerOnly, orderChanged, ownOrderChanged
    case listNameBlank, listNameTooLong, listUnconfirmed
    case noListToVoteOn, nobodyToVoteWith, voteNeedsSharedList
    case noPlans, noPlanForMovie, planGone, planTimePicked, planTimePast, planChanged, plansLookAlike
    case noSeatNotes, theatersShareName

    var localizedStringResource: LocalizedStringResource {
        switch self {
        case .signedOut: "Open MovieCal and sign in, then try again."
        case .noMatch: "I couldn't find a movie with that title."
        case .offline: "MovieCal can't connect. Check your internet connection and try again."
        case .serverTrouble: "MovieCal is having trouble right now. Try again later."
        case .tooManyLookups: "Too many movie lookups are happening right now. Wait a minute, then try again."
        case .notOnLists: "I couldn't find that movie on your MovieCal lists."
        case .notOnThatList: "I couldn't find that movie on that list."
        case .notOnWatchlist: "I couldn't find that movie on your MovieCal watchlist."
        case .notOnCountedLists:
            "I couldn't find that movie on your MovieCal watchlist, or on a shared list you chose to compare with your friends' lists."
        case .noSuchList: "I couldn't find a MovieCal list with that name."
        case .listUnavailable: "You can't open that list anymore. It was deleted, or you're no longer on it."
        case .listReadOnly: "You can see that list, but you can't change it."
        case .listsShareName:
            "More than one of your MovieCal lists has that name, so nothing changed. Open the one you mean in the app."
        case .watchedNotMoved: "You've marked that movie as watched, so it can't be moved."
        case .orderReadOnly: "You can see that list, but you can't change its order."
        case .orderOwnerOnly:
            "Only the list's owner can change that list's order, so nothing moved. You can still move it in your own order."
        case .orderChanged: "The list's order changed in the meantime, so nothing moved. Ask me again."
        case .ownOrderChanged: "Your order changed in the meantime, so nothing moved. Ask me again."
        case .noZipCode:
            "MovieCal needs a ZIP code first. Set your home ZIP code in the app's Settings, or give a ZIP code when you ask."
        case .badZipCode: "That isn't a five-digit ZIP code, so I didn't look up showtimes."
        case .notInTheaters:
            "That movie doesn't seem to be in theaters right now, so I didn't look up showtimes."
        case .pastDay: "MovieCal can only look up showtimes from today on."
        case .listNameBlank: "The list needs a name."
        case .listNameTooLong: "That name is too long. List names can be at most 80 characters."
        case .listUnconfirmed: "I couldn't tell whether the list was made. Check MovieCal before trying again."
        case .noListToVoteOn:
            "To pick a movie for tonight, you need a shared MovieCal list with someone else on it. You don't have one yet."
        case .nobodyToVoteWith: "Nobody else is on that list yet, so there's no one to vote with."
        case .voteNeedsSharedList: "You can only pick a movie for tonight on a shared list."
        case .noPlans: "You don't have any movie plans in MovieCal right now."
        case .noPlanForMovie: "I couldn't find a plan for that movie in MovieCal. It may be over, or it was cancelled."
        case .planGone: "That plan isn't available anymore, so nothing changed. It may be over, or it was cancelled."
        case .planTimePicked: "A time was picked in the meantime, so nothing changed. Open the plan in MovieCal to see it."
        case .planTimePast: "That time has already started, so nothing changed."
        case .planChanged: "Your answer changed in the meantime, so I left it as it is. Open the plan in MovieCal to see it."
        case .plansLookAlike: "More than one of your plans fits that, so nothing changed. Open the one you mean in MovieCal."
        case .noSeatNotes:
            "You haven't saved any best seats in MovieCal yet. To add some, open a movie's showtimes and tap Best Seats under a theater."
        case .theatersShareName:
            "More than one of your theaters has that name. Open Best Seats in the app's Settings to see them."
        }
    }
}

/// What a spoken title turned out to mean.
enum SpokenTitleMatch: Equatable {
    case clear(MovieSearchResult)
    /// The person has to choose or confirm, even if there is only one.
    case unclear([MovieSearchResult])
}

/// What came of tapping a movie in Siri's list.
enum MovieChoiceOutcome: Equatable {
    case done
    case failed(SiriError)
}

/// The work behind the watchlist's Siri actions. It shares the app's one auth
/// client and `APIClient`.
@MainActor
final class SiriWatchlistService {
    /// How many matches Siri is asked to choose between.
    nonisolated static let matchLimit = 10
    /// How many Siri AI is asked to choose between, which it may read aloud.
    static let choiceLimit = 4

    private let apiClient: APIClient
    private let authClient: any SupabaseAuthClientProtocol
    private let recentMovies: RecentMovieStore
    private let posters: MoviePosterStore
    private let library: SiriLibrary?
    /// For the list on screen, by TMDb ID.
    private(set) var choiceOutcomes: [Int: MovieChoiceOutcome] = [:]
    /// The shared list those outcomes are about, or `nil` for the person's own.
    private var choiceListID: String?

    init(
        apiClient: APIClient,
        authClient: any SupabaseAuthClientProtocol,
        recentMovies: RecentMovieStore = .caches,
        posters: MoviePosterStore = .caches,
        library: SiriLibrary? = nil
    ) {
        self.apiClient = apiClient
        self.authClient = authClient
        self.recentMovies = recentMovies
        self.posters = posters
        self.library = library
    }

    /// A sign-in still waiting on the Apple new-account question is never saved
    /// to the auth client, so it counts as signed out here.
    func requireSignedIn() throws {
        guard authClient.currentSession != nil else { throw SiriError.signedOut }
    }

    /// Whose answers these are.
    var account: UUID? { authClient.currentSession?.user.id }

    /// The first `limit` results, or all that the search returned.
    func movies(matching title: String, limit: Int? = matchLimit) async throws -> [MovieSearchResult] {
        try requireSignedIn()
        let query = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { throw SiriError.noMatch }

        let results: [MovieSearchResult]
        do {
            results = try await apiClient.searchMovies(query: query)
        } catch {
            throw Self.siriError(for: error)
        }
        guard !results.isEmpty else { throw SiriError.noMatch }

        let matches = Array(results.prefix(limit ?? results.count))
        recentMovies.remember(matches)
        return matches
    }

    /// The movies a spoken title could mean.
    func movies(titled title: String, year: Int?) async throws -> SpokenTitleMatch {
        Self.match(for: title, year: year, in: try await movies(matching: title))
    }

    /// The movie a typed or spoken title means.
    func movie(
        titled title: String,
        choose: ([MovieEntity]) async throws -> MovieEntity
    ) async throws -> MovieEntity {
        try await movie(for: movies(titled: title, year: nil), choose: choose)
    }

    /// `choose` asks the person unless the title was clear, even when there is only
    /// one match.
    func movie(
        for match: SpokenTitleMatch,
        choose: ([MovieEntity]) async throws -> MovieEntity
    ) async throws -> MovieEntity {
        switch match {
        case .clear(let match): MovieEntity(match)
        case .unclear(let matches): try await choose(await withPosters(Array(matches.prefix(Self.matchLimit))))
        }
    }

    /// Only one movie with exactly this title, from the year asked for if there
    /// was one, is clear enough to add without asking. Remakes, partial titles
    /// and a year that fits nothing all go back to the person.
    nonisolated static func match(
        for title: String,
        year: Int?,
        in movies: [MovieSearchResult]
    ) -> SpokenTitleMatch {
        let fromYear = movies.filter { movie in
            year.map { movie.releaseDate?.hasPrefix("\($0)-") == true } ?? true
        }
        let wanted = comparable(title)
        let exact = fromYear.filter { !wanted.isEmpty && comparable($0.title) == wanted }
        if exact.count == 1 { return .clear(exact[0]) }
        return .unclear(fromYear.isEmpty ? movies : fromYear)
    }

    /// Speech drops punctuation, accents and capitals, so they don't count.
    nonisolated static func comparable(_ title: String) -> String {
        title
            .replacingOccurrences(of: "&", with: "and")
            .folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
            .filter { $0.isLetter || $0.isNumber }
    }

    /// Whether one title has all the words of the other, as in "Dune" and "Dune:
    /// Part Two". Such a movie is worth asking about.
    nonisolated static func isSimilar(_ left: String, _ right: String) -> Bool {
        if !comparable(left).isEmpty, comparable(left) == comparable(right) { return true }
        let (left, right) = (words(left), words(right))
        guard !left.isEmpty, !right.isEmpty else { return false }
        return left.isSubset(of: right) || right.isSubset(of: left)
    }

    nonisolated static func words(_ text: String) -> Set<String> {
        Set(text.split(whereSeparator: { $0.isWhitespace || "-:/,".contains($0) }).map { comparable(String($0)) })
            .subtracting([""])
    }

    /// Movies found earlier, on screen or on a list. The `v1` API has no lookup by TMDb
    /// ID, and Siri and saved shortcuts refer to a movie by ID only.
    func movies(ids: [Int]) -> [MovieSearchResult] {
        let recent = recentMovies.movies(ids: ids)
        return ids.compactMap { id in recent.first { $0.tmdbId == id } ?? library?.movie(id: id) }
    }

    /// The movies to offer when a title isn't clear, with their posters ready.
    /// Those already on the watchlist start out done, so nobody taps one and
    /// wonders why nothing changed.
    func choices(
        from matches: [MovieSearchResult], listed: Set<Int>, listID: String? = nil
    ) async -> [MovieEntity] {
        choiceListID = listID
        let offered = Array(matches.prefix(Self.choiceLimit))
        let done = listed.intersection(offered.map(\.tmdbId))
        choiceOutcomes = Dictionary(uniqueKeysWithValues: done.map { ($0, .done) })
        return await withPosters(offered)
    }

    /// An older card can still be on screen, about another list.
    func outcomes(forListID listID: String?) -> [Int: MovieChoiceOutcome] {
        listID == choiceListID ? choiceOutcomes : [:]
    }

    /// What's on the personal watchlist or a shared list, or nothing if that can't
    /// be told within two seconds. Siri's answer is still useful without it.
    func listedMovieIDs(listID: String? = nil) async -> Set<Int> {
        let apiClient = apiClient
        return await withTaskGroup(of: Set<Int>.self) { group in
            group.addTask { @MainActor in
                let items = if let listID {
                    try? await apiClient.fetchWatchlistDetail(id: listID).items
                } else {
                    try? await apiClient.fetchWatchlist()
                }
                return Set((items ?? []).map(\.movie.tmdbId))
            }
            group.addTask {
                try? await Task.sleep(for: .seconds(2))
                return []
            }
            defer { group.cancelAll() }
            return await group.next() ?? []
        }
    }

    /// Adds a movie tapped in the list and keeps the outcome for redrawing it.
    func addChoice(tmdbId: Int, listID: String? = nil) async {
        if listID != choiceListID {
            choiceListID = listID
            choiceOutcomes = [:]
        }
        do {
            if let listID {
                _ = try await add(tmdbId: tmdbId, toSharedList: listID)
            } else {
                _ = try await addToWatchlist(tmdbId: tmdbId)
            }
            choiceOutcomes[tmdbId] = .done
        } catch {
            choiceOutcomes[tmdbId] = .failed(error as? SiriError ?? .serverTrouble)
        }
    }

    /// Keeps movies found some other way for `movies(ids:)`.
    func remember(_ movies: [MovieSearchResult]) {
        recentMovies.remember(movies)
    }

    func withPosters(_ matches: [MovieSearchResult]) async -> [MovieEntity] {
        let movies = matches.map(MovieEntity.init)
        await posters.load(movies.map(\.posterURL))
        return movies
    }

    func loadPoster(for movie: MovieEntity) async {
        await posters.load([movie.posterURL])
    }

    /// Adds the movie and gets its poster ready at the same time, so the poster
    /// adds little or no wait.
    func addWithPoster(_ movie: MovieEntity) async throws -> String {
        async let poster: Void = posters.load([movie.posterURL])
        let title = try await addToWatchlist(tmdbId: movie.id)
        await poster
        return title
    }

    /// Adds the movie to the personal watchlist and returns its title. A movie
    /// that is already listed succeeds the same way.
    func addToWatchlist(tmdbId: Int) async throws -> String {
        try requireSignedIn()
        do {
            return try await apiClient.addWatchlistItem(tmdbId: tmdbId).movie.title
        } catch {
            throw Self.siriError(for: error)
        }
    }

    /// Adds the movie to a shared list once `confirm` returns, because others see
    /// the change. `confirm` throws when the person says no or walks away. Returns
    /// `false` if the movie was already there.
    func add(
        _ movie: MovieEntity, toSharedList list: WatchlistSummary, confirm: () async throws -> Void
    ) async throws -> Bool {
        try requireSignedIn()
        if await listedMovieIDs(listID: list.id).contains(movie.id) { return false }
        await loadPoster(for: movie)
        try await confirm()
        return try await add(tmdbId: movie.id, toSharedList: list.id)
    }

    private func add(tmdbId: Int, toSharedList listID: String) async throws -> Bool {
        try requireSignedIn()
        do {
            return try await apiClient.importItem(tmdbId: tmdbId, toWatchlist: listID)
        } catch APIClientError.notFound, APIClientError.accessDenied {
            throw SiriError.listUnavailable
        } catch {
            throw Self.siriError(for: error)
        }
    }

    static func addQuestion(for movie: MovieEntity, to list: WatchlistSummary) -> String {
        "Add \(movie.titleAndYear) to the shared list \(list.name)?"
    }

    static func addAnswer(for title: String, to list: WatchlistSummary?, added: Bool) -> String {
        "\(title) is \(added ? "" : "already ")on \(list.siriName)."
    }

    static func siriError(for error: Error) -> SiriError {
        switch error {
        case _ where error.needsSignIn:
            .signedOut
        case APIClientError.transportFailed, is URLError:
            // A `URLError` comes from refreshing an expired session.
            .offline
        case APIClientError.rateLimited:
            .tooManyLookups
        case PlanRefusal.planNotFound, PlanRefusal.planOver:
            .planGone
        case PlanRefusal.timePicked:
            .planTimePicked
        case PlanRefusal.timePast:
            .planTimePast
        default:
            .serverTrouble
        }
    }
}

/// Keeps the movies searches have returned, in the caches directory. It holds
/// public movie details only.
struct RecentMovieStore {
    private static let limit = 100

    let fileURL: URL

    static let caches = RecentMovieStore(
        fileURL: URL.cachesDirectory.appending(path: "siri-recent-movies.json")
    )

    func movies(ids: [Int]) -> [MovieSearchResult] {
        let stored = load()
        return ids.compactMap { id in stored.first { $0.tmdbId == id } }
    }

    func remember(_ movies: [MovieSearchResult]) {
        let new = Set(movies.map(\.tmdbId))
        let kept = movies + load().filter { !new.contains($0.tmdbId) }
        // Losing this only means Siri has to search again.
        try? JSONEncoder().encode(Array(kept.prefix(Self.limit))).write(to: fileURL, options: .atomic)
    }

    private func load() -> [MovieSearchResult] {
        guard let data = try? Data(contentsOf: fileURL) else { return [] }
        return (try? JSONDecoder().decode([MovieSearchResult].self, from: data)) ?? []
    }
}
