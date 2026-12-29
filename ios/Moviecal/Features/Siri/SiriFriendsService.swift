import Foundation

/// The work behind Siri's questions about the person's friends circles. Every
/// answer is read from the server at that moment, and none is kept. The names, of
/// circles too, are other people's, so never log, save or donate them.
///
/// A friend's name is only ever tied to a movie on a list that counts for the
/// person in that friend's circle: their own watchlist, and the shared lists they
/// chose there. The server enforces that too. Circles are named only for someone in
/// several. The words speak of wanting to see a movie, never of going.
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
        let rows: [MovieInCommonRow]
        let hasKnown: Bool
        switch try await forOneAccount(shared) {
        case .nobody(let spoken): return SiriAnswer(spoken: spoken, heading: heading)
        case .friends(let movies, let circles):
            // Leaves out what the tab leaves out.
            rows = MovieInCommonRow.rows(for: movies, in: circles, today: today())
            hasKnown = MovieInCommon.haveKnown(movies, in: circles)
        }
        guard !rows.isEmpty else {
            return SiriAnswer(
                spoken: hasKnown
                    ? "The movies you and your friends have in common are all on MovieCal lists you share."
                    : "You and your friends don’t have a movie in common in MovieCal yet.",
                heading: heading
            )
        }

        var spoken = rows.prefix(SiriAnswerService.spokenLimit).map { Self.who($0, "to see \($0.movie.title)", limit: Self.namesLimit) }
        if rows.count > 1 {
            spoken.insert("Your friends want to see \(rows.count) of the movies on your MovieCal lists", at: 0)
        } else if !rows[0].namesCircles {
            spoken[0] += " too"
        }
        let more = rows.count - SiriAnswerService.spokenLimit
        if more > 0 { spoken.append(more == 1 ? "There’s 1 more" : "There are \(more) more") }
        let shown = Self.fittingCard(rows.map { row in
            .init(title: row.movie.title, details: row.namesCircles
                ? row.lines.map { "\($0.circle.name): \($0.names)" } : [row.first.friendNames])
        })
        return SiriAnswer(
            spoken: spoken.map { "\($0)." }.joined(separator: " "),
            heading: heading,
            lines: shown,
            hidden: rows.count - shown.count,
            putsDetailsBelow: true
        )
    }

    /// Looks only on the lists that count, circle by circle, and names everyone. A
    /// movie that doesn't count in a circle gets the same answer whether or not a
    /// friend there has it.
    func whoWants(movieTitled title: String, year: Int? = nil) async throws -> SiriAnswer {
        let heading = "Who wants to see it"
        let (friends, match) = try await forOneAccount {
            let friends = try await self.shared()
            guard case .friends(_, let circles) = friends else { return (friends, nil as Match?) }
            return (friends, try await self.wantedMovies(titled: title, year: year, in: circles))
        }
        switch friends {
        case .nobody(let spoken):
            return SiriAnswer(spoken: spoken, heading: heading)
        case .friends(let shared, let circles):
            guard let match else { throw SiriError.notOnCountedLists }
            let answers = match.movies.prefix(SiriWatchlistService.choiceLimit).map { movie in
                answer(for: movie, in: match, shared: shared, circles: circles)
            }
            let unsaid = match.movies.count - answers.count
            let more = unsaid > 0 ? ["\(unsaid) more on your lists could fit that title."] : []
            let shown = Self.fittingCard(answers.map(\.line))
            return SiriAnswer(
                spoken: (answers.map(\.spoken) + more).joined(separator: " "),
                heading: heading,
                lines: shown,
                hidden: match.movies.count - shown.count,
                putsDetailsBelow: true
            )
        }
    }

    private func answer(
        for movie: MovieSearchResult, in match: Match, shared: [MovieInCommon], circles: [FriendCircle]
    ) -> (spoken: String, line: SiriAnswer.Line) {
        let name = match.isClear ? movie.title : MovieEntity(movie).titleAndYear
        if match.watched.contains(movie.tmdbId) {
            return (
                "You’ve watched \(name), and MovieCal only compares movies you still want to see.",
                .init(title: name, detail: "You’ve watched it")
            )
        }
        let isInSeveral = circles.count > 1
        let withFriends = circles.filter(\.hasFriends)
        let comparing = withFriends.filter { match.counted[$0.id]?.contains(movie.tmdbId) == true }
        let others = withFriends.filter { circle in !comparing.contains { $0.id == circle.id } }
        // This is about the person's own lists, so it is said whatever friends there want.
        let apart = others.isEmpty ? "" : " It isn’t on a list you compare with \(Self.either(others))."

        let entry = shared.first { $0.movie.tmdbId == movie.tmdbId }
        let lines = comparing.compactMap { circle -> MovieInCommonRow.Line? in
            guard let mine = entry?.shared(in: circle.id) else { return nil }
            return SharedMovieRow.rows(for: [mine], in: circle, today: today()).first.map { .init(circle: circle, row: $0) }
        }
        guard !lines.isEmpty else {
            let place = !isInSeveral ? "your circle" : others.isEmpty ? "your circles" : Self.either(comparing)
            return (
                "Nobody else in \(place) wants to see \(name) yet.\(apart)",
                .init(title: name, detail: others.isEmpty ? "Nobody else yet" : "\(Self.either(comparing)): Nobody else yet")
            )
        }
        return (
            "\(Self.who(MovieInCommonRow(lines: lines, namesCircles: isInSeveral), "to see \(name)")).\(apart)",
            .init(title: name, details: lines.map { isInSeveral ? "\($0.circle.name): \($0.row.friendNames)" : $0.row.friendNames })
        )
    }

    // MARK: - Reading

    private enum Friends {
        /// There is no friend to speak of, and this says why.
        case nobody(String)
        /// At least one of the circles has a friend in it.
        case friends([MovieInCommon], in: [FriendCircle])
    }

    private struct Match {
        let movies: [MovieSearchResult]
        let isClear: Bool
        let watched: Set<Int>
        /// The movies that count, for each circle with a friend in it.
        let counted: [FriendCircle.ID: Set<Int>]
    }

    /// Reads the movies before the circles. Someone who joins or leaves in between
    /// is then either known by name or left out.
    private func shared() async throws -> Friends {
        let movies = try await apiClient.fetchMoviesInCommon()
        let circles = try await apiClient.fetchCircles()
        guard !circles.isEmpty else {
            return .nobody("You’re not in a friends circle yet. You can start or join one on the Friends tab in MovieCal.")
        }
        guard circles.contains(where: \.hasFriends) else {
            let place = circles.count == 1 ? "circle" : "circles"
            return .nobody("It’s only you in your \(place) so far. You can invite friends on the Friends tab in MovieCal.")
        }
        return .friends(movies, in: circles)
    }

    /// The movies on the lists that count in any circle that a title could mean.
    /// Only a list's own page says what the person has watched.
    private func wantedMovies(titled title: String, year: Int?, in circles: [FriendCircle]) async throws -> Match {
        guard let own = try await apiClient.fetchWatchlists().first(where: { $0.kind == .personal }) else {
            throw SiriError.serverTrouble
        }
        var lists = [own.id: try await apiClient.fetchWatchlistDetail(id: own.id).items]
        var items = lists[own.id] ?? []
        var counted: [FriendCircle.ID: Set<Int>] = [:]
        for circle in circles where circle.hasFriends {
            // My Watchlist counts in every circle.
            var ids = Set((lists[own.id] ?? []).map(\.movie.tmdbId))
            for list in try await apiClient.fetchCountableLists(in: circle.id) where list.counts {
                if lists[list.id] == nil {
                    do {
                        lists[list.id] = try await apiClient.fetchWatchlistDetail(id: list.id).items
                    } catch APIClientError.notFound, APIClientError.accessDenied {
                        // They left it a moment ago, so it no longer counts.
                        lists[list.id] = []
                    }
                    items += lists[list.id] ?? []
                }
                ids.formUnion((lists[list.id] ?? []).map(\.movie.tmdbId))
            }
            counted[circle.id] = ids
        }
        items = items.filter { SiriWatchlistService.isSimilar(title, $0.movie.title) }
        guard !items.isEmpty else { throw SiriError.notOnCountedLists }
        let watched = Set(items.filter { $0.watchedAt != nil }.map(\.movie.tmdbId))
        switch SiriWatchlistService.match(for: title, year: year, in: SiriListService.movies(from: items)) {
        case .clear(let movie):
            return Match(movies: [movie], isClear: true, watched: watched, counted: counted)
        case .unclear(let movies):
            // Several with exactly this title leave out those that only resemble it.
            let wanted = SiriWatchlistService.comparable(title)
            let exact = movies.filter { SiriWatchlistService.comparable($0.title) == wanted }
            return Match(movies: exact.isEmpty ? movies : exact, isClear: false, watched: watched, counted: counted)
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

    /// "Sam and Priya want to see Dune". For someone in several circles, "In Friday
    /// Crew, Sam and Ben want to see Dune. In Family, Jo does", without the last period.
    private static func who(_ row: MovieInCommonRow, _ what: String, limit: Int = .max) -> String {
        guard row.namesCircles else {
            let (names, isOne) = said(row.first, everyone: "Everyone in your circle", limit: limit)
            return "\(names) \(isOne ? "wants" : "want") \(what)"
        }
        var sentences = row.lines.prefix(limit).enumerated().map { index, line in
            let (names, isOne) = said(line.row, everyone: "everyone", limit: limit)
            let verb = index > 0 ? (isOne ? "does" : "do") : "\(isOne ? "wants" : "want") \(what)"
            return "In \(line.circle.name), \(names) \(verb)"
        }
        let more = row.lines.count - sentences.count
        if more > 0 { sentences.append("So do friends in \(more) more \(more == 1 ? "circle" : "circles")") }
        return sentences.joined(separator: ". ")
    }

    /// The friends' names, or `everyone` when that is shorter than more than
    /// `limit` names, and whether the verb is for one.
    private static func said(_ row: SharedMovieRow, everyone: String, limit: Int) -> (names: String, isOne: Bool) {
        var names = row.friends.map(\.name)
        if names.count > limit {
            if row.isEveryone { return (everyone, true) }
            names = names.prefix(limit - 1) + ["\(names.count - limit + 1) others"]
        }
        return (names.inWords, names.count == 1)
    }

    /// "Family or Book Club"
    private static func either(_ circles: [FriendCircle]) -> String {
        circles.map(\.name).formatted(.list(type: .or).locale(Locale(identifier: "en_US")))
    }

    /// The first rows that fit. One with several circles has a line for each, and
    /// any other can take two for its names.
    private static func fittingCard(_ lines: [SiriAnswer.Line]) -> [SiriAnswer.Line] {
        var room = cardLimit * 2
        return Array(lines.prefix(cardLimit).prefix {
            room -= max(2, $0.details.count)
            return room >= 0
        })
    }
}

private extension FriendCircle {
    var hasFriends: Bool { members.contains { !$0.isYou } }
}

private extension SharedMovieRow {
    var friends: [FriendCircle.Member] { people.filter { !$0.isYou } }
    var friendNames: String { friends.map(\.name).joined(separator: ", ") }
}
