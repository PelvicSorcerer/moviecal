import Foundation

/// The work behind Siri's questions about the person's friends circle. Every
/// answer is read from the server at that moment, and none is kept. The names are
/// other people's, so never log, save or donate them.
///
/// A friend's name is only ever tied to a movie on a list that counts for the
/// person: their own watchlist, and the shared lists they chose. The server
/// enforces that too. The words speak of wanting to see a movie,
/// never of going.
@MainActor
final class SiriFriendsService {
    /// How many rows fit under Apple's 400 points, each with two lines of names.
    static let cardLimit = 5
    /// How many names are said with each movie when there are several movies.
    private static let namesLimit = 3

    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    private let today: () -> String

    init(
        apiClient: APIClient,
        watchlist: SiriWatchlistService,
        today: @escaping () -> String = { WatchlistArrangement.day() }
    ) {
        self.apiClient = apiClient
        self.watchlist = watchlist
        self.today = today
    }

    // MARK: - Answers

    /// The movies the Friends tab shows, in its order.
    func whatFriendsWant() async throws -> SiriAnswer {
        let heading = "Friends want to see these too"
        let rows: [SharedMovieRow]
        let hasKnown: Bool
        switch try await forOneAccount(shared) {
        case .nobody(let spoken): return SiriAnswer(spoken: spoken, heading: heading)
        case .friends(let shared, let known):
            // Leaves out what the tab leaves out.
            rows = shared.filter { !known.contains($0.id) }
            hasKnown = rows.count < shared.count
        }
        guard !rows.isEmpty else {
            return SiriAnswer(
                spoken: hasKnown
                    ? "The movies you and your friends have in common are all on MovieCal lists you share."
                    : "You and your friends don’t have a movie in common in MovieCal yet.",
                heading: heading
            )
        }

        var spoken = rows.prefix(SiriAnswerService.spokenLimit)
            .map { "\(Self.who($0, limit: Self.namesLimit)) to see \($0.movie.title)" }
        if rows.count == 1 {
            spoken[0] += " too"
        } else {
            spoken.insert("Your friends want to see \(rows.count) of the movies on your MovieCal lists", at: 0)
        }
        let more = rows.count - SiriAnswerService.spokenLimit
        if more > 0 { spoken.append(more == 1 ? "There’s 1 more" : "There are \(more) more") }
        return SiriAnswer(
            spoken: spoken.map { "\($0)." }.joined(separator: " "),
            heading: heading,
            lines: rows.prefix(Self.cardLimit).map { .init(title: $0.movie.title, detail: $0.friendNames) },
            hidden: max(0, rows.count - Self.cardLimit),
            putsDetailsBelow: true
        )
    }

    /// Looks only on the lists that count for the person, and names everyone. A movie
    /// that isn't there gets the same answer whether or not a friend has it.
    func whoWants(movieTitled title: String, year: Int? = nil) async throws -> SiriAnswer {
        let heading = "Who wants to see it"
        let (friends, match) = try await forOneAccount {
            let friends = try await self.shared()
            guard case .friends = friends else { return (friends, nil as Match?) }
            return (friends, try await self.wantedMovies(titled: title, year: year))
        }
        switch friends {
        case .nobody(let spoken):
            return SiriAnswer(spoken: spoken, heading: heading)
        case .friends(let rows, _):
            guard let match else { throw SiriError.notOnCountedLists }
            let answers = match.movies.prefix(SiriWatchlistService.choiceLimit).map { movie in
                let name = match.isClear ? movie.title : MovieEntity(movie).titleAndYear
                if match.watched.contains(movie.tmdbId) {
                    return (
                        spoken: "You’ve watched \(name), and MovieCal only compares movies you still want to see.",
                        line: SiriAnswer.Line(title: name, detail: "You’ve watched it")
                    )
                }
                guard let row = rows.first(where: { $0.id == movie.tmdbId }) else {
                    return (
                        spoken: "Nobody else in your circle wants to see \(name) yet.",
                        line: SiriAnswer.Line(title: name, detail: "Nobody else yet")
                    )
                }
                return (
                    spoken: "\(Self.who(row)) to see \(name).",
                    line: SiriAnswer.Line(title: name, detail: row.friendNames)
                )
            }
            let hidden = match.movies.count - answers.count
            let more = hidden > 0 ? ["\(hidden) more on your lists could fit that title."] : []
            return SiriAnswer(
                spoken: (answers.map(\.spoken) + more).joined(separator: " "),
                heading: heading,
                lines: answers.map(\.line),
                hidden: hidden,
                putsDetailsBelow: true
            )
        }
    }

