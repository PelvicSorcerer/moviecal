import Foundation

/// A few movies and their dates, as Siri says and shows them.
struct SiriAnswer: Equatable {
    struct Line: Equatable {
        let title: String
        /// One for each circle, for someone in several. Otherwise only one.
        let details: [String]

        var detail: String { details.joined(separator: "\n") }

        init(title: String, details: [String]) {
            self.title = title
            self.details = details
        }

        init(title: String, detail: String) {
            self.init(title: title, details: [detail])
        }
    }

    /// The whole answer, kept short for someone who only hears it.
    let spoken: String
    let heading: String
    /// What the card shows, which can be more than is said.
    var lines: [Line] = []
    /// How many movies didn't fit on the card.
    var hidden = 0
    /// Whether each detail goes under its title, as names do, and not beside it.
    var putsDetailsBelow = false
    /// Whose showtimes are on the card. Their terms ask for this.
    var credits: [ShowtimesSource.Credit] = []
}

/// The work behind Siri's questions about lists and release dates. Every answer
/// is read from the server at that moment, so a list the person has lost access
/// to is never read out.
@MainActor
final class SiriAnswerService {
    /// How many titles are said out loud.
    static let spokenLimit = 3
    /// How many rows fit under Apple's 400 points.
    static let cardLimit = 8

    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    private let opener: SiriOpenService
    private let today: () -> String

    init(
        apiClient: APIClient,
        watchlist: SiriWatchlistService,
        opener: SiriOpenService,
        today: @escaping () -> String = { WatchlistArrangement.day() }
    ) {
        self.apiClient = apiClient
        self.watchlist = watchlist
        self.opener = opener
        self.today = today
    }

    // MARK: - Lists

