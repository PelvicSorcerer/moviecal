import AppIntents
import Foundation

/// Where Siri can put a movie in a list's own order.
enum ListEnd: String, AppEnum {
    case top
    case bottom

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Place in a List"
    static let caseDisplayRepresentations: [ListEnd: DisplayRepresentation] = [
        .top: DisplayRepresentation(title: "Top", synonyms: ["First", "Start", "Beginning"]),
        .bottom: DisplayRepresentation(title: "Bottom", synonyms: ["Last", "End"]),
    ]

    var move: ListOrderMove { self == .top ? .top : .bottom }
}

/// Which order of a shared list Siri moves a movie in. Everyone's order isn't here,
/// because nobody can change it by hand.
enum OrderToMove: String, AppEnum {
    case list
    case mine

    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Order to Change"
    static let caseDisplayRepresentations: [OrderToMove: DisplayRepresentation] = [
        .list: DisplayRepresentation(
            title: "List Order", subtitle: "The same for everyone", synonyms: ["For Everyone", "Shared Order"]
        ),
        .mine: DisplayRepresentation(
            title: "My Order", subtitle: "Only you see it", synonyms: ["My Own Order", "Just Me", "Just for Me"]
        ),
    ]

    /// A list that isn't shared has only one order, which is the person's anyway.
    func kind(on list: WatchlistSummary) -> ListOrderKind {
        self == .mine && list.kind == .shared ? .own : .list
    }
}

/// The work behind moving a movie with Siri, in a list's own order or in the person's
/// own order of a shared list: to the top, or below the last placed movie. As in the
/// app, only movies the person hasn't watched can be moved.
@MainActor
final class SiriOrderService {
    /// What a card of choices moves its movies to. Each tap carries it, so an older
    /// card can't change another list.
    struct Target: Equatable {
        let listID: String
        let end: ListEnd
        var whose = OrderToMove.list
        /// Nobody had arranged the list, and the card said so. Never set for the
        /// person's own order of a shared list, which starts without a question.
        let startsOrder: Bool
    }

    /// The movies on one list that a title could mean.
    struct Found {
        let list: WatchlistDetail
        let match: SpokenTitleMatch
    }

    private struct Step {
        let list: WatchlistDetail
        let item: WatchlistItem
        let end: ListEnd
        let order: ListOrderKind
        /// `nil` when the movie is there already.
        let change: ListOrderChange?

        var movie: MovieEntity { MovieEntity(MovieSearchResult(item.movie)) }
    }

    private let apiClient: APIClient
    private let watchlist: SiriWatchlistService
    /// For the card of choices on screen: what it is about, the movie tapped once,
    /// and what came of the second taps, by TMDb ID.
    private var target: Target?
    private var chosen: Int?
    private var outcomes: [Int: MovieChoiceOutcome] = [:]

    init(apiClient: APIClient, watchlist: SiriWatchlistService) {
        self.apiClient = apiClient
        self.watchlist = watchlist
    }

    // MARK: - Finding the movie

    /// Without a `listID`, this and the rest look at the person's own list.
    func listedMovies(
        titled title: String, year: Int? = nil, in whose: OrderToMove = .list, listID: String? = nil
    ) async throws -> Found {
        let (list, movies) = try await similarMovies(to: title, in: whose, listID: listID)
        return Found(list: list, match: SiriWatchlistService.match(for: title, year: year, in: movies))
    }

    func listedMovies(
        matching title: String, in whose: OrderToMove = .list, listID: String? = nil
    ) async throws -> [MovieSearchResult] {
        try await similarMovies(to: title, in: whose, listID: listID).movies
    }

    /// Movies to pick from while someone sets up a shortcut.
    func suggestedMovies(
        in whose: OrderToMove = .list, listID: String? = nil, limit: Int = 50
    ) async throws -> [MovieSearchResult] {
        let items = try await detail(listID, in: whose).items.filter { $0.watchedAt == nil }
        let movies = Array(SiriListService.movies(from: items).prefix(limit))
        watchlist.remember(movies)
        return movies
    }

