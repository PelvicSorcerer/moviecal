import AppIntents
import SwiftUI

/// Moves a movie to the top or bottom of a list's own order, for Shortcuts. It asks
/// first on a shared list, which it changes for everyone, and on a list nobody has
/// arranged, which gets its first order. In the person's own order of a shared list,
/// which only they see, it doesn't ask.
struct MoveMovieInListIntent: AppIntent {
    static let title: LocalizedStringResource = "Move Movie in List"
    static let description = IntentDescription(
        """
        Moves a movie to the top or bottom of your MovieCal watchlist, or of a shared list. It asks \
        you to confirm on a shared list, and on a list that isn't in a custom order yet. On a shared \
        list you can choose My Order instead, which only you see, and then it doesn't ask.
        """
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can say to sign in before asking for a movie.
    @Parameter(
        title: "Movie",
        description: "The title of a movie on the list.",
        query: MovableMovieQuery()
    )
    var movie: MovieEntity?

    /// Asked for only when there is no movie, as in `AddMovieToWatchlistIntent`.
    @Parameter(title: "Title", description: "The title to look for when no movie is chosen.")
    var movieTitle: String?

    @Parameter(title: "Place", description: "The top, or the bottom, below the last movie that has a place.", default: .top)
    var end: ListEnd

    @Parameter(
        title: "List",
        description: "The MovieCal list to move it in. Leave empty for your own watchlist.",
        query: EditableWatchlistQuery()
    )
    var list: WatchlistEntity?

    @Parameter(
        title: "Order",
        description: "On a shared list, the order everyone sees, or your own, which only you see.",
        default: .list
    )
    var whose: OrderToMove

    static var parameterSummary: some ParameterSummary {
        When(\.$list, .hasAnyValue) {
            When(\.$movie, .hasAnyValue) {
                Summary("Move \(\.$movie) to the \(\.$end) of \(\.$list)") {
                    \.$whose
                }
            } otherwise: {
                Summary("Move \(\.$movie) to the \(\.$end) of \(\.$list)") {
                    \.$movieTitle
                    \.$whose
                }
            }
        } otherwise: {
            When(\.$movie, .hasAnyValue) {
                Summary("Move \(\.$movie) to the \(\.$end) of my watchlist") {
                    \.$list
                }
            } otherwise: {
                Summary("Move \(\.$movie) to the \(\.$end) of my watchlist") {
                    \.$movieTitle
                    \.$list
                }
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService
    @Dependency private var order: SiriOrderService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        let list = try await lists.target(id: list?.id)
        let movie = if let movie { movie } else { try await askForMovie(listID: list?.id) }
        await watchlist.loadPoster(for: movie)
        let answer = try await order.move(tmdbId: movie.id, to: end, in: whose, listID: list?.id) { question in
            try await requestConfirmation(actionName: .moveMovie, dialog: "\(question)") {
                MovieCard(movie).background(Color(.systemBackground))
            }
        }
        return .result(dialog: "\(answer)", view: MovieCard(movie).background(Color(.systemBackground)))
    }

    @MainActor
    private func askForMovie(listID: String?) async throws -> MovieEntity {
        let title = if let movieTitle { movieTitle } else {
            try await $movieTitle.requestValue("Which movie?")
        }
        return try await watchlist.movie(for: order.listedMovies(titled: title, in: whose, listID: listID).match) { matches in
            try await $movie.requestDisambiguation(among: matches, dialog: "Which one do you mean?")
        }
    }
}

extension ConfirmationActionName {
    static var moveMovie: ConfirmationActionName {
        .custom(
            acceptLabel: "Move",
            acceptAlternatives: ["Yes", "Move it", "Start"],
            denyLabel: "Cancel",
            denyAlternatives: ["No", "Leave it"],
            destructive: false
        )
    }
}

/// Offers only movies left to watch on the list chosen, or the person's own.
struct MovableMovieQuery: EntityStringQuery {
    /// Set only once a list is chosen.
    @IntentParameterDependency<MoveMovieInListIntent>(\.$list) private var choice
    @IntentParameterDependency<MoveMovieInListIntent>(\.$whose) private var orderChoice

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var order: SiriOrderService

    @MainActor
    func suggestedEntities() async throws -> [MovieEntity] {
        try await order.suggestedMovies(in: orderChoice?.whose ?? .list, listID: choice?.list.id).map(MovieEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        let matches = try await order.listedMovies(
            matching: string, in: orderChoice?.whose ?? .list, listID: choice?.list.id
        )
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.matchLimit)))
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}

/// The Siri AI version of `MoveMovieInListIntent`, which takes the title and the
/// list's name as text for the same reasons as `RemoveMovieByTitleIntent`.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct MoveMovieByTitleIntent {
    static let title: LocalizedStringResource = "Move Saved Movie to Top or Bottom of List"
    static let description = IntentDescription(
        """
        Moves a saved movie to the top or bottom of the person's MovieCal watchlist, a shared list \
        they name, or their own order of that list, as in "Move Dune to the top of my order on Movie \
        Night". It confirms when needed. If no saved movie clearly fits, it moves nothing and shows \
        the ones it could be. Then wait for the person to choose. Never choose for them. If they \
        answer in words, run this again with that movie's exact title and year, and the same place, \
        list and order.
        """,
        searchKeywords: [
            "film", "reorder", "prioritize", "priority", "put first", "watch first", "put last", "rank",
            "custom order", "my order", "my list", "shared list",
        ]
    )
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The full title of the saved movie to move, without the year, such as Dune: Part Three.",
        requestValueDialog: "Which movie?"
    )
    var movieTitle: String

