import AppIntents
import Foundation

/// The orders of a list that Siri can be asked to read.
enum OrderToRead: String, AppEnum {
    case list
    case mine
    case everyones

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Order to Read"
    static let caseDisplayRepresentations: [OrderToRead: DisplayRepresentation] = [
        .list: DisplayRepresentation(
            title: "List Order", subtitle: "The same for everyone", synonyms: ["Custom Order", "Shared Order"]
        ),
        .mine: DisplayRepresentation(title: "My Order", subtitle: "Only you see it", synonyms: ["My Own Order"]),
        .everyones: DisplayRepresentation(
            title: "Everyone’s Order", subtitle: "Everyone’s own, put together",
            synonyms: ["Everyone's Order", "Everybody's Order", "Our Order"]
        ),
    ]

    /// `nil` when such a list never has it. One that isn't shared has a single order,
    /// which is the person's.
    func kind(on list: WatchlistSummary) -> ListOrderKind? {
        switch self {
        case .list: .list
        case .mine: list.kind == .shared ? .own : .list
        case .everyones: list.kind == .shared ? .everyones : nil
        }
    }
}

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
    private func unwatched(listID: String?) async throws -> (detail: WatchlistDetail, items: [WatchlistItem]) {
        try watchlist.requireSignedIn()
        var id = listID
        if id == nil { id = try await lists().first { $0.kind == .personal }?.id }
        guard let id else { throw SiriError.serverTrouble }
        do {
            let detail = try await apiClient.fetchWatchlistDetail(id: id)
            return (detail, detail.items.filter { $0.watchedAt == nil })
        } catch APIClientError.notFound, APIClientError.accessDenied {
            throw SiriError.listUnavailable
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
    }

    // MARK: - Answers

    func whatsNext(listID: String? = nil) async throws -> SiriAnswer {
        let (detail, items) = try await unwatched(listID: listID)
        let list = detail.watchlist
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

    /// Without an order, it goes by the one the list opens on in the app.
    func whatsOn(listID: String? = nil, in asked: OrderToRead? = nil) async throws -> SiriAnswer {
        let (detail, items) = try await unwatched(listID: listID)
        let list = detail.watchlist
        var heading = "To watch: \(list.shownName)"
        guard !items.isEmpty else {
            let spoken = detail.items.isEmpty
                ? "There are no movies on \(list.spokenName) yet."
                : "You’ve watched everything on \(list.spokenName)."
            return SiriAnswer(spoken: spoken, heading: heading)
        }

        // Without an order to go by, the answer names the latest added, which is
        // not how the app opens the list.
        let order = asked.map { $0.kind(on: list) } ?? detail.openingSort.order
        let rows = ListOrderRows(items, in: order ?? .list)
        let isArranged = order != nil && !rows.placed.isEmpty
        if let asked, !isArranged {
            return SiriAnswer(spoken: Self.nothing(in: asked, of: detail), heading: heading)
        }
        if isArranged, list.kind == .shared, let order { heading += " · \(order.sort.label(for: list.kind))" }
        let movies = (isArranged
            ? rows.placed + rows.waiting
            : WatchlistArrangement(sort: .addedNewest).apply(to: items, today: today())).map(\.movie)
        let count = movies.count == 1 ? "There’s 1 movie" : "There are \(movies.count) movies"
        let named: String
        if isArranged, movies.count > 1 {
            named = Self.inOrder(rows, on: list)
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
    private static func inOrder(_ rows: ListOrderRows, on list: WatchlistSummary) -> String {
        let first = rows.placed.prefix(spokenLimit).map(\.movie)
        let order = list.kind == .shared ? " in \(rows.order.spokenName)" : ""
        let said = ". The first\(order) \(first.count == 1 ? "is" : "are") \(titles(first))."
        guard !rows.waiting.isEmpty, rows.placed.count + rows.waiting.count <= spokenLimit else { return said }
        return said + " Not placed yet: \(titles(rows.waiting.map(\.movie)))."
    }

    /// Why there is nothing to read in the order asked for. It never says who has made
    /// an order, or that nobody else has.
    private static func nothing(in asked: OrderToRead, of detail: WatchlistDetail) -> String {
        let list = detail.watchlist
        guard let order = asked.kind(on: list) else {
            return "Only a shared list can have an everyone’s order, and your MovieCal watchlist isn’t shared."
        }
        if detail.isArranged(order) {
            let name = list.kind == .shared ? order.spokenName : "the order"
            return "You’ve watched every movie that has a place in \(name) on \(list.spokenName)."
        }
        return switch order {
        case .list where list.kind == .shared: "Nobody has made a list order on \(list.spokenName) yet."
        case .list: "You haven’t put \(list.spokenName) in order yet."
        case .own: "You haven’t made your own order on \(list.spokenName) yet."
        case .everyones:
            "There isn’t an order from everyone on \(list.spokenName) yet. It takes at least two people’s own orders."
        }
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

private extension ListOrderKind {
    /// How Siri names the orders of a shared list.
    var spokenName: String {
        switch self {
        case .list: "the list order"
        case .own: "your order"
        case .everyones: "everyone’s order"
        }
    }
}

extension WatchlistSummary {
    /// The app's name for the list, whatever name the personal one is stored under.
    var shownName: String { kind == .personal ? "My Watchlist" : name }
    var spokenName: String { kind == .personal ? "your MovieCal watchlist" : "the list \(name)" }
}