    /// The lists the person can open now, their own first.
    func lists() async throws -> [WatchlistSummary] {
        try watchlist.requireSignedIn()
        do {
            let lists = try await apiClient.fetchWatchlists()
            return lists.filter { $0.kind == .personal } + lists.filter { $0.kind != .personal }
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    /// The movies left to watch on a list, or on the person's own list without an
    /// id. Like the app, answers leave out what the person has watched.
    private func unwatched(listID: String?) async throws -> (list: WatchlistSummary, items: [WatchlistItem], total: Int) {
        try watchlist.requireSignedIn()
        var id = listID
        if id == nil { id = try await lists().first { $0.kind == .personal }?.id }
        guard let id else { throw SiriError.serverTrouble }
        do {
            let detail = try await apiClient.fetchWatchlistDetail(id: id)
            return (detail.watchlist, detail.items.filter { $0.watchedAt == nil }, detail.items.count)
        } catch APIClientError.notFound, APIClientError.accessDenied {
            throw SiriError.listUnavailable
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    // MARK: - Answers

    func whatsNext(listID: String? = nil) async throws -> SiriAnswer {
        let (list, items, _) = try await unwatched(listID: listID)
        let today = today()
        let coming = items
            .compactMap { item in Self.releaseDay(item.movie.releaseDate).map { (title: item.movie.title, day: $0) } }
            .filter { $0.day >= today }
            .sorted { ($0.day, $0.title) < ($1.day, $1.title) }
        let heading = "Coming out: \(list.shownName)"
        guard let next = coming.first else {
            return SiriAnswer(spoken: "Nothing left to watch on \(list.spokenName) has an upcoming release date.", heading: heading)
        }

        var spoken = "Next on \(list.spokenName) is \(next.title), \(Self.when(next.day, today: today))."
        let later = coming.dropFirst().prefix(Self.spokenLimit - 1).map { "\($0.title), \(Self.when($0.day, today: today))" }
        if !later.isEmpty { spoken += " After that: \(later.joined(separator: "; "))." }
        return SiriAnswer(
            spoken: spoken + Self.more(coming.count),
            heading: heading,
            lines: coming.prefix(Self.cardLimit).map { .init(title: $0.title, detail: Movie.formattedReleaseDate($0.day)) },
            hidden: max(0, coming.count - Self.cardLimit)
        )
    }

    func whatsOn(listID: String? = nil) async throws -> SiriAnswer {
        let (list, items, total) = try await unwatched(listID: listID)
        let heading = "To watch: \(list.shownName)"
        guard !items.isEmpty else {
            let spoken = total == 0
                ? "There are no movies on \(list.spokenName) yet."
                : "You’ve watched everything on \(list.spokenName)."
            return SiriAnswer(spoken: spoken, heading: heading)
        }

        // Without an order of its own, the answer names the latest added, which is
        // not how the app opens the list.
        let rows = ListOrderRows(items)
        let isArranged = !rows.placed.isEmpty
        let movies = (isArranged
            ? rows.placed + rows.waiting
            : WatchlistArrangement(sort: .addedNewest).apply(to: items, today: today())).map(\.movie)
        let count = movies.count == 1 ? "There’s 1 movie" : "There are \(movies.count) movies"
        let named: String
        if isArranged, movies.count > 1 {
            named = Self.inOrder(rows)
        } else {
            let lead = movies.count > Self.spokenLimit ? ". The latest added are " : ": "
            named = "\(lead)\(Self.titles(movies.prefix(Self.spokenLimit)))."
        }
        return SiriAnswer(
            spoken: "\(count) to watch on \(list.spokenName)\(named)",
            heading: heading,
            lines: movies.prefix(Self.cardLimit).map {
                .init(title: $0.title, detail: Movie.formattedReleaseDate(Self.releaseDay($0.releaseDate)))
            },
            hidden: max(0, movies.count - Self.cardLimit)
        )
    }

    /// Looks on the person's lists first, then in search. When several movies could
    /// be meant, it gives the date of each: nothing changes, so there's no need to ask.
    func releaseDate(ofMovieTitled title: String, year: Int? = nil) async throws -> SiriAnswer {
        let movies = switch try await opener.movies(titled: title, year: year) {
        case .clear(let movie): [movie]
        case .unclear(let movies): Array(movies.prefix(SiriWatchlistService.choiceLimit))
        }
        let today = today()
        return SiriAnswer(
            spoken: movies.map { movie in
                guard let day = Self.releaseDay(movie.releaseDate) else {
                    return "\(movie.title) doesn’t have a release date yet."
                }
                return "\(movie.title) \(day < today ? "came" : "comes") out \(Self.when(day, today: today))."
            }.joined(separator: " "),
            heading: movies.count == 1 ? "Release date" : "Release dates",
            lines: movies.map {
                .init(title: $0.title, detail: Movie.formattedReleaseDate(Self.releaseDay($0.releaseDate)))
            }
        )
    }

    // MARK: - Wording

    private static func titles(_ movies: some Sequence<Movie>) -> String {
        movies.map(\.title).formatted(.list(type: .and))
    }

    /// Only a placed movie is said to be first. A short list still gets all its titles.
    private static func inOrder(_ rows: ListOrderRows) -> String {
        let first = rows.placed.prefix(spokenLimit).map(\.movie)
        let said = ". The first \(first.count == 1 ? "is" : "are") \(titles(first))."
        guard !rows.waiting.isEmpty, rows.placed.count + rows.waiting.count <= spokenLimit else { return said }
        return said + " Not placed yet: \(titles(rows.waiting.map(\.movie)))."
    }

    /// Release dates stay plain `yyyy-MM-dd` text, so no time zone can shift them.
    /// Anything else counts as no date.
    nonisolated static func releaseDay(_ date: String?) -> String? {
        guard let date, WatchlistArrangement.day(date, adding: 0) == date else { return nil }
        return date
    }

    private static func when(_ day: String, today: String) -> String {
        day == today ? "today" : "on \(Movie.formattedReleaseDate(day))"
    }

    private static func more(_ count: Int) -> String {
        switch count - spokenLimit {
        case ...0: ""
        case 1: " There’s 1 more after that."
        case let more: " There are \(more) more after that."
        }
    }
}

extension WatchlistSummary {
    /// The app's name for the list, whatever name the personal one is stored under.
    var shownName: String { kind == .personal ? "My Watchlist" : name }
    var spokenName: String { kind == .personal ? "your MovieCal watchlist" : "the list \(name)" }
}