    private func similarMovies(
        to title: String, in whose: OrderToMove, listID: String?
    ) async throws -> (list: WatchlistDetail, movies: [MovieSearchResult]) {
        let list = try await detail(listID, in: whose)
        let similar = list.items.filter { SiriWatchlistService.isSimilar(title, $0.movie.title) }
        guard !similar.isEmpty else { throw Self.notListed(on: list) }
        let unwatched = similar.filter { $0.watchedAt == nil }
        guard !unwatched.isEmpty else { throw SiriError.watchedNotMoved }
        let movies = SiriListService.movies(from: unwatched)
        watchlist.remember(movies)
        return (list, movies)
    }

    private static func notListed(on list: WatchlistDetail) -> SiriError {
        list.watchlist.kind == .personal ? .notOnWatchlist : .notOnThatList
    }

    /// The list as it is now, if the person may change that order of it.
    private func detail(_ listID: String?, in whose: OrderToMove) async throws -> WatchlistDetail {
        try watchlist.requireSignedIn()
        let list: WatchlistDetail
        do {
            var id = listID
            if id == nil { id = try await apiClient.fetchWatchlists().first { $0.kind == .personal }?.id }
            guard let id else { throw SiriError.serverTrouble }
            list = try await apiClient.fetchWatchlistDetail(id: id)
        } catch let error as SiriError {
            throw error
        } catch APIClientError.notFound, APIClientError.accessDenied {
            throw SiriError.listUnavailable
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
        let order = whose.kind(on: list.watchlist)
        guard list.canChange(order) else {
            throw list.isKeptByOwner(order) ? SiriError.orderOwnerOnly : .orderReadOnly
        }
        return list
    }

    // MARK: - Moving it

    /// Moves the movie and returns what to say. In a shared list's order, or one
    /// nobody has arranged, that happens only once `confirm` returns. It gets the
    /// question to ask, and throws when the person says no or walks away. In the
    /// person's own order of a shared list nothing is asked, since only they see it.
    func move(
        tmdbId: Int, to end: ListEnd, in whose: OrderToMove = .list, listID: String? = nil,
        confirm: (String) async throws -> Void
    ) async throws -> String {
        var step = try await step(tmdbId: tmdbId, to: end, in: whose, listID: listID)
        if step.change != nil, let question = Self.question(for: step.movie, to: end, in: whose, on: step.list) {
            let startsOrder = !step.list.isArranged
            try await confirm(question)
            // The list can have changed while the question was up.
            step = try await self.step(tmdbId: tmdbId, to: end, in: whose, listID: step.list.watchlist.id)
            try Self.check(step, startsOrder: startsOrder)
        }
        return try await save(step, in: whose)
    }

    private func step(tmdbId: Int, to end: ListEnd, in whose: OrderToMove, listID: String?) async throws -> Step {
        let list = try await detail(listID, in: whose)
        let order = whose.kind(on: list.watchlist)
        guard let item = list.items.first(where: { $0.movie.tmdbId == tmdbId }) else { throw Self.notListed(on: list) }
        guard item.watchedAt == nil else { throw SiriError.watchedNotMoved }
        // Next to a movie the person can see, as in the app.
        let rows = ListOrderRows(list.items.filter { $0.watchedAt == nil }, in: order)
        let change = rows.moves(for: item).contains(end.move) ? rows.change(end.move, item) : nil
        return Step(list: list, item: item, end: end, order: order, change: change)
    }

    /// Giving a list its first order needs a yes to that. The person's own order of a
    /// shared list doesn't.
    private static func check(_ step: Step, startsOrder: Bool) throws {
        guard step.order == .own || step.list.isArranged || startsOrder else { throw SiriError.orderChanged }
    }

    private func save(_ step: Step, in whose: OrderToMove) async throws -> String {
        let list = step.list.watchlist
        guard let change = step.change else {
            return Self.answer(for: step.item.movie.title, at: step.end, in: whose, on: list, moved: false)
        }
        let changed = step.order == .own ? SiriError.ownOrderChanged : .orderChanged
        do {
            try await apiClient.changeOrder(change, in: step.order, ofWatchlist: list.id)
        } catch APIClientError.notFound {
            // Reading the list again tells a lost list and a removed movie apart.
            _ = try await self.step(tmdbId: step.item.movie.tmdbId, to: step.end, in: whose, listID: list.id)
            throw changed
        } catch APIClientError.onlyOwnerCanChangeOrder {
            throw SiriError.orderOwnerOnly
        } catch APIClientError.accessDenied {
            throw SiriError.orderReadOnly
        } catch APIClientError.unexpectedStatus(code: 409, _) {
            // The movie to go after was removed or lost its place.
            throw changed
        } catch {
            throw SiriWatchlistService.siriError(for: error)
        }
        // With no other movie in the order, the bottom is also the top.
        let isFirst = if case .place(_, after: nil, _) = change { true } else { false }
        return Self.answer(for: step.item.movie.title, at: isFirst ? .top : .bottom, in: whose, on: list, moved: true)
    }

    // MARK: - Wording

    /// `nil` when there is nothing to ask: the person's own list, already arranged, or
    /// their own order of a shared one.
    static func question(
        for movie: MovieEntity, to end: ListEnd, in whose: OrderToMove = .list, on detail: WatchlistDetail
    ) -> String? {
        let list = detail.watchlist
        guard whose.kind(on: list) == .list else { return nil }
        let isShared = list.kind == .shared
        if detail.isArranged {
            return isShared ? "\(list.name) is shared. Move \(movie.titleAndYear) to the \(end.rawValue) for everyone?" : nil
        }
        let start = isShared
            ? "\(list.name) is shared, and nobody has put it in order yet. Start an order for everyone"
            : "You haven’t put \(list.spokenName) in order yet. Start a custom order"
        return "\(start) with \(movie.titleAndYear)? The other movies wait below it until they’re placed."
    }

    static func answer(
        for title: String, at end: ListEnd, in whose: OrderToMove, on list: WatchlistSummary, moved: Bool
    ) -> String {
        let place = if whose.kind(on: list) == .own {
            end == .top ? "first in your order" : "last in your order"
        } else {
            end == .top ? "first" : "last in the order"
        }
        return "\(title) is \(moved ? "now" : "already") \(place) on \(list.spokenName)."
    }

    /// What a second tap on a choice does, after "pick it, then again to".
    static func tapAction(to end: ListEnd, in whose: OrderToMove = .list, on detail: WatchlistDetail) -> String {
        let list = detail.watchlist
        if whose.kind(on: list) == .own { return "move it to the \(end.rawValue) of your order on \(list.spokenName)" }
        let everyone = list.kind == .shared ? " for everyone" : ""
        return detail.isArranged
            ? "move it to the \(end.rawValue) of \(list.spokenName)\(everyone)"
            : "start an order\(everyone) with it on \(list.spokenName), which nobody has arranged yet"
    }

    // MARK: - The card of choices

    func choices(
        from found: [MovieSearchResult], to end: ListEnd, in whose: OrderToMove = .list, on list: WatchlistDetail
    ) async -> (movies: [MovieEntity], target: Target) {
        let startsOrder = whose.kind(on: list.watchlist) == .list && !list.isArranged
        let target = Target(listID: list.watchlist.id, end: end, whose: whose, startsOrder: startsOrder)
        show(target)
        return (await watchlist.withPosters(Array(found.prefix(SiriWatchlistService.choiceLimit))), target)
    }

    private func show(_ target: Target) {
        self.target = target
        chosen = nil
        outcomes = [:]
    }

    /// What to draw for a card. An older one can still be on screen, about something else.
    func choiceState(for target: Target) -> (chosen: Int?, outcomes: [Int: MovieChoiceOutcome]) {
        target == self.target ? (chosen, outcomes) : (nil, [:])
    }

    /// The first tap only picks the movie.
    func choose(tmdbId: Int, for target: Target) {
        if target != self.target { show(target) }
        chosen = tmdbId
        outcomes[tmdbId] = nil
    }

    /// The second tap is the yes. One from an older card, or on a movie that isn't
    /// the one picked, does nothing.
    func moveChosen(tmdbId: Int, for target: Target) async {
        guard chosen == tmdbId, target == self.target else { return }
        chosen = nil
        let outcome: MovieChoiceOutcome
        do {
            let step = try await step(tmdbId: tmdbId, to: target.end, in: target.whose, listID: target.listID)
            try Self.check(step, startsOrder: target.startsOrder)
            _ = try await save(step, in: target.whose)
            outcome = .done
        } catch {
            outcome = .failed(error as? SiriError ?? .serverTrouble)
        }
        guard target == self.target else { return }
        // Another movie moved there before is no longer in that place.
        if outcome == .done { outcomes = outcomes.filter { $0.value != .done } }
        outcomes[tmdbId] = outcome
    }
}