    @Parameter(
        title: "Place",
        description: "Top to make it the first movie on the list, or bottom to put it below the last movie that has a place.",
        requestValueDialog: "To the top or the bottom?"
    )
    var end: ListEnd

    @Parameter(
        title: "Release Year",
        description: "The four-digit year the movie came out, such as 1984. Leave empty unless the person says it."
    )
    var year: Int?

    @Parameter(
        title: "List Name",
        description: "The name of the MovieCal list to move it in, exactly as the person says it, even if you don't know it. Leave empty unless they name a list."
    )
    var listName: String?

    @Parameter(
        title: "Order",
        description: """
        My Order only if the person says "my order", "my own order" or "just for me". Otherwise leave \
        it empty, also when they say "my list". It then means the order everyone on the list sees.
        """
    )
    var whose: OrderToMove?

    static var parameterSummary: some ParameterSummary {
        When(\.$listName, .hasAnyValue) {
            Summary("Move \(\.$movieTitle) to the \(\.$end) of \(\.$listName)") {
                \.$year
                \.$whose
            }
        } otherwise: {
            Summary("Move \(\.$movieTitle) to the \(\.$end) of my watchlist") {
                \.$year
                \.$listName
                \.$whose
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService
    @Dependency private var order: SiriOrderService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        let listID: String?
        switch try await lists.target(named: listName) {
        case .personal: listID = nil
        case .shared(let shared): listID = shared.id
        case .unclear(let names):
            // Ends this run and starts it again with the answer.
            throw $listName.needsDisambiguationError(
                among: names, dialog: "Which list: \(names.formatted(.list(type: .or)))?"
            )
        }
        let whose = whose ?? .list
        let found = try await order.listedMovies(titled: movieTitle, year: year, in: whose, listID: listID)
        switch found.match {
        case .clear(let match):
            let movie = MovieEntity(match)
            await watchlist.loadPoster(for: movie)
            let card = ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
            let answer = try await order.move(tmdbId: movie.id, to: end, in: whose, listID: listID) { question in
                try await requestConfirmation(actionName: .moveMovie, dialog: "\(question)", snippetIntent: card)
            }
            return .result(dialog: "\(answer)", snippetIntent: card)
        case .unclear(let matches):
            let choices = await order.choices(from: matches, to: end, in: whose, on: found.list)
            let action = "pick it, then again to \(SiriOrderService.tapAction(to: end, in: whose, on: found.list))"
            return .result(
                dialog: "\(AddMovieByTitleIntent.question(for: choices.movies, toDo: action))",
                snippetIntent: ShowMoveChoicesIntent(
                    movieIDs: choices.movies.map(\.id), target: choices.target,
                    isShared: found.list.watchlist.kind == .shared
                )
            )
        }
    }
}

/// Draws the movies to choose from, again after each tap.
@available(iOS 27.3, *)
struct ShowMoveChoicesIntent: SnippetIntent {
    static let title: LocalizedStringResource = "Show Movies to Move"
    static let isDiscoverable = false

    @Parameter(title: "Movie IDs") var movieIDs: [Int]
    @Parameter(title: "List ID") var listID: String
    @Parameter(title: "Place") var end: ListEnd
    @Parameter(title: "Order") var whose: OrderToMove
    @Parameter(title: "Starts the Order") var startsOrder: Bool
    @Parameter(title: "Is Shared") var isShared: Bool

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var order: SiriOrderService

    init() {}

    init(movieIDs: [Int], target: SiriOrderService.Target, isShared: Bool) {
        self.movieIDs = movieIDs
        listID = target.listID
        end = target.end
        whose = target.whose
        startsOrder = target.startsOrder
        self.isShared = isShared
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        let target = SiriOrderService.Target(listID: listID, end: end, whose: whose, startsOrder: startsOrder)
        let state = order.choiceState(for: target)
        return .result(view: MoveChoiceList(
            movies: watchlist.movies(ids: movieIDs).map(MovieEntity.init),
            chosen: state.chosen,
            outcomes: state.outcomes,
            target: target,
            isShared: isShared
        ))
    }
}

/// The first tap on a movie in the list, which moves nothing.
struct ChooseMovieToMoveIntent: AppIntent {
    static let title: LocalizedStringResource = "Choose Movie to Move"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int
    @Parameter(title: "List ID") var listID: String
    @Parameter(title: "Place") var end: ListEnd
    @Parameter(title: "Order") var whose: OrderToMove
    @Parameter(title: "Starts the Order") var startsOrder: Bool

    @Dependency private var order: SiriOrderService

    init() {}

    init(movieID: Int, target: SiriOrderService.Target) {
        self.movieID = movieID
        listID = target.listID
        end = target.end
        whose = target.whose
        startsOrder = target.startsOrder
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        order.choose(tmdbId: movieID, for: .init(
            listID: listID, end: end, whose: whose, startsOrder: startsOrder
        ))
        return .result()
    }
}

/// The second tap, on the movie already picked.
struct MoveChosenMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "Move Chosen Movie"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int
    @Parameter(title: "List ID") var listID: String
    @Parameter(title: "Place") var end: ListEnd
    @Parameter(title: "Order") var whose: OrderToMove
    @Parameter(title: "Starts the Order") var startsOrder: Bool

    @Dependency private var order: SiriOrderService

    init() {}

    init(movieID: Int, target: SiriOrderService.Target) {
        self.movieID = movieID
        listID = target.listID
        end = target.end
        whose = target.whose
        startsOrder = target.startsOrder
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await order.moveChosen(tmdbId: movieID, for: .init(
            listID: listID, end: end, whose: whose, startsOrder: startsOrder
        ))
        return .result()
    }
}
