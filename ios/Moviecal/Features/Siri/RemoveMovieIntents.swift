import AppIntents
import SwiftUI

/// Takes a movie off the personal watchlist, for set phrases and Shortcuts. It
/// always asks first, even in a saved shortcut, because speech is easy to mishear.
struct RemoveMovieFromWatchlistIntent: AppIntent {
    static let title: LocalizedStringResource = "Remove Movie from Watchlist"
    static let description = IntentDescription(
        "Removes a movie from your personal MovieCal watchlist, after asking you to confirm."
    )
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    /// Optional so `perform` can say to sign in before asking for a movie.
    @Parameter(
        title: "Movie",
        description: "The title of a movie on your watchlist.",
        query: RemovableMovieQuery()
    )
    var movie: MovieEntity?

    /// Asked for only when there is no movie, as in `AddMovieToWatchlistIntent`.
    @Parameter(title: "Title", description: "The title to look for when no movie is chosen.")
    var movieTitle: String?

    static var parameterSummary: some ParameterSummary {
        When(\.$movie, .hasAnyValue) {
            Summary("Remove \(\.$movie) from my watchlist")
        } otherwise: {
            Summary("Remove \(\.$movie) from my watchlist") {
                \.$movieTitle
            }
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var removal: SiriRemovalService

    @MainActor
    func perform() async throws -> some IntentResult & ProvidesDialog & ShowsSnippetView {
        try watchlist.requireSignedIn()
        let movie = if let movie { movie } else { try await askForMovie() }
        let removed = try await removal.remove(tmdbId: movie.id) {
            await watchlist.loadPoster(for: movie)
            try await requestConfirmation(
                actionName: .removeMovie,
                dialog: "\(SiriRemovalService.question(for: movie))"
            ) {
                MovieCard(movie).background(Color(.systemBackground))
            }
        }
        return .result(
            dialog: "\(SiriRemovalService.answer(for: movie, removed: removed))",
            view: MovieCard(movie).background(Color(.systemBackground))
        )
    }

    @MainActor
    private func askForMovie() async throws -> MovieEntity {
        let title = if let movieTitle { movieTitle } else {
            try await $movieTitle.requestValue("Which movie?")
        }
        return try await watchlist.movie(for: removal.listedMovies(titled: title)) { matches in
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

/// Offers only movies on the person's own watchlist.
struct RemovableMovieQuery: EntityStringQuery {
    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var removal: SiriRemovalService

    @MainActor
    func suggestedEntities() async throws -> [MovieEntity] {
        try await removal.suggestedMovies().map(MovieEntity.init)
    }

    @MainActor
    func entities(matching string: String) async throws -> [MovieEntity] {
        let matches = try await removal.listedMovies(matching: string)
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
        Removes a movie that is already saved on the person's own MovieCal watchlist. Only for when \
        they ask to remove it, the opposite of adding. If they have seen the movie, mark it as \
        watched instead. It asks them to confirm. If no saved movie clearly fits the title, it \
        removes nothing and shows the ones it could be. Then wait for the person to choose. Never \
        choose for them. If they answer in words, run this again with that movie's exact title and \
        year.
        """,
        searchKeywords: ["film", "delete", "take off", "drop", "no longer want to see", "my list"]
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

    static var parameterSummary: some ParameterSummary {
        Summary("Remove \(\.$movieTitle) from my watchlist") {
            \.$year
        }
    }

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var removal: SiriRemovalService

    @MainActor
    func perform() async throws -> some ProvidesDialog & ShowsSnippetIntent {
        switch try await removal.listedMovies(titled: movieTitle, year: year) {
        case .clear(let match):
            let movie = MovieEntity(match)
            let removed = try await removal.remove(tmdbId: movie.id) {
                await watchlist.loadPoster(for: movie)
                try await requestConfirmation(
                    actionName: .removeMovie,
                    dialog: "\(SiriRemovalService.question(for: movie))",
                    snippetIntent: ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
                )
            }
            return .result(
                dialog: "\(SiriRemovalService.answer(for: movie, removed: removed))",
                snippetIntent: ShowMoviesIntent(movieIDs: [movie.id], areChoices: false)
            )
        case .unclear(let matches):
            let choices = await removal.choices(from: matches)
            return .result(
                dialog: "\(AddMovieByTitleIntent.question(for: choices, toDo: "pick it, then again to remove it"))",
                snippetIntent: ShowRemovalChoicesIntent(movieIDs: choices.map(\.id))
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

    @Dependency private var watchlist: SiriWatchlistService
    @Dependency private var removal: SiriRemovalService

    init() {}

    init(movieIDs: [Int]) {
        self.movieIDs = movieIDs
    }

    @MainActor
    func perform() async throws -> some ShowsSnippetView {
        .result(view: RemovalChoiceList(
            movies: watchlist.movies(ids: movieIDs).map(MovieEntity.init),
            chosen: removal.chosen,
            outcomes: removal.choiceOutcomes
        ))
    }
}

/// The first tap on a movie in the list, which removes nothing.
struct ChooseMovieToRemoveIntent: AppIntent {
    static let title: LocalizedStringResource = "Choose Movie to Remove"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int

    @Dependency private var removal: SiriRemovalService

    init() {}

    init(movieID: Int) {
        self.movieID = movieID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        removal.choose(tmdbId: movieID)
        return .result()
    }
}

/// The second tap, on the movie already picked.
struct RemoveChosenMovieIntent: AppIntent {
    static let title: LocalizedStringResource = "Remove Chosen Movie"
    static let isDiscoverable = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    @Parameter(title: "Movie ID") var movieID: Int

    @Dependency private var removal: SiriRemovalService

    init() {}

    init(movieID: Int) {
        self.movieID = movieID
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        await removal.removeChosen(tmdbId: movieID)
        return .result()
    }
}
