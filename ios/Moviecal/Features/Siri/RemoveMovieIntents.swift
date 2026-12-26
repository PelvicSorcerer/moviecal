import AppIntents
import SwiftUI

/// Takes a movie off the personal watchlist, or a shared list, for set phrases and
/// Shortcuts. It always asks first, even in a saved shortcut, because speech is easy to mishear.
struct RemoveMovieFromWatchlistIntent: AppIntent {
    static let title: LocalizedStringResource = "Remove Movie from Watchlist"
    static let description = IntentDescription(
        "Removes a movie from your personal MovieCal watchlist, or from a shared list, after asking you to confirm."
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can say to sign in before asking for a movie.
    @Parameter(
        title: "Movie",
        description: "The title of a movie on the list.",
        query: RemovableMovieQuery()
    )
    var movie: MovieEntity?

    /// Asked for only when there is no movie, as in `AddMovieToWatchlistIntent`.
    @Parameter(title: "Title", description: "The title to look for when no movie is chosen.")
    var movieTitle: String?

    @Parameter(
        title: "List",
        description: "The MovieCal list to take it off. Leave empty for your own watchlist.",
        query: EditableWatchlistQuery()
    )
    var list: WatchlistEntity?

    static var parameterSummary: some ParameterSummary {
        When(\.$list, .hasAnyValue) {
            When(\.$movie, .hasAnyValue) {
                Summary("Remove \(\.$movie) from \(\.$list)")
            } otherwise: {
                Summary("Remove \(\.$movie) from \(\.$list)") {
                    \.$movieTitle
                }
            }
        } otherwise: {
            When(\.$movie, .hasAnyValue) {
                Summary("Remove \(\.$movie) from my watchlist") {
                    \.$list
                }
            } otherwise: {
                Summary("Remove \(\.$movie) from my watchlist") {
                    \.$movieTitle
                    \.$list
                }
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService
    @Dependency private var removal: SiriRemovalService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        let list = try await lists.target(id: list?.id)
        let movie = if let movie { movie } else { try await askForMovie(listID: list?.id) }
        let removed = try await removal.remove(tmdbId: movie.id, listID: list?.id) {
            await watchlist.loadPoster(for: movie)
            try await requestConfirmation(
                actionName: .removeMovie,
                dialog: "\(SiriRemovalService.question(for: movie, on: list))"
            ) {
                MovieCard(movie).background(Color(.systemBackground))
            }
        }
        return .result(
            dialog: "\(SiriRemovalService.answer(for: movie, on: list, removed: removed))",
            view: MovieCard(movie).background(Color(.systemBackground))
        )
    }

    @MainActor
    private func askForMovie(listID: String?) async throws -> MovieEntity {
        let title = if let movieTitle { movieTitle } else {
            try await $movieTitle.requestValue("Which movie?")
        }
        return try await watchlist.movie(for: removal.listedMovies(titled: title, listID: listID)) { matches in
            try await $movie.requestDisambiguation(among: matches, dialog: "Which one do you mean?")
        }
    }
}

extension ConfirmationActionName {
    static var removeMovie: ConfirmationActionName {
        .custom(
            acceptLabel: "Remove",
            acceptAlternatives: ["Yes", "Remove it", "Delete"],
            denyLabel: "Cancel",
            denyAlternatives: ["No", "Keep it"],
            destructive: true
        )
    }
}

/// Offers only movies on the list chosen, or the person's own watchlist.
struct RemovableMovieQuery: EntityStringQuery {
    /// Set only once a list is chosen.
    @IntentParameterDependency<RemoveMovieFromWatchlistIntent>(\.$list) private var choice

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var removal: SiriRemovalService

    @MainActor
    func suggestedEntities() async throws -> [MovieEntity] {
        try await removal.suggestedMovies(listID: choice?.list.id).map(MovieEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        let matches = try await removal.listedMovies(matching: string, listID: choice?.list.id)
        return await watchlist.withPosters(Array(matches.prefix(SiriWatchlistService.matchLimit)))
    }

    @MainActor
    func entities(for identifiers: [Int]) async throws -> [MovieEntity] {
        watchlist.movies(ids: identifiers).map(MovieEntity.init)
    }
}

/// The Siri AI version of `RemoveMovieFromWatchlistIntent`, which takes the title
/// as text for the same reason as `AddMovieByTitleIntent`.
@available(iOS 27.3, *)
@AppIntent(.tool)
struct RemoveMovieByTitleIntent {
    static let title: LocalizedStringResource = "Remove Saved Movie from Watchlist"
    static let description = IntentDescription(
        """
        Removes a saved movie from the person's own MovieCal watchlist, or from a shared list they \
        name. Only for when they ask to remove it. If they have seen the movie, mark it as watched \
        instead. It asks them to confirm. If no saved movie clearly fits the title, it removes \
        nothing and shows the ones it could be. Then wait for the person to choose. Never choose \
        for them. If they answer in words, run this again with that movie's exact title and year, \
        and the same list.
        """,
        searchKeywords: ["film", "delete", "take off", "drop", "no longer want to see", "my list", "shared list"]
    )
    static let supportedModes: IntentModes = .background
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(
        title: "Title",
        description: "The full title of the saved movie to remove, without the year, such as Dune: Part Three.",
        requestValueDialog: "Which movie?"
    )
    var movieTitle: String

    @Parameter(
        title: "Release Year",
        description: "The four-digit year the movie came out, such as 1984. Leave empty unless the person says it."
    )
    var year: Int?

    @Parameter(
        title: "List Name",
        description: "The name of the MovieCal list to take it off, exactly as the person says it, even if you don't know it. Leave empty unless they name a list."
    )
    var listName: String?

    static var parameterSummary: some ParameterSummary {
        When(\.$listName, .hasAnyValue) {
            Summary("Remove \(\.$movieTitle) from \(\.$listName)") {
                \.$year
            }
        } otherwise: {
            Summary("Remove \(\.$movieTitle) from my watchlist") {
                \.$year
                \.$listName
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var lists: SiriListService
    @Dependency private var removal: SiriRemovalService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        let list: WatchlistSummary?
        switch try await lists.target(named: listName) {
        case .personal: list = nil
        case .shared(let shared): list = shared
        case .unclear(let names):
            // Ends this run and starts it again with the answer.
            throw $listName.needsDisambiguationError(
                among: names, dialog: "Which list: \(names.formatted(.list(type: .or)))?"
            )
        }
        switch try await removal.listedMovies(titled: movieTitle, year: year, listID: list?.id) {
        case .clear(let match):
            let movie = MovieEntity(match)
            let removed = try await removal.remove(tmdbId: movie.id, listID: list?.id) {
                await watchlist.loadPoster(for: movie)
                try await requestConfirmation(
                    actionName: .removeMovie,
                    dialog: "\(SiriRemovalService.question(for: movie, on: list))",
                    snippetIntent: ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
                )
            }
            return .result(
                dialog: "\(SiriRemovalService.answer(for: movie, on: list, removed: removed))",
                snippetIntent: ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
            )
        case .unclear(let matches):
            let choices = await removal.choices(from: matches, listID: list?.id)
            let action = "pick it, then again to remove it\(list == nil ? "" : " from \(list.siriName)")"
            return .result(
                dialog: "\(AddMovieByTitleIntent.question(for: choices, toDo: action))",
                snippetIntent: ShowRemovalChoicesIntent(movieIDs: choices.map(\.id), list: list)
            )
        }
    }
}

/// Draws the movies to choose from, again after each tap.
@available(iOS 27.3, *)
struct ShowRemovalChoicesIntent: SnippetIntent {
    static let title: LocalizedStringResource = "Show Movies to Remove"
    static let isDiscoverable = false

    @Parameter(title: "Movie IDs") var movieIDs: [Int]
    @Parameter(title: "List ID") var listID: String?
    @Parameter(title: "List Name") var listName: String?

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var removal: SiriRemovalService

    init() {}

    init(movieIDs: [Int], list: WatchlistSummary?) {
        self.movieIDs = movieIDs
        listID = list?.id
        listName = list?.name
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        let state = removal.choiceState(listID: listID)
        return .result(view: RemovalChoiceList(
            movies: watchlist.movies(ids: movieIDs).map(MovieEntity.init),
            chosen: state.chosen,
            outcomes: state.outcomes,
            listID: listID,
            listName: listName
        ))
    }
}

/// The first tap on a movie in the list, which removes nothing.
struct ChooseMovieToRemoveIntent: AppIntent {
    static let title: LocalizedStringResource = "Choose Movie to Remove"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int
    @Parameter(title: "List ID") var listID: String?

    @Dependency private var removal: SiriRemovalService

    init() {}

    init(movieID: Int, listID: String?) {
        self.movieID = movieID
        self.listID = listID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        removal.choose(tmdbId: movieID, listID: listID)
        return .result()
    }
}

/// The second tap, on the movie already picked.
struct RemoveChosenMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "Remove Chosen Movie"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int
    @Parameter(title: "List ID") var listID: String?

    @Dependency private var removal: SiriRemovalService

    init() {}

    init(movieID: Int, listID: String?) {
        self.movieID = movieID
        self.listID = listID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await removal.removeChosen(tmdbId: movieID, listID: listID)
        return .result()
    }
}