    // MARK: - Reading

    private enum Friends {
        /// There is no friend to speak of, and this says why.
        case nobody(String)
        /// `known` has the ids of the movies that are no news to the person.
        case friends([SharedMovieRow], known: Set<Int>)
    }

    private struct Match {
        let movies: [MovieSearchResult]
        let isClear: Bool
        let watched: Set<Int>
    }

    /// Reads the movies before the circle. Someone who joins or leaves in between
    /// is then either known by name or left out.
    private func shared() async throws -> Friends {
        let movies = try await apiClient.fetchSharedMovies()
        guard let circle = try await apiClient.fetchCircle() else {
            return .nobody("You’re not in a friends circle yet. You can start or join one on the Friends tab in MovieCal.")
        }
        guard circle.members.contains(where: { !$0.isYou }) else {
            return .nobody("It’s only you in your circle so far. You can invite friends on the Friends tab in MovieCal.")
        }
        return .friends(
            SharedMovieRow.rows(for: movies, in: circle, today: today()),
            known: Set(movies.filter { !$0.isNews }.map(\.movie.tmdbId))
        )
    }

    /// The movies on the lists that count that a title could mean. Only a list's
    /// own page says what the person has watched.
    private func wantedMovies(titled title: String, year: Int?) async throws -> Match {
        guard let own = try await apiClient.fetchWatchlists().first(where: { $0.kind == .personal }) else {
            throw SiriError.serverTrouble
        }
        var items = try await apiClient.fetchWatchlistDetail(id: own.id).items
        for list in try await apiClient.fetchCountableLists() where list.counts {
            do {
                items += try await apiClient.fetchWatchlistDetail(id: list.id).items
            } catch APIClientError.notFound, APIClientError.accessDenied {
                // They left it a moment ago, so it no longer counts.
            }
        }
        items = items.filter { SiriWatchlistService.isSimilar(title, $0.movie.title) }
        guard !items.isEmpty else { throw SiriError.notOnCountedLists }
        let watched = Set(items.filter { $0.watchedAt != nil }.map(\.movie.tmdbId))
        switch SiriWatchlistService.match(for: title, year: year, in: SiriListService.movies(from: items)) {
        case .clear(let movie):
            return Match(movies: [movie], isClear: true, watched: watched)
        case .unclear(let movies):
            // Several with exactly this title leave out those that only resemble it.
            let wanted = SiriWatchlistService.comparable(title)
            let exact = movies.filter { SiriWatchlistService.comparable($0.title) == wanted }
            return Match(movies: exact.isEmpty ? movies : exact, isClear: false, watched: watched)
        }
    }

    /// Gives no answer when someone else signed in, or the person signed out,
    /// while it was being read.
    func forOneAccount<T>(_ read: () async throws -> T) async throws -> T {
        try watchlist.requireSignedIn()
        let account = watchlist.account
        let result: T
        do {
            result = try await read()
        } catch let error as SiriError {
            throw error
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
        try watchlist.requireSignedIn()
        guard watchlist.account == account else { throw SiriError.serverTrouble }
        return result
    }

    // MARK: - Wording

    /// "Sam and Priya want", or "Everyone in your circle wants" when that is
    /// shorter than more than `limit` names.
    private static func who(_ row: SharedMovieRow, limit: Int = .max) -> String {
        var names = row.friends.map(\.name)
        if names.count > limit {
            if row.isEveryone { return "Everyone in your circle wants" }
            names = names.prefix(limit - 1) + ["\(names.count - limit + 1) others"]
        }
        let said = names.formatted(.list(type: .and).locale(Locale(identifier: "en_US")))
        return "\(said) \(names.count == 1 ? "wants" : "want")"
    }
}

private extension SharedMovieRow {
    var friends: [FriendCircle.Member] { people.filter { !$0.isYou } }
    var friendNames: String { friends.map(\.name).joined(separator: ", ") }
}
